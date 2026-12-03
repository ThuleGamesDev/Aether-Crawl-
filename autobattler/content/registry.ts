import { InventoryRegistry } from '../inventory';
import { AFFINITIES, KINDS } from '../inventory';
import {
  BASIS_POINT_SCALE, DEFAULT_BATTLE_RULESET, DEFAULT_INVENTORY_RULES, R2A_RULESET_VERSION, compareStableIds, deepFreeze,
  hasOnly, isIdentifier, isNonnegativeInteger, isPositiveInteger, isRecord, isSafeInteger, validationFailure, validationSuccess,
  type ActionTarget, type BattleEffect, type BattleItemDefinition, type BattleItemTier, type BattleSynergyRule,
  type BattleRuleset, type CombatAction, type ContentErrorCode, type ContentPackageInput,
  type DamageType, type EffectTrigger, type InventoryItemDefinition, type InventoryRules,
  type ValidationResult,
} from './model';

const EFFECT_TRIGGERS: readonly EffectTrigger[] = ['onActivate', 'onOwnHit', 'onDamageTaken'];
const DAMAGE_TYPES: readonly DamageType[] = ['physical', 'magic', 'true'];
const TARGETS: readonly ActionTarget[] = ['self', 'opponent'];
const RULESET_KEYS = Object.keys(DEFAULT_BATTLE_RULESET);
const positiveInt = (value: unknown): value is number => isPositiveInteger(value);
const nonnegativeInt = (value: unknown): value is number => isNonnegativeInteger(value);

function member<T extends string>(values: readonly T[], value: unknown): value is T {
  return values.some(candidate => candidate === value);
}

function validateAction(value: unknown): ValidationResult<CombatAction> {
  if (!isRecord(value) || !member(TARGETS, value.target)) {
    return validationFailure('INVALID_EFFECT', 'An effect action requires a supported target.');
  }
  switch (value.type) {
    case 'damage': {
      if (!member(DAMAGE_TYPES, value.damageType) ||
          (value.allowReactions !== undefined && typeof value.allowReactions !== 'boolean')) {
        return validationFailure('INVALID_EFFECT', 'Damage requires a supported damage type and optional reaction flag.');
      }
      if (hasOnly(value, ['type', 'target', 'damageType', 'amountMilli', 'allowReactions']) && nonnegativeInt(value.amountMilli)) {
        return validationSuccess({
          type: 'damage', target: value.target, damageType: value.damageType,
          amountMilli: value.amountMilli, ...(value.allowReactions !== undefined && { allowReactions: value.allowReactions }),
        });
      }
      if (hasOnly(value, ['type', 'target', 'damageType', 'minAmountMilli', 'maxAmountMilli', 'allowReactions']) &&
          nonnegativeInt(value.minAmountMilli) && nonnegativeInt(value.maxAmountMilli) &&
          value.minAmountMilli <= value.maxAmountMilli && value.maxAmountMilli - value.minAmountMilli < 0x1_0000_0000) {
        return validationSuccess({
          type: 'damage', target: value.target, damageType: value.damageType,
          minAmountMilli: value.minAmountMilli, maxAmountMilli: value.maxAmountMilli,
          ...(value.allowReactions !== undefined && { allowReactions: value.allowReactions }),
        });
      }
      return validationFailure('INVALID_EFFECT', 'Damage requires a nonnegative fixed amount or an ordered range no wider than 2^32.');
    }
    case 'heal':
      if (!hasOnly(value, ['type', 'target', 'amountMilli']) || !nonnegativeInt(value.amountMilli)) {
        return validationFailure('INVALID_EFFECT', 'heal requires a nonnegative fixed-point amount.');
      }
      return validationSuccess({ type: 'heal', target: value.target, amountMilli: value.amountMilli });
    case 'grantArmor':
      if (!hasOnly(value, ['type', 'target', 'amountMilli']) || !nonnegativeInt(value.amountMilli)) {
        return validationFailure('INVALID_EFFECT', 'grantArmor requires a nonnegative fixed-point amount.');
      }
      return validationSuccess({ type: 'grantArmor', target: value.target, amountMilli: value.amountMilli });
    case 'applyStatus':
      if (!hasOnly(value, ['type', 'target', 'status', 'stacks', 'damagePerStackMilli', 'tickIntervalMs', 'durationMs']) ||
          value.status !== 'burn' || !positiveInt(value.stacks) || !nonnegativeInt(value.damagePerStackMilli) ||
          !positiveInt(value.tickIntervalMs) || !positiveInt(value.durationMs) || value.durationMs % value.tickIntervalMs !== 0) {
        return validationFailure('INVALID_EFFECT', 'Burn requires positive stacks, a nonnegative damage amount and duration divisible by its tick interval.');
      }
      return validationSuccess({
        type: 'applyStatus', target: value.target, status: 'burn', stacks: value.stacks,
        damagePerStackMilli: value.damagePerStackMilli, tickIntervalMs: value.tickIntervalMs, durationMs: value.durationMs,
      });
    case 'modifyStat':
      if (!hasOnly(value, ['type', 'target', 'stat', 'amountBps', 'durationMs', 'stacking']) ||
          value.stat !== 'activationRateBps' || !isSafeInteger(value.amountBps) ||
          value.amountBps <= -BASIS_POINT_SCALE || !positiveInt(value.durationMs) || value.stacking !== 'refresh') {
        return validationFailure('INVALID_EFFECT', 'Activation-rate modifiers require an amount above -100%, duration and refresh semantics.');
      }
      return validationSuccess({
        type: 'modifyStat', target: value.target, stat: 'activationRateBps', amountBps: value.amountBps,
        durationMs: value.durationMs, stacking: 'refresh',
      });
    case 'gainResource':
      if (!hasOnly(value, ['type', 'target', 'resource', 'amountMilli']) ||
          value.resource !== 'stamina' || !nonnegativeInt(value.amountMilli)) {
        return validationFailure('INVALID_EFFECT', 'Resource gain currently supports a nonnegative stamina amount.');
      }
      return validationSuccess({ type: 'gainResource', target: value.target, resource: 'stamina', amountMilli: value.amountMilli });
    default:
      return validationFailure('INVALID_EFFECT', 'Unknown action type.');
  }
}

function validateEffect(value: unknown): ValidationResult<BattleEffect> {
  if (!isRecord(value) || !hasOnly(value, ['id', 'trigger', 'action']) || !isIdentifier(value.id) || !member(EFFECT_TRIGGERS, value.trigger)) {
    return validationFailure('INVALID_EFFECT', 'Effects require a stable ID and supported trigger.');
  }
  const action = validateAction(value.action);
  if (!action.ok) return action;
  return validationSuccess({ id: value.id, trigger: value.trigger, action: action.value });
}

function validateRuleset(value: unknown): ValidationResult<BattleRuleset> {
  if (!isRecord(value) || !hasOnly(value, RULESET_KEYS) || !isIdentifier(value.version)) {
    return validationFailure('INVALID_RULESET', 'Ruleset fields and version are required.');
  }
  const rules = value as unknown as BattleRuleset;
  const positiveKeys: readonly (keyof BattleRuleset)[] = [
    'maxHpMilli', 'maxStaminaMilli', 'regenerationTickMs', 'minCooldownMs', 'maxBattleDurationMs',
    'wrathStartMs', 'wrathIntervalMs', 'maxEventsPerBattle', 'maxReactionsPerRoot', 'maxSchedulerWork',
  ];
  const nonnegativeKeys: readonly (keyof BattleRuleset)[] = [
    'staminaRegenerationPerSecondMilli', 'wrathBaseDamageMilli', 'wrathDamageIncreaseMilli',
  ];
  if (positiveKeys.some(key => !positiveInt(rules[key])) || nonnegativeKeys.some(key => !nonnegativeInt(rules[key]))) {
    return validationFailure('INVALID_RULESET', 'Ruleset values must be in their declared nonnegative or positive safe-integer ranges.');
  }
  if (rules.wrathStartMs > rules.maxBattleDurationMs) {
    return validationFailure('INVALID_RULESET', 'Wrath must begin by the timeout and deterministic budgets must be positive.');
  }
  return validationSuccess({
    version: rules.version,
    maxHpMilli: rules.maxHpMilli,
    maxStaminaMilli: rules.maxStaminaMilli,
    staminaRegenerationPerSecondMilli: rules.staminaRegenerationPerSecondMilli,
    regenerationTickMs: rules.regenerationTickMs,
    minCooldownMs: rules.minCooldownMs,
    maxBattleDurationMs: rules.maxBattleDurationMs,
    wrathStartMs: rules.wrathStartMs,
    wrathIntervalMs: rules.wrathIntervalMs,
    wrathBaseDamageMilli: rules.wrathBaseDamageMilli,
    wrathDamageIncreaseMilli: rules.wrathDamageIncreaseMilli,
    maxEventsPerBattle: rules.maxEventsPerBattle,
    maxReactionsPerRoot: rules.maxReactionsPerRoot,
    maxSchedulerWork: rules.maxSchedulerWork,
  });
}

function validateSynergy(value: unknown): ValidationResult<BattleSynergyRule> {
  if (!isRecord(value) || !hasOnly(value, ['id', 'selector', 'recipient', 'modifier']) || !isIdentifier(value.id) ||
      (value.recipient !== 'source' && value.recipient !== 'eachMatch') || !isRecord(value.selector) ||
      !hasOnly(value.selector, ['geometry', 'affinity', 'kind', 'definitionId']) ||
      !member(['adjacent', 'marked', 'global'] as const, value.selector.geometry) ||
      (value.selector.affinity !== undefined && !member(AFFINITIES, value.selector.affinity)) ||
      (value.selector.kind !== undefined && !member(KINDS, value.selector.kind)) ||
      (value.selector.definitionId !== undefined && !isIdentifier(value.selector.definitionId)) ||
      !isRecord(value.modifier) || !hasOnly(value.modifier, ['stat', 'operation', 'amountBps']) ||
      !member(['activationRateBps', 'damageBonusBps', 'armorBonusBps', 'healingBonusBps'] as const, value.modifier.stat) ||
      value.modifier.operation !== 'addPerMatch' || !isPositiveInteger(value.modifier.amountBps)) {
    return validationFailure('INVALID_BATTLE_ITEM', 'Synergy rules require a stable ID, supported selector, recipient and positive nonnegative basis-point modifier.');
  }
  return validationSuccess({
    id: value.id,
    selector: {
      geometry: value.selector.geometry,
      ...(value.selector.affinity !== undefined && { affinity: value.selector.affinity }),
      ...(value.selector.kind !== undefined && { kind: value.selector.kind }),
      ...(value.selector.definitionId !== undefined && { definitionId: value.selector.definitionId }),
    },
    recipient: value.recipient,
    modifier: { stat: value.modifier.stat, operation: 'addPerMatch', amountBps: value.modifier.amountBps },
  });
}

function validateTier(value: unknown, maxTier: number, allowSynergies: boolean): ValidationResult<BattleItemTier> {
  if (!isRecord(value) || !hasOnly(value, ['tier', 'cooldownMs', 'initialDelayMs', 'staminaCostMilli', 'passiveBonuses', 'synergies', 'effects']) ||
      !positiveInt(value.tier) || value.tier > maxTier || !Array.isArray(value.effects)) {
    return validationFailure('INVALID_BATTLE_ITEM', 'A tier requires a supported tier number and effect list.');
  }
  if (value.cooldownMs !== undefined && !positiveInt(value.cooldownMs)) {
    return validationFailure('INVALID_BATTLE_ITEM', 'Cooldown must be a positive integer number of milliseconds.');
  }
  if (value.initialDelayMs !== undefined && !nonnegativeInt(value.initialDelayMs)) {
    return validationFailure('INVALID_BATTLE_ITEM', 'Initial delay must be a nonnegative integer number of milliseconds.');
  }
  if (value.staminaCostMilli !== undefined && !nonnegativeInt(value.staminaCostMilli)) {
    return validationFailure('INVALID_BATTLE_ITEM', 'Stamina cost must be a nonnegative fixed-point integer.');
  }
  let passiveBonuses: Partial<{ activationRateBps: number; startingArmorMilli: number }> | undefined;
  if (value.passiveBonuses !== undefined) {
    if (!isRecord(value.passiveBonuses) || !hasOnly(value.passiveBonuses, ['activationRateBps', 'startingArmorMilli']) ||
        (value.passiveBonuses.activationRateBps !== undefined && !isSafeInteger(value.passiveBonuses.activationRateBps)) ||
        (value.passiveBonuses.startingArmorMilli !== undefined && !nonnegativeInt(value.passiveBonuses.startingArmorMilli))) {
      return validationFailure('INVALID_BATTLE_ITEM', 'Passive bonuses must be safe integer rate and armor values.');
    }
    passiveBonuses = {
      ...(value.passiveBonuses.activationRateBps !== undefined && { activationRateBps: value.passiveBonuses.activationRateBps }),
      ...(value.passiveBonuses.startingArmorMilli !== undefined && { startingArmorMilli: value.passiveBonuses.startingArmorMilli }),
    };
  }
  const tierNumber = value.tier as number;
  const effects: BattleEffect[] = [];
  const effectIds = new Set<string>();
  for (const raw of value.effects) {
    const effect = validateEffect(raw);
    if (!effect.ok) return effect;
    if (effectIds.has(effect.value.id)) return validationFailure('INVALID_EFFECT', 'Effect IDs must be unique within an item tier.');
    effectIds.add(effect.value.id);
    effects.push(effect.value);
  }
  const synergies: BattleSynergyRule[] = [];
  const synergyIds = new Set<string>();
  if (value.synergies !== undefined) {
    if (!allowSynergies) return validationFailure('INVALID_BATTLE_ITEM', 'Synergy rules require the explicitly versioned R2A ruleset.');
    if (!Array.isArray(value.synergies) || value.synergies.length > 64) {
      return validationFailure('INVALID_BATTLE_ITEM', 'A tier may contain at most 64 synergy rules.');
    }
    for (const raw of value.synergies) {
      const rule = validateSynergy(raw);
      if (!rule.ok) return rule;
      if (synergyIds.has(rule.value.id)) return validationFailure('INVALID_BATTLE_ITEM', 'Synergy rule IDs must be unique within an item tier.');
      synergyIds.add(rule.value.id);
      synergies.push(rule.value);
    }
  }
  const isTimed = value.cooldownMs !== undefined;
  if (!isTimed && (value.initialDelayMs !== undefined || (value.staminaCostMilli ?? 0) !== 0 || effects.length > 0)) {
    return validationFailure('INVALID_BATTLE_ITEM', 'Passive items have no timer, stamina cost, or triggered effects.');
  }
  if (isTimed && effects.some(effect => effect.trigger === 'onActivate' && effect.action.type === 'modifyStat' && effect.action.durationMs <= 0)) {
    return validationFailure('INVALID_BATTLE_ITEM', 'Timed item modifiers must have positive durations.');
  }
  if (!isTimed && !passiveBonuses) return validationFailure('INVALID_BATTLE_ITEM', 'A passive item must declare at least one passive bonus.');

  return validationSuccess({
    tier: tierNumber,
    ...(isTimed && { cooldownMs: value.cooldownMs as number, initialDelayMs: (value.initialDelayMs as number | undefined) ?? 0 }),
    staminaCostMilli: (value.staminaCostMilli as number | undefined) ?? 0,
    ...(passiveBonuses && { passiveBonuses }),
    ...(value.synergies !== undefined && { synergies: synergies.sort((left, right) => compareStableIds(left.id, right.id)) }),
    effects: effects.sort((left, right) => compareStableIds(left.id, right.id)),
  });
}

function validateBattleItem(value: unknown, maxTier: number, allowSynergies: boolean): ValidationResult<BattleItemDefinition> {
  if (!isRecord(value) || !hasOnly(value, ['definitionId', 'tiers']) || !isIdentifier(value.definitionId) || !Array.isArray(value.tiers) || !value.tiers.length) {
    return validationFailure('INVALID_BATTLE_ITEM', 'A battle item requires a definition ID and explicit tier records.');
  }
  const tiers: BattleItemTier[] = [];
  const seen = new Set<number>();
  for (const raw of value.tiers) {
    const tier = validateTier(raw, maxTier, allowSynergies);
    if (!tier.ok) return tier;
    if (seen.has(tier.value.tier)) return validationFailure('INVALID_BATTLE_ITEM', 'Tier records must be unique.');
    seen.add(tier.value.tier);
    tiers.push(tier.value);
  }
  return validationSuccess({ definitionId: value.definitionId, tiers: tiers.sort((left, right) => left.tier - right.tier) });
}

export class ContentRegistry {
  private constructor(
    readonly contentVersion: string,
    readonly ruleset: BattleRuleset,
    readonly inventoryRules: InventoryRules,
    readonly inventoryRegistry: InventoryRegistry,
    private readonly inventoryDefinitions: ReadonlyMap<string, InventoryItemDefinition>,
    private readonly battleItems: ReadonlyMap<string, BattleItemDefinition>,
  ) {}

  static create(input: unknown): ValidationResult<ContentRegistry> {
    if (!isRecord(input) || !hasOnly(input, ['contentVersion', 'inventoryRules', 'inventoryDefinitions', 'battleItems', 'ruleset']) ||
        !isIdentifier(input.contentVersion) || !Array.isArray(input.inventoryDefinitions) || !Array.isArray(input.battleItems)) {
      return validationFailure('INVALID_CONTENT', 'Expected a versioned package with inventory definitions, battle items and a ruleset.');
    }
    const inventoryRules = input.inventoryRules === undefined ? DEFAULT_INVENTORY_RULES : input.inventoryRules;
    if (!isRecord(inventoryRules) || !hasOnly(inventoryRules, ['stagingCapacity', 'maxTier']) ||
        !nonnegativeInt(inventoryRules.stagingCapacity) || !positiveInt(inventoryRules.maxTier)) {
      return validationFailure('INVALID_CONTENT', 'Inventory rules require a nonnegative staging capacity and positive maximum tier.');
    }
    const inventoryResult = InventoryRegistry.create(input.inventoryDefinitions);
    if (!inventoryResult.ok) return validationFailure('INVALID_CONTENT', 'Inventory geometry rejected: ' + inventoryResult.diagnostic);
    const inventoryRegistry = inventoryResult.value;
    const canonicalInventory = new Map<string, InventoryItemDefinition>();
    for (const raw of input.inventoryDefinitions) {
      const id = isRecord(raw) ? raw.id : undefined;
      if (typeof id !== 'string') return validationFailure('INVALID_CONTENT', 'Inventory definition is missing its ID.');
      const definition = inventoryRegistry.get(id);
      if (definition) canonicalInventory.set(id, deepFreeze({ ...definition }));
    }

    const rulesetResult = validateRuleset(input.ruleset);
    if (!rulesetResult.ok) return rulesetResult;
    const battleItems = new Map<string, BattleItemDefinition>();
    for (const raw of input.battleItems) {
      const item = validateBattleItem(raw, inventoryRules.maxTier, rulesetResult.value.version === R2A_RULESET_VERSION);
      if (!item.ok) return item;
      if (!canonicalInventory.has(item.value.definitionId)) {
        return validationFailure('UNKNOWN_DEFINITION', 'Battle item references an unknown inventory definition: ' + item.value.definitionId + '.');
      }
      if (battleItems.has(item.value.definitionId)) return validationFailure('DUPLICATE_DEFINITION', 'Repeated battle item ' + item.value.definitionId + '.');
      const sourceDefinition = canonicalInventory.get(item.value.definitionId)!;
      for (const tier of item.value.tiers) for (const rule of tier.synergies ?? []) {
        if (rule.selector.definitionId && !canonicalInventory.has(rule.selector.definitionId)) {
          return validationFailure('UNKNOWN_DEFINITION', 'Synergy selector references an unknown inventory definition: ' + rule.selector.definitionId + '.');
        }
        if (rule.selector.geometry === 'marked' && !sourceDefinition.synergyMarkers?.length) {
          return validationFailure('INVALID_BATTLE_ITEM', 'Marked synergy rule ' + rule.id + ' requires markers on source definition ' + sourceDefinition.id + '.');
        }
      }
      battleItems.set(item.value.definitionId, deepFreeze(item.value));
    }
    for (const id of canonicalInventory.keys()) {
      if (!battleItems.has(id)) return validationFailure('MISSING_BATTLE_ITEM', 'No battle definition is registered for inventory item ' + id + '.');
    }
    return validationSuccess(deepFreeze(new ContentRegistry(
      input.contentVersion,
      deepFreeze(rulesetResult.value),
      deepFreeze({ stagingCapacity: inventoryRules.stagingCapacity, maxTier: inventoryRules.maxTier }),
      deepFreeze(inventoryRegistry),
      canonicalInventory,
      battleItems,
    )));
  }

  getInventoryDefinition(id: string): InventoryItemDefinition | undefined { return this.inventoryDefinitions.get(id); }
  getBattleItem(id: string): BattleItemDefinition | undefined { return this.battleItems.get(id); }
  getDefinitionIds(): readonly string[] { return [...this.inventoryDefinitions.keys()].sort(compareStableIds); }
}
