import { DEFAULT_INVENTORY_RULES } from '../inventory';
import type { Cell, InventoryItemDefinition, InventoryRules, InventoryState, Rotation } from '../inventory';
export { DEFAULT_INVENTORY_RULES } from '../inventory';
export type { Cell, InventoryItemDefinition, InventoryRules, InventoryState, Rotation } from '../inventory';

export const COMBAT_STAT_SCALE = 1_000;
export const BASIS_POINT_SCALE = 10_000;
export const CONTENT_VERSION = 'ab-r1b-fixtures-v1';
export const RULESET_VERSION = 'ab-r1b-rules-v1';
export const R2A_CONTENT_VERSION = 'ab-r2a-spatial-fixtures-v1';
export const R2A_RULESET_VERSION = 'ab-r2a-spatial-rules-v1';
export const R2B_CONTENT_VERSION = 'ab-r2b-dynamic-fixtures-v1';
export const R2B_RULESET_VERSION = 'ab-r2b-dynamic-rules-v1';

export type DamageType = 'physical' | 'magic' | 'true';
/** Delivery semantics are authored independently from damage type. */
export type AttackStyle = 'melee' | 'ranged' | 'spell';
export type ActionTarget = 'self' | 'opponent';
export type EffectTrigger =
  | 'battleStart' | 'onActivate' | 'onOwnHit' | 'onDamageDealt' | 'onDamageTaken'
  | 'onArmorGained' | 'onHeal' | 'onStatusApplied' | 'onStatusTick';
export type BattleStatusId = 'burn' | 'poison' | 'bleed' | 'shock' | 'chill' | 'regeneration';
export type RemovableBattleStatusId = Exclude<BattleStatusId, 'regeneration'>;

export type BattleStatusDefinition =
  | Readonly<{
      status: 'burn' | 'poison' | 'bleed'; behavior: 'periodicDamage'; durationMs: number;
      tickIntervalMs: number; amountPerStackMilli: number; damageType: 'physical' | 'magic';
      stackPolicy: 'add'; refreshPolicy: 'duration'; stackLossPerTick: 1;
    }>
  | Readonly<{
      status: 'regeneration'; behavior: 'periodicHeal'; durationMs: number;
      tickIntervalMs: number; amountPerStackMilli: number;
      stackPolicy: 'add'; refreshPolicy: 'duration'; stackLossPerTick: 1;
    }>
  | Readonly<{
      status: 'shock'; behavior: 'counter'; durationMs: number;
      stackPolicy: 'add'; refreshPolicy: 'duration';
    }>
  | Readonly<{
      status: 'chill'; behavior: 'slow'; durationMs: number; slowBpsPerStack: number;
      stackPolicy: 'add'; refreshPolicy: 'duration';
    }>;

export type BattleCondition =
  | Readonly<{ type: 'hpThreshold'; subject: 'owner' | 'opponent'; comparison: 'below' | 'atOrAbove'; thresholdBps: number }>
  | Readonly<{ type: 'resourceAtLeast'; subject: 'owner' | 'opponent'; resource: 'armor' | 'stamina'; amountMilli: number }>
  | Readonly<{ type: 'statusStacksAtLeast'; subject: 'owner' | 'opponent'; status: BattleStatusId; stacks: number }>
  | Readonly<{ type: 'eventDamageType'; damageType: DamageType }>
  | Readonly<{ type: 'eventStatus'; status: BattleStatusId }>
  | Readonly<{
      type: 'eventAmountAtLeast';
      measure: 'rawDamageMilli' | 'effectiveHpDamageMilli' | 'armorAbsorbedMilli' | 'effectiveHealingMilli' | 'armorGainedMilli' | 'statusStacksAdded' | 'statusStacksAtTick';
      threshold: number;
    }>
  | Readonly<{ type: 'activationKind'; kind: 'regular' | 'extra' }>
  | Readonly<{
      type: 'sourceItem'; relation: 'self' | BattleSynergyGeometry;
      affinity?: InventoryItemDefinition['affinities'][number];
      kind?: InventoryItemDefinition['kind'];
      definitionId?: string;
    }>;

export type BattleConversionSource =
  | Readonly<{ type: 'ownerArmor' }>
  | Readonly<{ type: 'eventEffectiveHealing' }>
  | Readonly<{ type: 'opponentStatusStacks'; status: BattleStatusId }>;

export type BattleConversionOutput =
  | Readonly<{ type: 'damage'; target: ActionTarget; damageType: DamageType }>
  | Readonly<{ type: 'grantArmor' | 'heal'; target: ActionTarget }>;

export type LegacyCombatAction =
  | Readonly<{
      type: 'damage'; target: ActionTarget; damageType: DamageType;
      amountMilli: number; allowReactions?: boolean;
    }>
  | Readonly<{
      type: 'damage'; target: ActionTarget; damageType: DamageType;
      minAmountMilli: number; maxAmountMilli: number; allowReactions?: boolean;
    }>
  | Readonly<{ type: 'heal'; target: ActionTarget; amountMilli: number }>
  | Readonly<{ type: 'grantArmor'; target: ActionTarget; amountMilli: number }>
  | Readonly<{
      type: 'applyStatus'; target: ActionTarget; status: 'burn'; stacks: number;
      damagePerStackMilli: number; tickIntervalMs: number; durationMs: number;
    }>
  | Readonly<{
      type: 'modifyStat'; target: ActionTarget; stat: 'activationRateBps';
      amountBps: number; durationMs: number; stacking: 'refresh';
    }>
  | Readonly<{ type: 'gainResource'; target: ActionTarget; resource: 'stamina'; amountMilli: number }>;

export type R2BCombatAction =
  | Readonly<{ type: 'applyStatus'; target: ActionTarget; status: BattleStatusId; stacks: number }>
  | Readonly<{ type: 'removeStatus'; target: ActionTarget; status: RemovableBattleStatusId; stacks: number | 'all' }>
  | Readonly<{
      type: 'convertStat'; source: BattleConversionSource; output: BattleConversionOutput;
      numerator: number; denominator: number;
    }>
  | Readonly<{ type: 'triggerItem'; selector: BattleSynergySelector; select: 'firstMatch' | 'eachMatch' }>;

export type CombatAction = LegacyCombatAction | R2BCombatAction;

export interface BattleEffect {
  readonly id: string;
  readonly trigger: EffectTrigger;
  readonly action: CombatAction;
  readonly conditions?: readonly BattleCondition[];
  readonly chanceBps?: number;
  readonly internalCooldownMs?: number;
}

export type BattleSynergyGeometry = 'adjacent' | 'marked' | 'global';
export type BattleSynergyStat = 'activationRateBps' | 'damageBonusBps' | 'armorBonusBps' | 'healingBonusBps';
export type BattleSynergyRecipient = 'source' | 'eachMatch';

/** Declarative, same-board selector. Multiple filters are combined with AND. */
export interface BattleSynergySelector {
  readonly geometry: BattleSynergyGeometry;
  readonly affinity?: InventoryItemDefinition['affinities'][number];
  readonly kind?: InventoryItemDefinition['kind'];
  readonly definitionId?: string;
}

export interface BattleSynergyRule {
  /** Stable and unique within this item tier. */
  readonly id: string;
  readonly selector: BattleSynergySelector;
  readonly recipient: BattleSynergyRecipient;
  readonly modifier: Readonly<{
    stat: BattleSynergyStat;
    operation: 'addPerMatch';
    /** Nonnegative basis points; activation rate is item-local. */
    amountBps: number;
  }>;
}

export interface BattleSynergyContribution {
  readonly sourceInstanceId: string;
  readonly ruleId: string;
  readonly matchedInstanceId: string;
  readonly recipientInstanceId: string;
  readonly stat: BattleSynergyStat;
  readonly amountBps: number;
}

export interface BattleSynergyBonusTotals {
  readonly activationRateBps: number;
  readonly damageBonusBps: number;
  readonly armorBonusBps: number;
  readonly healingBonusBps: number;
}

export interface PassiveBonuses {
  readonly activationRateBps: number;
  readonly startingArmorMilli: number;
}

export interface BattleItemTier {
  readonly tier: number;
  /** Optional R2B attack metadata; omitted legacy tiers retain their serialized identity. */
  readonly attackStyle?: AttackStyle;
  readonly cooldownMs?: number;
  readonly initialDelayMs?: number;
  readonly staminaCostMilli?: number;
  /** Optional separate resource cost; only explicitly classified spell items may use Mana. */
  readonly manaCostMilli?: number;
  readonly passiveBonuses?: Partial<PassiveBonuses>;
  readonly synergies?: readonly BattleSynergyRule[];
  readonly effects: readonly BattleEffect[];
}

export interface BattleItemDefinition {
  /** References the geometry definition in the same versioned content package. */
  readonly definitionId: string;
  readonly tiers: readonly BattleItemTier[];
}

export interface BattleRuleset {
  readonly version: string;
  readonly maxHpMilli: number;
  readonly maxStaminaMilli: number;
  readonly staminaRegenerationPerSecondMilli: number;
  /** Present together only for an explicitly Mana-enabled ruleset. */
  readonly maxManaMilli?: number;
  readonly manaRegenerationPerSecondMilli?: number;
  readonly regenerationTickMs: number;
  readonly minCooldownMs: number;
  readonly maxBattleDurationMs: number;
  readonly wrathStartMs: number;
  readonly wrathIntervalMs: number;
  readonly wrathBaseDamageMilli: number;
  readonly wrathDamageIncreaseMilli: number;
  readonly maxEventsPerBattle: number;
  readonly maxReactionsPerRoot: number;
  readonly maxSchedulerWork: number;
  readonly statusDefinitions?: readonly BattleStatusDefinition[];
  /** Opt-in environmental intervention. When present it replaces Wrath scheduling for this ruleset. */
  readonly minotaurIntervention?: MinotaurInterventionRules;
  /** Optional deterministic critical-hit policy, enabled only by an explicit R2B ruleset. */
  readonly criticalStrikes?: Readonly<{ maximumChanceBps: number; baseDamageMultiplierBps: number }>;
}

export interface MinotaurInterventionRules {
  readonly warningLeadMs: number;
  readonly interventionStartMs: number;
  readonly pulseIntervalMs: number;
  readonly basePulseDamageMilli: number;
  readonly pulseDamageIncreaseMilli: number;
  /** Final scheduled pulse. It applies at least the highest combatant max HP after regular actions. */
  readonly hardStopMs: number;
}

export interface ContentPackageInput {
  readonly contentVersion: string;
  readonly inventoryRules?: InventoryRules;
  readonly inventoryDefinitions: readonly InventoryItemDefinition[];
  readonly battleItems: readonly BattleItemDefinition[];
  readonly ruleset: BattleRuleset;
}

export interface BaseCombatantStats {
  readonly maxHpMilli: number;
  readonly startingHpMilli: number;
  readonly maxStaminaMilli: number;
  readonly startingStaminaMilli: number;
  /** Optional pair used only by Mana-enabled, versioned encounters. */
  readonly maxManaMilli?: number;
  readonly startingManaMilli?: number;
  readonly staminaRegenerationPerSecondMilli: number;
  readonly startingArmorMilli: number;
  readonly activationRateBps: number;
  /** Optional Expedition-only flat hit bonuses; omitted callers retain existing snapshots and behavior. */
  readonly physicalDamageBonusMilli?: number;
  readonly magicDamageBonusMilli?: number;
  /** Expedition-only direct attack bonuses, selected by explicit attackStyle metadata. */
  readonly meleeDamageBonusMilli?: number;
  readonly rangedDamageBonusMilli?: number;
  readonly spellDamageBonusMilli?: number;
  readonly criticalChanceBps?: number;
  /** Flat extra critical damage, in fixed-point milli-units. */
  readonly criticalDamageBonusMilli?: number;
}

export interface CombatantBuildInput {
  readonly combatantId: string;
  readonly baseStats: BaseCombatantStats;
  readonly inventory: InventoryState;
}

export interface ResolvedBattleItem {
  readonly instanceId: string;
  readonly definitionId: string;
  readonly tier: number;
  readonly attackStyle?: AttackStyle;
  readonly placement: Readonly<{ anchor: Cell; rotation: Rotation }>;
  readonly passiveBonuses: PassiveBonuses;
  /** Absent only for a passive item. */
  readonly cooldownMs?: number;
  readonly initialDelayMs?: number;
  readonly staminaCostMilli: number;
  readonly manaCostMilli?: number;
  readonly effects: readonly BattleEffect[];
  /** Present only in the explicitly versioned R2A package. */
  readonly synergyBonuses?: BattleSynergyBonusTotals;
  readonly synergyContributions?: readonly BattleSynergyContribution[];
}

export interface CombatantSnapshot {
  readonly combatantId: string;
  readonly baseStats: BaseCombatantStats;
  /** Canonical R1A state is retained so a snapshot can be revalidated against content. */
  readonly inventory: InventoryState;
  readonly activeItems: readonly ResolvedBattleItem[];
  readonly resolvedStats: Readonly<{
    maxHpMilli: number;
    startingHpMilli: number;
    maxStaminaMilli: number;
    startingStaminaMilli: number;
    maxManaMilli?: number;
    startingManaMilli?: number;
    staminaRegenerationPerSecondMilli: number;
    startingArmorMilli: number;
    activationRateBps: number;
  }>;
}

export interface BattleSpec {
  readonly seed: number;
  readonly rulesetVersion: string;
  readonly contentVersion: string;
  readonly combatants: readonly [CombatantSnapshot, CombatantSnapshot];
}

export type ContentErrorCode =
  | 'INVALID_CONTENT' | 'INVALID_RULESET' | 'INVALID_BATTLE_ITEM' | 'INVALID_EFFECT'
  | 'UNKNOWN_DEFINITION' | 'DUPLICATE_DEFINITION' | 'MISSING_BATTLE_ITEM'
  | 'INVALID_SNAPSHOT' | 'INVALID_BATTLE_SPEC' | 'UNSUPPORTED_VERSION' | 'INVALID_CONDITION';

export type ValidationFailure = Readonly<{ ok: false; code: ContentErrorCode; diagnostic: string }>;
export type ValidationResult<T> = Readonly<{ ok: true; value: T }> | ValidationFailure;

export const validationFailure = (code: ContentErrorCode, diagnostic: string): ValidationFailure => ({ ok: false, code, diagnostic });
export const validationSuccess = <T>(value: T): ValidationResult<T> => ({ ok: true, value });

export const DEFAULT_BATTLE_RULESET: BattleRuleset = Object.freeze({
  version: RULESET_VERSION,
  maxHpMilli: 100_000,
  maxStaminaMilli: 60_000,
  staminaRegenerationPerSecondMilli: 6_000,
  regenerationTickMs: 100,
  minCooldownMs: 50,
  maxBattleDurationMs: 120_000,
  wrathStartMs: 60_000,
  wrathIntervalMs: 1_000,
  wrathBaseDamageMilli: 5_000,
  wrathDamageIncreaseMilli: 5_000,
  maxEventsPerBattle: 1_000_000,
  maxReactionsPerRoot: 1_024,
  maxSchedulerWork: 500_000,
});

export const R2B_STATUS_DEFINITIONS: readonly BattleStatusDefinition[] = deepFreeze([
  { status: 'burn', behavior: 'periodicDamage', durationMs: 4_000, tickIntervalMs: 1_000, amountPerStackMilli: 1_500, damageType: 'magic', stackPolicy: 'add', refreshPolicy: 'duration', stackLossPerTick: 1 },
  { status: 'poison', behavior: 'periodicDamage', durationMs: 8_000, tickIntervalMs: 1_000, amountPerStackMilli: 1_000, damageType: 'magic', stackPolicy: 'add', refreshPolicy: 'duration', stackLossPerTick: 1 },
  { status: 'bleed', behavior: 'periodicDamage', durationMs: 6_000, tickIntervalMs: 1_000, amountPerStackMilli: 1_000, damageType: 'physical', stackPolicy: 'add', refreshPolicy: 'duration', stackLossPerTick: 1 },
  { status: 'shock', behavior: 'counter', durationMs: 6_000, stackPolicy: 'add', refreshPolicy: 'duration' },
  { status: 'chill', behavior: 'slow', durationMs: 5_000, slowBpsPerStack: 500, stackPolicy: 'add', refreshPolicy: 'duration' },
  { status: 'regeneration', behavior: 'periodicHeal', durationMs: 5_000, tickIntervalMs: 1_000, amountPerStackMilli: 1_000, stackPolicy: 'add', refreshPolicy: 'duration', stackLossPerTick: 1 },
]);

export const R2B_BATTLE_RULESET: BattleRuleset = deepFreeze({
  ...DEFAULT_BATTLE_RULESET,
  version: R2B_RULESET_VERSION,
  statusDefinitions: R2B_STATUS_DEFINITIONS,
});

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function hasOnly(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every(key => keys.includes(key));
}

export function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value);
}

export function isNonnegativeInteger(value: unknown): value is number {
  return isSafeInteger(value) && value >= 0;
}

export function isPositiveInteger(value: unknown): value is number {
  return isSafeInteger(value) && value > 0;
}

export function compareStableIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function canonicalJson(value: unknown): string {
  const normalize = (item: unknown): unknown => {
    if (item === undefined) return { __canonicalUndefined: true };
    if (Array.isArray(item)) return item.map(normalize);
    if (isRecord(item)) {
      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(item).sort(compareStableIds)) sorted[key] = normalize(item[key]);
      return sorted;
    }
    return item;
  };
  return JSON.stringify(normalize(value));
}
