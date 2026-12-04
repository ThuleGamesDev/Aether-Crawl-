import { validateInventoryState } from '../inventory';
import {
  BASIS_POINT_SCALE, R2A_RULESET_VERSION, R2B_RULESET_VERSION, canonicalJson, compareStableIds, deepFreeze, hasOnly, isIdentifier, isRecord,
  isSafeInteger, validationFailure, validationSuccess,
  type BaseCombatantStats, type BattleEffect, type BattleItemTier, type BattleSpec, type CombatAction, type CombatantBuildInput, type CombatantSnapshot,
  type BattleRuleset, type ValidationResult,
} from '../content/model';
import type { ContentRegistry } from '../content/registry';
import { resolveSynergyLayout } from '../synergy';

const BASE_STAT_KEYS = [
  'maxHpMilli', 'startingHpMilli', 'maxStaminaMilli', 'startingStaminaMilli',
  'maxManaMilli', 'startingManaMilli',
  'staminaRegenerationPerSecondMilli', 'startingArmorMilli', 'activationRateBps',
  'physicalDamageBonusMilli', 'magicDamageBonusMilli',
  'meleeDamageBonusMilli', 'rangedDamageBonusMilli', 'spellDamageBonusMilli', 'criticalChanceBps', 'criticalDamageBonusMilli',
] as const;
const REQUIRED_BASE_STAT_KEYS = BASE_STAT_KEYS.filter(key => ![
  'physicalDamageBonusMilli', 'magicDamageBonusMilli', 'meleeDamageBonusMilli', 'rangedDamageBonusMilli',
  'spellDamageBonusMilli', 'criticalChanceBps', 'criticalDamageBonusMilli', 'maxManaMilli', 'startingManaMilli',
].includes(key));

function safeSum(values: readonly number[]): number | undefined {
  let total = 0n;
  for (const value of values) total += BigInt(value);
  if (total > BigInt(Number.MAX_SAFE_INTEGER) || total < BigInt(Number.MIN_SAFE_INTEGER)) return undefined;
  return Number(total);
}

function scaleActionAmount(amountMilli: number, bonusBps: number): number | undefined {
  const scaled = BigInt(amountMilli) * (BigInt(BASIS_POINT_SCALE) + BigInt(bonusBps)) / BigInt(BASIS_POINT_SCALE);
  return scaled > BigInt(Number.MAX_SAFE_INTEGER) ? undefined : Number(scaled);
}

function addFlatHitBonus(
  action: CombatAction, physicalBonusMilli: number, magicBonusMilli: number, typedAttackBonusMilli?: number,
): CombatAction | undefined {
  if (action.type !== 'damage') return action;
  const bonus = typedAttackBonusMilli !== undefined ? typedAttackBonusMilli
    : action.damageType === 'physical' ? physicalBonusMilli : action.damageType === 'magic' ? magicBonusMilli : 0;
  if (!bonus) return action;
  if ('amountMilli' in action) {
    const amountMilli = safeSum([action.amountMilli, bonus]);
    return amountMilli === undefined ? undefined : { ...action, amountMilli };
  }
  const minAmountMilli = safeSum([action.minAmountMilli, bonus]);
  const maxAmountMilli = safeSum([action.maxAmountMilli, bonus]);
  return minAmountMilli === undefined || maxAmountMilli === undefined
    ? undefined
    : { ...action, minAmountMilli, maxAmountMilli };
}

function scaleAction(
  action: CombatAction,
  bonuses: NonNullable<CombatantSnapshot['activeItems'][number]['synergyBonuses']>,
  physicalDamageBonusMilli: number,
  magicDamageBonusMilli: number,
  typedAttackBonusMilli?: number,
): CombatAction | undefined {
  if (action.type === 'damage') {
    const bonus = bonuses.damageBonusBps;
    if ('amountMilli' in action) {
      const amountMilli = scaleActionAmount(action.amountMilli, bonus);
      return amountMilli === undefined
        ? undefined
        : addFlatHitBonus({ ...action, amountMilli }, physicalDamageBonusMilli, magicDamageBonusMilli, typedAttackBonusMilli);
    }
    const minAmountMilli = scaleActionAmount(action.minAmountMilli, bonus);
    const maxAmountMilli = scaleActionAmount(action.maxAmountMilli, bonus);
    return minAmountMilli === undefined || maxAmountMilli === undefined
      ? undefined
      : addFlatHitBonus({ ...action, minAmountMilli, maxAmountMilli }, physicalDamageBonusMilli, magicDamageBonusMilli, typedAttackBonusMilli);
  }
  if (action.type === 'grantArmor') {
    const amountMilli = scaleActionAmount(action.amountMilli, bonuses.armorBonusBps);
    return amountMilli === undefined ? undefined : { ...action, amountMilli };
  }
  if (action.type === 'heal') {
    const amountMilli = scaleActionAmount(action.amountMilli, bonuses.healingBonusBps);
    return amountMilli === undefined ? undefined : { ...action, amountMilli };
  }
  return { ...action };
}

function scaleEffects(
  effects: readonly BattleEffect[],
  bonuses: NonNullable<CombatantSnapshot['activeItems'][number]['synergyBonuses']>,
  physicalDamageBonusMilli: number,
  magicDamageBonusMilli: number,
  attackStyle: NonNullable<BattleItemTier['attackStyle']> | undefined,
  typedAttackBonusMilli: number,
): ValidationResult<readonly BattleEffect[]> {
  const resolved: BattleEffect[] = [];
  for (const effect of effects) {
    const typedBonus = attackStyle && effect.trigger === 'onActivate' && effect.action.type === 'damage' && effect.action.target === 'opponent'
      ? typedAttackBonusMilli : undefined;
    const action = scaleAction(effect.action, bonuses, physicalDamageBonusMilli, magicDamageBonusMilli, typedBonus);
    if (!action) return validationFailure('INVALID_SNAPSHOT', 'A synergy-scaled action exceeds the safe integer range.');
    resolved.push({
      id: effect.id, trigger: effect.trigger, action,
      ...(effect.conditions && { conditions: effect.conditions }),
      ...(effect.chanceBps !== undefined && { chanceBps: effect.chanceBps }),
      ...(effect.internalCooldownMs !== undefined && { internalCooldownMs: effect.internalCooldownMs }),
    });
  }
  return validationSuccess(resolved);
}

function validateBaseStats(value: unknown): ValidationResult<BaseCombatantStats> {
  if (!isRecord(value) || !hasOnly(value, BASE_STAT_KEYS) || REQUIRED_BASE_STAT_KEYS.some(key => !isSafeInteger(value[key])) ||
      (value.physicalDamageBonusMilli !== undefined && !isSafeInteger(value.physicalDamageBonusMilli)) ||
      (value.magicDamageBonusMilli !== undefined && !isSafeInteger(value.magicDamageBonusMilli)) ||
      (value.meleeDamageBonusMilli !== undefined && !isSafeInteger(value.meleeDamageBonusMilli)) ||
      (value.rangedDamageBonusMilli !== undefined && !isSafeInteger(value.rangedDamageBonusMilli)) ||
      (value.spellDamageBonusMilli !== undefined && !isSafeInteger(value.spellDamageBonusMilli)) ||
      (value.criticalChanceBps !== undefined && !isSafeInteger(value.criticalChanceBps)) ||
      (value.criticalDamageBonusMilli !== undefined && !isSafeInteger(value.criticalDamageBonusMilli)) ||
      (value.maxManaMilli !== undefined && !isSafeInteger(value.maxManaMilli)) ||
      (value.startingManaMilli !== undefined && !isSafeInteger(value.startingManaMilli)) ||
      ((value.maxManaMilli === undefined) !== (value.startingManaMilli === undefined))) {
    return validationFailure('INVALID_SNAPSHOT', 'Base stats must contain safe integer fixed-point values only.');
  }
  const stats = value as unknown as BaseCombatantStats;
  if (stats.maxHpMilli <= 0 || stats.startingHpMilli <= 0 || stats.startingHpMilli > stats.maxHpMilli ||
      stats.maxStaminaMilli <= 0 || stats.startingStaminaMilli < 0 || stats.startingStaminaMilli > stats.maxStaminaMilli ||
      stats.staminaRegenerationPerSecondMilli < 0 || stats.startingArmorMilli < 0 || stats.activationRateBps <= -BASIS_POINT_SCALE ||
      (stats.maxManaMilli !== undefined && (stats.maxManaMilli <= 0 || stats.startingManaMilli! < 0 || stats.startingManaMilli! > stats.maxManaMilli)) ||
      (stats.physicalDamageBonusMilli ?? 0) < 0 || (stats.magicDamageBonusMilli ?? 0) < 0 ||
      (stats.meleeDamageBonusMilli ?? 0) < 0 || (stats.rangedDamageBonusMilli ?? 0) < 0 ||
      (stats.spellDamageBonusMilli ?? 0) < 0 || (stats.criticalChanceBps ?? 0) < 0 ||
      (stats.criticalChanceBps ?? 0) > BASIS_POINT_SCALE || (stats.criticalDamageBonusMilli ?? 0) < 0) {
    return validationFailure('INVALID_SNAPSHOT', 'Starting health, stamina, armor and activation rate are outside valid ranges.');
  }
  return validationSuccess({
    maxHpMilli: stats.maxHpMilli,
    startingHpMilli: stats.startingHpMilli,
    maxStaminaMilli: stats.maxStaminaMilli,
    startingStaminaMilli: stats.startingStaminaMilli,
    ...(stats.maxManaMilli !== undefined && { maxManaMilli: stats.maxManaMilli, startingManaMilli: stats.startingManaMilli }),
    staminaRegenerationPerSecondMilli: stats.staminaRegenerationPerSecondMilli,
    startingArmorMilli: stats.startingArmorMilli,
    activationRateBps: stats.activationRateBps,
    ...(stats.physicalDamageBonusMilli !== undefined && { physicalDamageBonusMilli: stats.physicalDamageBonusMilli }),
    ...(stats.magicDamageBonusMilli !== undefined && { magicDamageBonusMilli: stats.magicDamageBonusMilli }),
    ...(stats.meleeDamageBonusMilli !== undefined && { meleeDamageBonusMilli: stats.meleeDamageBonusMilli }),
    ...(stats.rangedDamageBonusMilli !== undefined && { rangedDamageBonusMilli: stats.rangedDamageBonusMilli }),
    ...(stats.spellDamageBonusMilli !== undefined && { spellDamageBonusMilli: stats.spellDamageBonusMilli }),
    ...(stats.criticalChanceBps !== undefined && { criticalChanceBps: stats.criticalChanceBps }),
    ...(stats.criticalDamageBonusMilli !== undefined && { criticalDamageBonusMilli: stats.criticalDamageBonusMilli }),
  });
}

/** A new combatant starts at the configured defaults; run callers pass persisted current HP explicitly. */
export function createDefaultBaseCombatantStats(ruleset: BattleRuleset): BaseCombatantStats {
  return deepFreeze({
    maxHpMilli: ruleset.maxHpMilli,
    startingHpMilli: ruleset.maxHpMilli,
    maxStaminaMilli: ruleset.maxStaminaMilli,
    startingStaminaMilli: ruleset.maxStaminaMilli,
    ...(ruleset.maxManaMilli !== undefined && { maxManaMilli: ruleset.maxManaMilli, startingManaMilli: ruleset.maxManaMilli }),
    staminaRegenerationPerSecondMilli: ruleset.staminaRegenerationPerSecondMilli,
    startingArmorMilli: 0,
    activationRateBps: 0,
  });
}

function resolve(input: unknown, content: ContentRegistry): ValidationResult<CombatantSnapshot> {
  if (!isRecord(input) || !hasOnly(input, ['combatantId', 'baseStats', 'inventory']) || !isIdentifier(input.combatantId)) {
    return validationFailure('INVALID_SNAPSHOT', 'A build requires a stable combatant ID, base stats and an R1A inventory.');
  }
  const baseStats = validateBaseStats(input.baseStats);
  if (!baseStats.ok) return baseStats;
  const manaEnabled = content.ruleset.maxManaMilli !== undefined;
  const hasMana = baseStats.value.maxManaMilli !== undefined;
  if (manaEnabled !== hasMana) {
    return validationFailure('INVALID_SNAPSHOT', manaEnabled
      ? 'Mana-enabled rulesets require a Mana pool on every combatant snapshot.'
      : 'Mana fields are only valid for an explicitly Mana-enabled ruleset.');
  }
  const inventory = validateInventoryState(input.inventory, content.inventoryRegistry, content.inventoryRules);
  if (!inventory.ok) return validationFailure('INVALID_SNAPSHOT', 'Inventory rejected: ' + inventory.diagnostic);

  const usesSpatialSynergies = content.ruleset.version === R2A_RULESET_VERSION || content.ruleset.version === R2B_RULESET_VERSION;
  const synergyResolution = usesSpatialSynergies ? resolveSynergyLayout(inventory.value, content) : undefined;
  if (synergyResolution && !synergyResolution.ok) {
    return validationFailure('INVALID_SNAPSHOT', 'Spatial synergy resolution failed: ' + synergyResolution.diagnostic);
  }

  const instances = new Map(inventory.value.instances.map(instance => [instance.instanceId, instance]));
  const activeItems: CombatantSnapshot['activeItems'][number][] = [];
  const armorBonuses: number[] = [];
  const rateBonuses: number[] = [];
  for (const placement of inventory.value.placements) {
    const instance = instances.get(placement.instanceId);
    const battleItem = instance && content.getBattleItem(instance.definitionId);
    if (!instance || !battleItem) {
      return validationFailure('INVALID_SNAPSHOT', 'Placed inventory item has no battle definition.');
    }
    const tier = battleItem.tiers.find(candidate => candidate.tier === instance.tier);
    if (!tier) {
      return validationFailure('INVALID_SNAPSHOT', 'No explicit battle tier ' + instance.tier + ' for ' + instance.definitionId + '.');
    }
    if (tier.manaCostMilli !== undefined && !manaEnabled) {
      return validationFailure('INVALID_SNAPSHOT', 'A Mana-cost item requires a Mana-enabled ruleset and combatant pools.');
    }
    const passiveBonuses = {
      activationRateBps: tier.passiveBonuses?.activationRateBps ?? 0,
      startingArmorMilli: tier.passiveBonuses?.startingArmorMilli ?? 0,
    };
    armorBonuses.push(passiveBonuses.startingArmorMilli);
    rateBonuses.push(passiveBonuses.activationRateBps);
    const synergyItem = synergyResolution?.ok
      ? synergyResolution.value.items.find(resolution => resolution.instanceId === instance.instanceId)
      : undefined;
    const synergyBonuses = synergyItem?.bonuses ?? {
      activationRateBps: 0,
      damageBonusBps: 0,
      armorBonusBps: 0,
      healingBonusBps: 0,
    };
    const typedAttackBonusMilli = tier.attackStyle === 'melee' ? baseStats.value.meleeDamageBonusMilli ?? 0
      : tier.attackStyle === 'ranged' ? baseStats.value.rangedDamageBonusMilli ?? 0
        : tier.attackStyle === 'spell' ? baseStats.value.spellDamageBonusMilli ?? 0 : 0;
    const effects = scaleEffects(tier.effects, synergyBonuses,
      baseStats.value.physicalDamageBonusMilli ?? 0, baseStats.value.magicDamageBonusMilli ?? 0,
      tier.attackStyle, typedAttackBonusMilli);
    if (!effects.ok) return effects;
    activeItems.push({
      instanceId: instance.instanceId,
      definitionId: instance.definitionId,
      tier: instance.tier,
      ...(tier.attackStyle && { attackStyle: tier.attackStyle }),
      placement: { anchor: { x: placement.anchor.x, y: placement.anchor.y }, rotation: placement.rotation },
      passiveBonuses,
      ...(tier.cooldownMs !== undefined && { cooldownMs: tier.cooldownMs }),
      ...(tier.initialDelayMs !== undefined && { initialDelayMs: tier.initialDelayMs }),
      staminaCostMilli: tier.staminaCostMilli ?? 0,
      ...(tier.manaCostMilli !== undefined && { manaCostMilli: tier.manaCostMilli }),
      effects: effects.value,
      ...(usesSpatialSynergies && {
        synergyBonuses,
        synergyContributions: synergyItem?.contributions ?? [],
      }),
    });
  }
  activeItems.sort((left, right) => compareStableIds(left.instanceId, right.instanceId));
  const startingArmorMilli = safeSum([baseStats.value.startingArmorMilli, ...armorBonuses]);
  const activationRateBps = safeSum([baseStats.value.activationRateBps, ...rateBonuses]);
  if (startingArmorMilli === undefined || activationRateBps === undefined || activationRateBps <= -BASIS_POINT_SCALE) {
    return validationFailure('INVALID_SNAPSHOT', 'Resolved passive stats exceed safe integer or activation-rate representation.');
  }
  const snapshot: CombatantSnapshot = {
    combatantId: input.combatantId,
    baseStats: baseStats.value,
    inventory: inventory.value,
    activeItems,
    resolvedStats: {
      maxHpMilli: baseStats.value.maxHpMilli,
      startingHpMilli: baseStats.value.startingHpMilli,
      maxStaminaMilli: baseStats.value.maxStaminaMilli,
      startingStaminaMilli: baseStats.value.startingStaminaMilli,
      ...(baseStats.value.maxManaMilli !== undefined && {
        maxManaMilli: baseStats.value.maxManaMilli,
        startingManaMilli: baseStats.value.startingManaMilli,
      }),
      staminaRegenerationPerSecondMilli: baseStats.value.staminaRegenerationPerSecondMilli,
      startingArmorMilli,
      activationRateBps,
    },
  };
  return validationSuccess(deepFreeze(snapshot));
}

export function resolveCombatantSnapshot(input: CombatantBuildInput | unknown, content: ContentRegistry): ValidationResult<CombatantSnapshot> {
  return resolve(input, content);
}

export function validateCombatantSnapshot(input: unknown, content: ContentRegistry): ValidationResult<CombatantSnapshot> {
  if (!isRecord(input) || !hasOnly(input, ['combatantId', 'baseStats', 'inventory', 'activeItems', 'resolvedStats'])) {
    return validationFailure('INVALID_SNAPSHOT', 'Snapshot contains unsupported fields or is not an object.');
  }
  const recomputed = resolve({ combatantId: input.combatantId, baseStats: input.baseStats, inventory: input.inventory }, content);
  if (!recomputed.ok) return recomputed;
  if (canonicalJson(recomputed.value) !== canonicalJson(input)) {
    return validationFailure('INVALID_SNAPSHOT', 'Resolved snapshot does not match its validated inventory and versioned content.');
  }
  return validationSuccess(recomputed.value);
}

export function validateBattleSpec(input: unknown, content: ContentRegistry): ValidationResult<BattleSpec> {
  if (!isRecord(input) || !hasOnly(input, ['seed', 'rulesetVersion', 'contentVersion', 'combatants']) ||
      !isSafeInteger(input.seed) || input.seed < 0 || input.seed > 0xffff_ffff ||
      input.rulesetVersion !== content.ruleset.version || input.contentVersion !== content.contentVersion ||
      !Array.isArray(input.combatants) || input.combatants.length !== 2) {
    return validationFailure('INVALID_BATTLE_SPEC', 'Battle spec requires a uint32 seed, matching versions and two snapshots.');
  }
  const first = validateCombatantSnapshot(input.combatants[0], content);
  if (!first.ok) return first;
  const second = validateCombatantSnapshot(input.combatants[1], content);
  if (!second.ok) return second;
  if (first.value.combatantId === second.value.combatantId) {
    return validationFailure('INVALID_BATTLE_SPEC', 'Combatant IDs must be different.');
  }
  return validationSuccess(deepFreeze({
    seed: input.seed,
    rulesetVersion: input.rulesetVersion,
    contentVersion: input.contentVersion,
    combatants: [first.value, second.value] as const,
  }));
}

export function createBattleSpec(
  seed: number,
  first: CombatantSnapshot,
  second: CombatantSnapshot,
  content: ContentRegistry,
): ValidationResult<BattleSpec> {
  return validateBattleSpec({
    seed,
    rulesetVersion: content.ruleset.version,
    contentVersion: content.contentVersion,
    combatants: [first, second],
  }, content);
}
