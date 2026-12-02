import { DEFAULT_INVENTORY_RULES } from '../inventory';
import type { Cell, InventoryItemDefinition, InventoryRules, InventoryState, Rotation } from '../inventory';
export { DEFAULT_INVENTORY_RULES } from '../inventory';
export type { Cell, InventoryItemDefinition, InventoryRules, InventoryState, Rotation } from '../inventory';

export const COMBAT_STAT_SCALE = 1_000;
export const BASIS_POINT_SCALE = 10_000;
export const CONTENT_VERSION = 'ab-r1b-fixtures-v1';
export const RULESET_VERSION = 'ab-r1b-rules-v1';

export type DamageType = 'physical' | 'magic' | 'true';
export type ActionTarget = 'self' | 'opponent';
export type EffectTrigger = 'onActivate' | 'onOwnHit' | 'onDamageTaken';

export type CombatAction =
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

export interface BattleEffect {
  readonly id: string;
  readonly trigger: EffectTrigger;
  readonly action: CombatAction;
}

export interface PassiveBonuses {
  readonly activationRateBps: number;
  readonly startingArmorMilli: number;
}

export interface BattleItemTier {
  readonly tier: number;
  readonly cooldownMs?: number;
  readonly initialDelayMs?: number;
  readonly staminaCostMilli?: number;
  readonly passiveBonuses?: Partial<PassiveBonuses>;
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
  readonly staminaRegenerationPerSecondMilli: number;
  readonly startingArmorMilli: number;
  readonly activationRateBps: number;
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
  readonly placement: Readonly<{ anchor: Cell; rotation: Rotation }>;
  readonly passiveBonuses: PassiveBonuses;
  /** Absent only for a passive item. */
  readonly cooldownMs?: number;
  readonly initialDelayMs?: number;
  readonly staminaCostMilli: number;
  readonly effects: readonly BattleEffect[];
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
  | 'INVALID_SNAPSHOT' | 'INVALID_BATTLE_SPEC' | 'UNSUPPORTED_VERSION';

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
