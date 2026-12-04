import { InventoryRegistry } from '../inventory';
import { AFFINITIES, KINDS } from '../inventory';
import {
  BASIS_POINT_SCALE, DEFAULT_BATTLE_RULESET, DEFAULT_INVENTORY_RULES, R2A_RULESET_VERSION, R2B_CONTENT_VERSION, R2B_RULESET_VERSION, compareStableIds, deepFreeze,
  hasOnly, isIdentifier, isNonnegativeInteger, isPositiveInteger, isRecord, isSafeInteger, validationFailure, validationSuccess,
  type ActionTarget, type BattleCondition, type BattleEffect, type BattleItemDefinition, type BattleItemTier, type BattleStatusDefinition,
  type BattleSynergyRule, type BattleSynergySelector, type BattleRuleset, type CombatAction, type ContentErrorCode, type ContentPackageInput,
  type DamageType, type EffectTrigger, type InventoryItemDefinition, type InventoryRules,
  type MinotaurInterventionRules,
  type ValidationResult,
} from './model';

const LEGACY_EFFECT_TRIGGERS: readonly EffectTrigger[] = ['onActivate', 'onOwnHit', 'onDamageTaken'];
const R2B_EFFECT_TRIGGERS: readonly EffectTrigger[] = [
  'battleStart', 'onActivate', 'onOwnHit', 'onDamageDealt', 'onDamageTaken',
  'onArmorGained', 'onHeal', 'onStatusApplied', 'onStatusTick',
];
const DAMAGE_TYPES: readonly DamageType[] = ['physical', 'magic', 'true'];
const TARGETS: readonly ActionTarget[] = ['self', 'opponent'];
const RULESET_KEYS = Object.keys(DEFAULT_BATTLE_RULESET);
const positiveInt = (value: unknown): value is number => isPositiveInteger(value);
const nonnegativeInt = (value: unknown): value is number => isNonnegativeInteger(value);

function member<T extends string>(values: readonly T[], value: unknown): value is T {
  return values.some(candidate => candidate === value);
}

function validateAction(value: unknown, allowR2B: boolean): ValidationResult<CombatAction> {
  if (!isRecord(value)) return validationFailure('INVALID_EFFECT', 'An effect action must be an object.');
  const noTopLevelTarget = member(['convertStat', 'triggerItem'] as const, value.type);
  if ((noTopLevelTarget && !allowR2B) || (!noTopLevelTarget && !member(TARGETS, value.target))) {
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
          type: 'damage', target: value.target as ActionTarget, damageType: value.damageType,
          amountMilli: value.amountMilli, ...(value.allowReactions !== undefined && { allowReactions: value.allowReactions }),
        });
      }
      if (hasOnly(value, ['type', 'target', 'damageType', 'minAmountMilli', 'maxAmountMilli', 'allowReactions']) &&
          nonnegativeInt(value.minAmountMilli) && nonnegativeInt(value.maxAmountMilli) &&
          value.minAmountMilli <= value.maxAmountMilli && value.maxAmountMilli - value.minAmountMilli < 0x1_0000_0000) {
        return validationSuccess({
          type: 'damage', target: value.target as ActionTarget, damageType: value.damageType,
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
      return validationSuccess({ type: 'heal', target: value.target as ActionTarget, amountMilli: value.amountMilli });
    case 'grantArmor':
      if (!hasOnly(value, ['type', 'target', 'amountMilli']) || !nonnegativeInt(value.amountMilli)) {
        return validationFailure('INVALID_EFFECT', 'grantArmor requires a nonnegative fixed-point amount.');
      }
      return validationSuccess({ type: 'grantArmor', target: value.target as ActionTarget, amountMilli: value.amountMilli });
    case 'applyStatus':
      if (allowR2B && hasOnly(value, ['type', 'target', 'status', 'stacks']) &&
          member(['burn', 'poison', 'bleed', 'shock', 'chill', 'regeneration'] as const, value.status) && positiveInt(value.stacks)) {
        return validationSuccess({ type: 'applyStatus', target: value.target as ActionTarget, status: value.status, stacks: value.stacks });
      }
      if (allowR2B || !hasOnly(value, ['type', 'target', 'status', 'stacks', 'damagePerStackMilli', 'tickIntervalMs', 'durationMs']) ||
          value.status !== 'burn' || !positiveInt(value.stacks) || !nonnegativeInt(value.damagePerStackMilli) ||
          !positiveInt(value.tickIntervalMs) || !positiveInt(value.durationMs) || value.durationMs % value.tickIntervalMs !== 0) {
        return validationFailure('INVALID_EFFECT', 'Legacy Burn requires positive stacks, a nonnegative damage amount and duration divisible by its tick interval. R2B uses its versioned status definition.');
      }
      return validationSuccess({ type: 'applyStatus', target: value.target as ActionTarget, status: 'burn', stacks: value.stacks,
        damagePerStackMilli: value.damagePerStackMilli, tickIntervalMs: value.tickIntervalMs, durationMs: value.durationMs });
    case 'modifyStat':
      if (!hasOnly(value, ['type', 'target', 'stat', 'amountBps', 'durationMs', 'stacking']) ||
          value.stat !== 'activationRateBps' || !isSafeInteger(value.amountBps) ||
          value.amountBps <= -BASIS_POINT_SCALE || !positiveInt(value.durationMs) || value.stacking !== 'refresh') {
        return validationFailure('INVALID_EFFECT', 'Activation-rate modifiers require an amount above -100%, duration and refresh semantics.');
      }
      return validationSuccess({
        type: 'modifyStat', target: value.target as ActionTarget, stat: 'activationRateBps', amountBps: value.amountBps,
        durationMs: value.durationMs, stacking: 'refresh',
      });
    case 'gainResource':
      if (!hasOnly(value, ['type', 'target', 'resource', 'amountMilli']) ||
          value.resource !== 'stamina' || !nonnegativeInt(value.amountMilli)) {
        return validationFailure('INVALID_EFFECT', 'Resource gain currently supports a nonnegative stamina amount.');
      }
      return validationSuccess({ type: 'gainResource', target: value.target as ActionTarget, resource: 'stamina', amountMilli: value.amountMilli });
    case 'removeStatus':
      if (!allowR2B || !hasOnly(value, ['type', 'target', 'status', 'stacks']) ||
          !member(['burn', 'poison', 'bleed', 'shock', 'chill'] as const, value.status) ||
          (value.stacks !== 'all' && !positiveInt(value.stacks))) {
        return validationFailure('INVALID_EFFECT', 'removeStatus is R2B-only and requires a negative status plus a positive stack count or all.');
      }
      return validationSuccess({
        type: 'removeStatus', target: value.target as ActionTarget, status: value.status,
        stacks: value.stacks as number | 'all',
      });
    case 'convertStat': {
      if (!allowR2B || !hasOnly(value, ['type', 'source', 'output', 'numerator', 'denominator']) ||
          !isRecord(value.source) || !isRecord(value.output) || !nonnegativeInt(value.numerator) || !positiveInt(value.denominator)) {
        return validationFailure('INVALID_EFFECT', 'convertStat is R2B-only and requires a typed source/output plus integer ratio.');
      }
      let source: Extract<CombatAction, { type: 'convertStat' }>['source'];
      if (hasOnly(value.source, ['type']) && value.source.type === 'ownerArmor') source = { type: 'ownerArmor' };
      else if (hasOnly(value.source, ['type']) && value.source.type === 'eventEffectiveHealing') source = { type: 'eventEffectiveHealing' };
      else if (hasOnly(value.source, ['type', 'status']) && value.source.type === 'opponentStatusStacks' &&
          member(['burn', 'poison', 'bleed', 'shock', 'chill', 'regeneration'] as const, value.source.status)) {
        source = { type: 'opponentStatusStacks', status: value.source.status };
      } else return validationFailure('INVALID_EFFECT', 'convertStat has an unsupported source.');
      let output: Extract<CombatAction, { type: 'convertStat' }>['output'];
      if (hasOnly(value.output, ['type', 'target']) && member(['heal', 'grantArmor'] as const, value.output.type) && member(TARGETS, value.output.target)) {
        output = { type: value.output.type, target: value.output.target };
      } else if (hasOnly(value.output, ['type', 'target', 'damageType']) && value.output.type === 'damage' &&
          member(TARGETS, value.output.target) && member(DAMAGE_TYPES, value.output.damageType)) {
        output = { type: 'damage', target: value.output.target, damageType: value.output.damageType };
      } else return validationFailure('INVALID_EFFECT', 'convertStat has an unsupported output.');
      return validationSuccess({ type: 'convertStat', source, output, numerator: value.numerator, denominator: value.denominator });
    }
    case 'triggerItem': {
      if (!allowR2B || !hasOnly(value, ['type', 'selector', 'select']) ||
          (value.select !== 'firstMatch' && value.select !== 'eachMatch')) {
        return validationFailure('INVALID_EFFECT', 'triggerItem is R2B-only and requires a supported selector and match mode.');
      }
      const selector = validateSynergySelector(value.selector);
      if (!selector.ok) return selector;
      return validationSuccess({ type: 'triggerItem', selector: selector.value, select: value.select });
    }
    default:
      return validationFailure('INVALID_EFFECT', 'Unknown action type.');
  }
}

function isDamageTrigger(trigger: EffectTrigger): boolean {
  return trigger === 'onOwnHit' || trigger === 'onDamageDealt' || trigger === 'onDamageTaken';
}

function validateCondition(
  value: unknown, trigger: EffectTrigger, sourceDefinition: InventoryItemDefinition,
): ValidationResult<BattleCondition> {
  if (!isRecord(value)) return validationFailure('INVALID_CONDITION', 'A condition must be an object.');
  switch (value.type) {
    case 'hpThreshold':
      if (!hasOnly(value, ['type', 'subject', 'comparison', 'thresholdBps']) ||
          !member(['owner', 'opponent'] as const, value.subject) ||
          !member(['below', 'atOrAbove'] as const, value.comparison) || !nonnegativeInt(value.thresholdBps) || value.thresholdBps > BASIS_POINT_SCALE) {
        return validationFailure('INVALID_CONDITION', 'hpThreshold requires a subject, boundary and basis-point threshold from 0 to 10,000.');
      }
      return validationSuccess({ type: 'hpThreshold', subject: value.subject, comparison: value.comparison, thresholdBps: value.thresholdBps });
    case 'resourceAtLeast':
      if (!hasOnly(value, ['type', 'subject', 'resource', 'amountMilli']) ||
          !member(['owner', 'opponent'] as const, value.subject) || !member(['armor', 'stamina'] as const, value.resource) || !nonnegativeInt(value.amountMilli)) {
        return validationFailure('INVALID_CONDITION', 'resourceAtLeast requires owner/opponent, armor/stamina and a nonnegative milli amount.');
      }
      return validationSuccess({ type: 'resourceAtLeast', subject: value.subject, resource: value.resource, amountMilli: value.amountMilli });
    case 'statusStacksAtLeast':
      if (!hasOnly(value, ['type', 'subject', 'status', 'stacks']) ||
          !member(['owner', 'opponent'] as const, value.subject) ||
          !member(['burn', 'poison', 'bleed', 'shock', 'chill', 'regeneration'] as const, value.status) || !positiveInt(value.stacks)) {
        return validationFailure('INVALID_CONDITION', 'statusStacksAtLeast requires owner/opponent, a supported status and positive stack threshold.');
      }
      return validationSuccess({ type: 'statusStacksAtLeast', subject: value.subject, status: value.status, stacks: value.stacks });
    case 'eventDamageType':
      if (!hasOnly(value, ['type', 'damageType']) || !member(DAMAGE_TYPES, value.damageType) || !isDamageTrigger(trigger)) {
        return validationFailure('INVALID_CONDITION', 'eventDamageType is supported only on a damage trigger.');
      }
      return validationSuccess({ type: 'eventDamageType', damageType: value.damageType });
    case 'eventStatus':
      if (!hasOnly(value, ['type', 'status']) || !member(['burn', 'poison', 'bleed', 'shock', 'chill', 'regeneration'] as const, value.status) ||
          (trigger !== 'onStatusApplied' && trigger !== 'onStatusTick')) {
        return validationFailure('INVALID_CONDITION', 'eventStatus is supported only on a status-applied or status-tick trigger.');
      }
      return validationSuccess({ type: 'eventStatus', status: value.status });
    case 'eventAmountAtLeast': {
      const measures = ['rawDamageMilli', 'effectiveHpDamageMilli', 'armorAbsorbedMilli', 'effectiveHealingMilli', 'armorGainedMilli', 'statusStacksAdded', 'statusStacksAtTick'] as const;
      if (!hasOnly(value, ['type', 'measure', 'threshold']) || !member(measures, value.measure) || !nonnegativeInt(value.threshold)) {
        return validationFailure('INVALID_CONDITION', 'eventAmountAtLeast requires a supported measure and nonnegative threshold.');
      }
      const valid = isDamageTrigger(trigger)
        ? member(['rawDamageMilli', 'effectiveHpDamageMilli', 'armorAbsorbedMilli'] as const, value.measure)
        : trigger === 'onHeal' ? value.measure === 'effectiveHealingMilli'
          : trigger === 'onArmorGained' ? value.measure === 'armorGainedMilli'
            : trigger === 'onStatusApplied' ? value.measure === 'statusStacksAdded'
              : trigger === 'onStatusTick' ? value.measure === 'statusStacksAtTick'
                : false;
      if (!valid) return validationFailure('INVALID_CONDITION', 'eventAmountAtLeast measure is not present on this trigger.');
      return validationSuccess({ type: 'eventAmountAtLeast', measure: value.measure, threshold: value.threshold });
    }
    case 'activationKind':
      if (!hasOnly(value, ['type', 'kind']) || !member(['regular', 'extra'] as const, value.kind) || trigger !== 'onActivate') {
        return validationFailure('INVALID_CONDITION', 'activationKind is supported only on onActivate.');
      }
      return validationSuccess({ type: 'activationKind', kind: value.kind });
    case 'sourceItem': {
      if (!hasOnly(value, ['type', 'relation', 'affinity', 'kind', 'definitionId']) ||
          !member(['self', 'adjacent', 'marked', 'global'] as const, value.relation) || trigger === 'battleStart' ||
          (value.affinity !== undefined && !member(AFFINITIES, value.affinity)) ||
          (value.kind !== undefined && !member(KINDS, value.kind)) ||
          (value.definitionId !== undefined && !isIdentifier(value.definitionId))) {
        return validationFailure('INVALID_CONDITION', 'sourceItem requires an item-backed event trigger and supported relation/filters.');
      }
      if (value.relation === 'marked' && !sourceDefinition.synergyMarkers?.length) {
        return validationFailure('INVALID_CONDITION', 'A marked sourceItem condition requires markers on the listener item definition.');
      }
      return validationSuccess({
        type: 'sourceItem', relation: value.relation,
        ...(value.affinity !== undefined && { affinity: value.affinity }),
        ...(value.kind !== undefined && { kind: value.kind }),
        ...(value.definitionId !== undefined && { definitionId: value.definitionId }),
      });
    }
    default:
      return validationFailure('INVALID_CONDITION', 'Unknown R2B condition type.');
  }
}

function validateEffect(value: unknown, allowR2B: boolean, sourceDefinition: InventoryItemDefinition): ValidationResult<BattleEffect> {
  const keys = allowR2B
    ? ['id', 'trigger', 'action', 'conditions', 'chanceBps', 'internalCooldownMs']
    : ['id', 'trigger', 'action'];
  const triggers = allowR2B ? R2B_EFFECT_TRIGGERS : LEGACY_EFFECT_TRIGGERS;
  if (!isRecord(value) || !hasOnly(value, keys) || !isIdentifier(value.id) || !member(triggers, value.trigger)) {
    return validationFailure('INVALID_EFFECT', 'Effects require a stable ID and a trigger supported by the versioned ruleset.');
  }
  const action = validateAction(value.action, allowR2B);
  if (!action.ok) return action;
  if (allowR2B) {
    if (value.chanceBps !== undefined && (!nonnegativeInt(value.chanceBps) || value.chanceBps > BASIS_POINT_SCALE)) {
      return validationFailure('INVALID_EFFECT', 'chanceBps must be an integer from 0 to 10,000.');
    }
    if (value.internalCooldownMs !== undefined && !positiveInt(value.internalCooldownMs)) {
      return validationFailure('INVALID_EFFECT', 'internalCooldownMs must be a positive integer duration.');
    }
    if (value.conditions !== undefined && (!Array.isArray(value.conditions) || value.conditions.length > 16)) {
      return validationFailure('INVALID_EFFECT', 'An effect may declare at most 16 flat AND conditions.');
    }
    if (action.value.type === 'convertStat' && action.value.source.type === 'eventEffectiveHealing' && value.trigger !== 'onHeal') {
      return validationFailure('INVALID_EFFECT', 'eventEffectiveHealing conversion requires an onHeal trigger.');
    }
    if (action.value.type === 'triggerItem' && action.value.selector.geometry === 'marked' && !sourceDefinition.synergyMarkers?.length) {
      return validationFailure('INVALID_EFFECT', 'Marked triggerItem selection requires markers on the source item definition.');
    }
    const conditions: BattleCondition[] = [];
    for (const raw of value.conditions ?? []) {
      const condition = validateCondition(raw, value.trigger, sourceDefinition);
      if (!condition.ok) return condition;
      conditions.push(condition.value);
    }
    return validationSuccess({
      id: value.id, trigger: value.trigger, action: action.value,
      ...(conditions.length > 0 && { conditions }),
      ...(value.chanceBps !== undefined && { chanceBps: value.chanceBps }),
      ...(value.internalCooldownMs !== undefined && { internalCooldownMs: value.internalCooldownMs }),
    });
  }
  return validationSuccess({ id: value.id, trigger: value.trigger, action: action.value });
}

function validateStatusDefinition(value: unknown): ValidationResult<BattleStatusDefinition> {
  if (!isRecord(value) || !isIdentifier(value.status) || !member(['add'] as const, value.stackPolicy) || value.refreshPolicy !== 'duration' ||
      !positiveInt(value.durationMs)) {
    return validationFailure('INVALID_RULESET', 'R2B status definitions require a supported stack policy and positive duration.');
  }
  if (member(['burn', 'poison', 'bleed'] as const, value.status)) {
    const expectedDamageType = value.status === 'bleed' ? 'physical' : 'magic';
    if (!hasOnly(value, ['status', 'behavior', 'durationMs', 'tickIntervalMs', 'amountPerStackMilli', 'damageType', 'stackPolicy', 'refreshPolicy', 'stackLossPerTick']) ||
        value.behavior !== 'periodicDamage' || !positiveInt(value.tickIntervalMs) || !positiveInt(value.amountPerStackMilli) ||
        value.damageType !== expectedDamageType || value.stackLossPerTick !== 1 || value.durationMs % value.tickIntervalMs !== 0) {
      return validationFailure('INVALID_RULESET', `${value.status} requires periodic ${expectedDamageType} damage and one stack lost per tick.`);
    }
    return validationSuccess({
      status: value.status, behavior: 'periodicDamage', durationMs: value.durationMs,
      tickIntervalMs: value.tickIntervalMs, amountPerStackMilli: value.amountPerStackMilli,
      damageType: expectedDamageType, stackPolicy: 'add', refreshPolicy: 'duration', stackLossPerTick: 1,
    });
  }
  if (value.status === 'regeneration') {
    if (!hasOnly(value, ['status', 'behavior', 'durationMs', 'tickIntervalMs', 'amountPerStackMilli', 'stackPolicy', 'refreshPolicy', 'stackLossPerTick']) ||
        value.behavior !== 'periodicHeal' || !positiveInt(value.tickIntervalMs) || !positiveInt(value.amountPerStackMilli) ||
        value.stackLossPerTick !== 1 || value.durationMs % value.tickIntervalMs !== 0) {
      return validationFailure('INVALID_RULESET', 'Regeneration requires periodic healing and one stack lost per tick.');
    }
    return validationSuccess({
      status: 'regeneration', behavior: 'periodicHeal', durationMs: value.durationMs,
      tickIntervalMs: value.tickIntervalMs, amountPerStackMilli: value.amountPerStackMilli,
      stackPolicy: 'add', refreshPolicy: 'duration', stackLossPerTick: 1,
    });
  }
  if (value.status === 'shock') {
    if (!hasOnly(value, ['status', 'behavior', 'durationMs', 'stackPolicy', 'refreshPolicy']) || value.behavior !== 'counter') {
      return validationFailure('INVALID_RULESET', 'Shock is a timed counter with no implicit tick effect.');
    }
    return validationSuccess({ status: 'shock', behavior: 'counter', durationMs: value.durationMs, stackPolicy: 'add', refreshPolicy: 'duration' });
  }
  if (value.status === 'chill') {
    if (!hasOnly(value, ['status', 'behavior', 'durationMs', 'slowBpsPerStack', 'stackPolicy', 'refreshPolicy']) ||
        value.behavior !== 'slow' || !positiveInt(value.slowBpsPerStack)) {
      return validationFailure('INVALID_RULESET', 'Chill is a timed slow with positive basis points per stack.');
    }
    return validationSuccess({ status: 'chill', behavior: 'slow', durationMs: value.durationMs, slowBpsPerStack: value.slowBpsPerStack, stackPolicy: 'add', refreshPolicy: 'duration' });
  }
  return validationFailure('INVALID_RULESET', 'Unsupported R2B status definition.');
}

function validateRuleset(value: unknown): ValidationResult<BattleRuleset> {
  if (!isRecord(value) || !isIdentifier(value.version)) {
    return validationFailure('INVALID_RULESET', 'Ruleset fields and version are required.');
  }
  const isR2B = value.version === R2B_RULESET_VERSION;
  const allowedKeys = isR2B ? [...RULESET_KEYS, 'statusDefinitions', 'minotaurIntervention', 'criticalStrikes', 'maxManaMilli', 'manaRegenerationPerSecondMilli'] : RULESET_KEYS;
  if (!hasOnly(value, allowedKeys)) return validationFailure('INVALID_RULESET', 'Ruleset fields and version are required.');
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
  if ((rules.maxManaMilli === undefined) !== (rules.manaRegenerationPerSecondMilli === undefined) ||
      (rules.maxManaMilli !== undefined && (!isR2B || !positiveInt(rules.maxManaMilli))) ||
      (rules.manaRegenerationPerSecondMilli !== undefined && (!isR2B || !nonnegativeInt(rules.manaRegenerationPerSecondMilli)))) {
    return validationFailure('INVALID_RULESET', 'Mana capacity and regeneration must be configured together as positive/nonnegative R2B values.');
  }
  if (isR2B && (rules.maxEventsPerBattle > DEFAULT_BATTLE_RULESET.maxEventsPerBattle ||
      rules.maxReactionsPerRoot > DEFAULT_BATTLE_RULESET.maxReactionsPerRoot ||
      rules.maxSchedulerWork > DEFAULT_BATTLE_RULESET.maxSchedulerWork)) {
    return validationFailure('INVALID_RULESET', 'R2B event, reaction and scheduler budgets may not exceed the established simulator limits.');
  }
  let minotaurIntervention: MinotaurInterventionRules | undefined;
  if (value.minotaurIntervention !== undefined) {
    const raw = value.minotaurIntervention;
    if (!isR2B || !isRecord(raw) || !hasOnly(raw, [
      'warningLeadMs', 'interventionStartMs', 'pulseIntervalMs', 'basePulseDamageMilli', 'pulseDamageIncreaseMilli', 'hardStopMs',
    ]) || !positiveInt(raw.warningLeadMs) || !positiveInt(raw.interventionStartMs) || !positiveInt(raw.pulseIntervalMs) ||
        !positiveInt(raw.basePulseDamageMilli) || !positiveInt(raw.pulseDamageIncreaseMilli) || !positiveInt(raw.hardStopMs)) {
      return validationFailure('INVALID_RULESET', 'Minotaur intervention requires positive R2B timing and damage values.');
    }
    const pulseSpan = raw.hardStopMs - raw.interventionStartMs;
    const pulseCount = Math.floor(pulseSpan / raw.pulseIntervalMs) + 1;
    const lastEscalatingPulse = BigInt(raw.basePulseDamageMilli) +
      BigInt(Math.max(0, pulseCount - 2)) * BigInt(raw.pulseDamageIncreaseMilli);
    const boundedWork = pulseCount * 3 + 2;
    if (raw.warningLeadMs >= raw.interventionStartMs || raw.hardStopMs <= raw.interventionStartMs ||
        raw.hardStopMs >= rules.maxBattleDurationMs || pulseSpan % raw.pulseIntervalMs !== 0 ||
        pulseCount < 2 || !isSafeInteger(Number(lastEscalatingPulse)) || Number(lastEscalatingPulse) < 0 ||
        !isSafeInteger(boundedWork) || boundedWork > rules.maxEventsPerBattle || boundedWork > rules.maxSchedulerWork) {
      return validationFailure('INVALID_RULESET', 'Minotaur warning, pulse cadence and hard stop must be ordered, aligned, bounded and before timeout.');
    }
    minotaurIntervention = {
      warningLeadMs: raw.warningLeadMs,
      interventionStartMs: raw.interventionStartMs,
      pulseIntervalMs: raw.pulseIntervalMs,
      basePulseDamageMilli: raw.basePulseDamageMilli,
      pulseDamageIncreaseMilli: raw.pulseDamageIncreaseMilli,
      hardStopMs: raw.hardStopMs,
    };
  }
  let criticalStrikes: BattleRuleset['criticalStrikes'];
  if (value.criticalStrikes !== undefined) {
    const raw = value.criticalStrikes;
    if (!isR2B || !isRecord(raw) || !hasOnly(raw, ['maximumChanceBps', 'baseDamageMultiplierBps']) ||
        !positiveInt(raw.maximumChanceBps) || raw.maximumChanceBps > BASIS_POINT_SCALE ||
        !positiveInt(raw.baseDamageMultiplierBps) || raw.baseDamageMultiplierBps < BASIS_POINT_SCALE) {
      return validationFailure('INVALID_RULESET', 'Critical hits require a bounded deterministic R2B chance cap and multiplier of at least 1×.');
    }
    criticalStrikes = { maximumChanceBps: raw.maximumChanceBps, baseDamageMultiplierBps: raw.baseDamageMultiplierBps };
  }
  let statusDefinitions: BattleStatusDefinition[] | undefined;
  if (isR2B) {
    if (!Array.isArray(value.statusDefinitions) || value.statusDefinitions.length !== 6) {
      return validationFailure('INVALID_RULESET', 'The R2B ruleset requires exactly one definition for each supported status.');
    }
    statusDefinitions = [];
    const statusIds = new Set<string>();
    for (const raw of value.statusDefinitions) {
      const definition = validateStatusDefinition(raw);
      if (!definition.ok) return definition;
      if (statusIds.has(definition.value.status)) return validationFailure('INVALID_RULESET', 'R2B status definitions must be unique.');
      statusIds.add(definition.value.status);
      statusDefinitions.push(definition.value);
    }
    const required = ['burn', 'poison', 'bleed', 'shock', 'chill', 'regeneration'];
    if (required.some(status => !statusIds.has(status))) return validationFailure('INVALID_RULESET', 'R2B status definitions are incomplete.');
  }
  return validationSuccess({
    version: rules.version,
    maxHpMilli: rules.maxHpMilli,
    maxStaminaMilli: rules.maxStaminaMilli,
    staminaRegenerationPerSecondMilli: rules.staminaRegenerationPerSecondMilli,
    ...(rules.maxManaMilli !== undefined && { maxManaMilli: rules.maxManaMilli }),
    ...(rules.manaRegenerationPerSecondMilli !== undefined && { manaRegenerationPerSecondMilli: rules.manaRegenerationPerSecondMilli }),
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
    ...(statusDefinitions && { statusDefinitions }),
    ...(minotaurIntervention && { minotaurIntervention }),
    ...(criticalStrikes && { criticalStrikes }),
  });
}

function validateSynergySelector(value: unknown): ValidationResult<BattleSynergySelector> {
  if (!isRecord(value) || !hasOnly(value, ['geometry', 'affinity', 'kind', 'definitionId']) ||
      !member(['adjacent', 'marked', 'global'] as const, value.geometry) ||
      (value.affinity !== undefined && !member(AFFINITIES, value.affinity)) ||
      (value.kind !== undefined && !member(KINDS, value.kind)) ||
      (value.definitionId !== undefined && !isIdentifier(value.definitionId))) {
    return validationFailure('INVALID_BATTLE_ITEM', 'A spatial selector requires supported geometry and optional affinity/kind/definition filters.');
  }
  return validationSuccess({
    geometry: value.geometry,
    ...(value.affinity !== undefined && { affinity: value.affinity }),
    ...(value.kind !== undefined && { kind: value.kind }),
    ...(value.definitionId !== undefined && { definitionId: value.definitionId }),
  });
}

function validateSynergy(value: unknown): ValidationResult<BattleSynergyRule> {
  if (!isRecord(value) || !hasOnly(value, ['id', 'selector', 'recipient', 'modifier']) || !isIdentifier(value.id) ||
      (value.recipient !== 'source' && value.recipient !== 'eachMatch') || !isRecord(value.modifier) ||
      !hasOnly(value.modifier, ['stat', 'operation', 'amountBps']) ||
      !member(['activationRateBps', 'damageBonusBps', 'armorBonusBps', 'healingBonusBps'] as const, value.modifier.stat) ||
      value.modifier.operation !== 'addPerMatch' || !isPositiveInteger(value.modifier.amountBps)) {
    return validationFailure('INVALID_BATTLE_ITEM', 'Synergy rules require a stable ID, supported selector, recipient and positive nonnegative basis-point modifier.');
  }
  const selector = validateSynergySelector(value.selector);
  if (!selector.ok) return selector;
  return validationSuccess({
    id: value.id, selector: selector.value, recipient: value.recipient,
    modifier: { stat: value.modifier.stat, operation: 'addPerMatch', amountBps: value.modifier.amountBps },
  });
}

function validateTier(
  value: unknown, maxTier: number, allowSynergies: boolean, allowR2B: boolean, sourceDefinition: InventoryItemDefinition,
): ValidationResult<BattleItemTier> {
  if (!isRecord(value) || !hasOnly(value, ['tier', 'attackStyle', 'cooldownMs', 'initialDelayMs', 'staminaCostMilli', 'manaCostMilli', 'passiveBonuses', 'synergies', 'effects']) ||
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
  if (value.manaCostMilli !== undefined && (!allowR2B || !nonnegativeInt(value.manaCostMilli) || sourceDefinition.kind !== 'spell')) {
    return validationFailure('INVALID_BATTLE_ITEM', 'Mana cost requires an explicitly classified R2B spell and a nonnegative fixed-point value.');
  }
  if ((value.staminaCostMilli ?? 0) > 0 && (value.manaCostMilli ?? 0) > 0) {
    return validationFailure('INVALID_BATTLE_ITEM', 'An activation may spend Stamina or Mana, never both.');
  }
  if (value.attackStyle !== undefined && (!allowR2B ||
      !member(['melee', 'ranged', 'spell'] as const, value.attackStyle) ||
      (value.attackStyle !== 'spell' && sourceDefinition.kind !== 'weapon') ||
      (value.attackStyle === 'spell' && sourceDefinition.kind !== 'spell'))) {
    return validationFailure('INVALID_BATTLE_ITEM', 'Attack style must be explicitly declared on an R2B weapon or spell item.');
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
    const effect = validateEffect(raw, allowR2B, sourceDefinition);
    if (!effect.ok) return effect;
    if (effectIds.has(effect.value.id)) return validationFailure('INVALID_EFFECT', 'Effect IDs must be unique within an item tier.');
    effectIds.add(effect.value.id);
    effects.push(effect.value);
  }
  const synergies: BattleSynergyRule[] = [];
  const synergyIds = new Set<string>();
  if (value.synergies !== undefined) {
    if (!allowSynergies) return validationFailure('INVALID_BATTLE_ITEM', 'Synergy rules require an explicitly versioned R2A or R2B ruleset.');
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
  if (!isTimed && (value.initialDelayMs !== undefined || (value.staminaCostMilli ?? 0) !== 0 || (value.manaCostMilli ?? 0) !== 0 || effects.length > 0)) {
    return validationFailure('INVALID_BATTLE_ITEM', 'Passive items have no timer, resource cost, or triggered effects.');
  }
  if (isTimed && effects.some(effect => effect.trigger === 'onActivate' && effect.action.type === 'modifyStat' && effect.action.durationMs <= 0)) {
    return validationFailure('INVALID_BATTLE_ITEM', 'Timed item modifiers must have positive durations.');
  }
  if (!isTimed && !passiveBonuses) return validationFailure('INVALID_BATTLE_ITEM', 'A passive item must declare at least one passive bonus.');

  return validationSuccess({
    tier: tierNumber,
    ...(value.attackStyle !== undefined && { attackStyle: value.attackStyle as 'melee' | 'ranged' | 'spell' }),
    ...(isTimed && { cooldownMs: value.cooldownMs as number, initialDelayMs: (value.initialDelayMs as number | undefined) ?? 0 }),
    staminaCostMilli: (value.staminaCostMilli as number | undefined) ?? 0,
    ...(value.manaCostMilli !== undefined && { manaCostMilli: value.manaCostMilli as number }),
    ...(passiveBonuses && { passiveBonuses }),
    ...(value.synergies !== undefined && { synergies: synergies.sort((left, right) => compareStableIds(left.id, right.id)) }),
    effects: effects.sort((left, right) => compareStableIds(left.id, right.id)),
  });
}

function validateBattleItem(
  value: unknown, maxTier: number, allowSynergies: boolean, allowR2B: boolean,
  sourceDefinition?: InventoryItemDefinition,
): ValidationResult<BattleItemDefinition> {
  if (!isRecord(value) || !hasOnly(value, ['definitionId', 'tiers']) || !isIdentifier(value.definitionId) || !Array.isArray(value.tiers) || !value.tiers.length) {
    return validationFailure('INVALID_BATTLE_ITEM', 'A battle item requires a definition ID and explicit tier records.');
  }
  const tiers: BattleItemTier[] = [];
  if (!sourceDefinition) return validationFailure('UNKNOWN_DEFINITION', 'Battle item references an unknown inventory definition.');
  const seen = new Set<number>();
  for (const raw of value.tiers) {
    const tier = validateTier(raw, maxTier, allowSynergies, allowR2B, sourceDefinition);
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
    const usesR2BContent = input.contentVersion === R2B_CONTENT_VERSION || input.contentVersion.startsWith(R2B_CONTENT_VERSION + '-');
    const isR2B = rulesetResult.value.version === R2B_RULESET_VERSION;
    if (usesR2BContent !== isR2B) {
      return validationFailure('UNSUPPORTED_VERSION', 'R2B content and ruleset versions must be selected together.');
    }
    const allowSynergies = rulesetResult.value.version === R2A_RULESET_VERSION || isR2B;
    const battleItems = new Map<string, BattleItemDefinition>();
    for (const raw of input.battleItems) {
      const sourceId = isRecord(raw) ? raw.definitionId : undefined;
      const definitionCandidate = typeof sourceId === 'string' ? canonicalInventory.get(sourceId) : undefined;
      const item = validateBattleItem(raw, inventoryRules.maxTier, allowSynergies, isR2B, definitionCandidate);
      if (!item.ok) return item;
      if (rulesetResult.value.maxManaMilli === undefined && item.value.tiers.some(tier => tier.manaCostMilli !== undefined)) {
        return validationFailure('INVALID_BATTLE_ITEM', 'Mana-cost items require a ruleset with an explicit Mana pool.');
      }
      if (!canonicalInventory.has(item.value.definitionId)) {
        return validationFailure('UNKNOWN_DEFINITION', 'Battle item references an unknown inventory definition: ' + item.value.definitionId + '.');
      }
      if (battleItems.has(item.value.definitionId)) return validationFailure('DUPLICATE_DEFINITION', 'Repeated battle item ' + item.value.definitionId + '.');
      const sourceDefinition = canonicalInventory.get(item.value.definitionId)!;
      for (const tier of item.value.tiers) {
        for (const rule of tier.synergies ?? []) {
          if (rule.selector.definitionId && !canonicalInventory.has(rule.selector.definitionId)) {
            return validationFailure('UNKNOWN_DEFINITION', 'Synergy selector references an unknown inventory definition: ' + rule.selector.definitionId + '.');
          }
          if (rule.selector.geometry === 'marked' && !sourceDefinition.synergyMarkers?.length) {
            return validationFailure('INVALID_BATTLE_ITEM', 'Marked synergy rule ' + rule.id + ' requires markers on source definition ' + sourceDefinition.id + '.');
          }
        }
        for (const effect of tier.effects) {
          const selectors: BattleSynergySelector[] = [];
          if (effect.action.type === 'triggerItem') selectors.push(effect.action.selector);
          for (const condition of effect.conditions ?? []) {
            if (condition.type === 'sourceItem' && condition.relation !== 'self') {
              selectors.push({
                geometry: condition.relation,
                ...(condition.affinity && { affinity: condition.affinity }),
                ...(condition.kind && { kind: condition.kind }),
                ...(condition.definitionId && { definitionId: condition.definitionId }),
              });
            } else if (condition.type === 'sourceItem' && condition.definitionId && !canonicalInventory.has(condition.definitionId)) {
              return validationFailure('UNKNOWN_DEFINITION', 'Source filter references an unknown inventory definition: ' + condition.definitionId + '.');
            }
          }
          for (const selector of selectors) {
            if (selector.definitionId && !canonicalInventory.has(selector.definitionId)) {
              return validationFailure('UNKNOWN_DEFINITION', 'Dynamic selector references an unknown inventory definition: ' + selector.definitionId + '.');
            }
          }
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
