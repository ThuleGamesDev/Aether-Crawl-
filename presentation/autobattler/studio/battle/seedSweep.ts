import type { ItemBattleStats } from '../../../../autobattler/combat';

export const LEGACY_SEED_SWEEP_SCHEMA_VERSION = 'ab-r1c1-seed-sweep-v1' as const;
export const R2B_SEED_SWEEP_SCHEMA_VERSION = 'ab-r2b-seed-sweep-v2' as const;

export interface SeedSweepItemTotalsBase {
  readonly combatantId: string;
  readonly itemInstanceId: string;
  readonly definitionId: string;
  readonly acceptedActivations: number;
  readonly rejectedActivations: number;
  readonly rawDamageMilli: number;
  readonly effectiveHpDamageMilli: number;
  readonly armorAbsorbedMilli: number;
  readonly effectiveHealingMilli: number;
  readonly armorGeneratedMilli: number;
  readonly overkillMilli: number;
  readonly overhealMilli: number;
  readonly statusTicks: number;
  readonly reactions: number;
}

/** Additional per-item simulator counters emitted only by the R2B schema. */
export interface R2BSeedSweepItemCounters {
  readonly regularActivations: number;
  readonly extraActivations: number;
  readonly rejectedExtraActivations: number;
  readonly acceptedReactions: number;
  readonly suppressedReactions: number;
  readonly statusStacksAdded: number;
  readonly statusStacksRemoved: number;
  readonly conversionCount: number;
  readonly conversionInputArmorMilli: number;
  readonly conversionInputHealingMilli: number;
  readonly conversionInputStatusStacks: number;
  readonly conversionOutputMilli: number;
}

export interface R2BSeedSweepItemTotals extends SeedSweepItemTotalsBase, R2BSeedSweepItemCounters {}
export type SeedSweepItemTotals = SeedSweepItemTotalsBase | R2BSeedSweepItemTotals;

export interface SeedSweepBattleSummary {
  readonly seed: number;
  readonly simulatorStatus: 'simulated' | 'simulationFailure' | 'invalidSpec';
  readonly outcomeType?: 'victory' | 'draw' | 'timeout' | 'simulationError';
  readonly winnerId?: string;
  readonly durationMs: number | null;
  readonly error?: Readonly<{ code: string; diagnostic: string }>;
  /** Compact deterministic simulator counters only; event logs are intentionally omitted. */
  readonly itemStats: readonly ItemBattleStats[];
}

interface SeedSweepReportBase {
  readonly contentVersion: string;
  readonly rulesetVersion: string;
  readonly setupFingerprint: string;
  readonly startingSeed: number;
  readonly seedCount: number;
  readonly seedWrap: 'uint32 addition modulo 2^32';
  readonly seeds: readonly number[];
  readonly attempted: number;
  readonly outcomes: Readonly<{
    victory: number;
    defeat: number;
    draw: number;
    timeout: number;
    error: number;
  }>;
  readonly validCompletedBattles: number;
  readonly medianCompletedDurationMs: number | null;
  /** First seed's compact worker output; suitable for comparison with a direct simulator call. */
  readonly firstBattleSummary: SeedSweepBattleSummary;
  readonly technicalErrorSamples: readonly Readonly<{ seed: number; code: string; diagnostic: string }>[];
}

/** Legacy reports retain their original v1 shape; R2B reports version the added counters. */
export type SeedSweepReport =
  | (SeedSweepReportBase & Readonly<{
      schemaVersion: typeof LEGACY_SEED_SWEEP_SCHEMA_VERSION;
      itemTotals: readonly SeedSweepItemTotalsBase[];
    }>)
  | (SeedSweepReportBase & Readonly<{
      schemaVersion: typeof R2B_SEED_SWEEP_SCHEMA_VERSION;
      itemTotals: readonly R2BSeedSweepItemTotals[];
    }>);

export type SeedSweepAggregateRow = {
  -readonly [Key in keyof SeedSweepItemTotalsBase]: SeedSweepItemTotalsBase[Key]
} & Partial<{
  -readonly [Key in keyof R2BSeedSweepItemCounters]: R2BSeedSweepItemCounters[Key]
}>;

export interface SeedSweepProgress {
  readonly completed: number;
  readonly total: number;
  readonly currentSeed: number;
}

export type SeedSweepWorkerMessage =
  | Readonly<{
      type: 'run'; runId: number; content: unknown; combatants: readonly [unknown, unknown];
      heroId: string; setupFingerprint: string; startingSeed: number; count: number;
    }>
  | Readonly<{ type: 'cancel'; runId: number }>;

export type SeedSweepWorkerReply =
  | Readonly<{ type: 'progress'; runId: number; progress: SeedSweepProgress }>
  | Readonly<{ type: 'complete'; runId: number; report: SeedSweepReport }>
  | Readonly<{ type: 'cancelled'; runId: number; progress: SeedSweepProgress }>
  | Readonly<{ type: 'error'; runId: number; diagnostic: string }>;

export function addSafeAggregate(total: number, addition: number): number {
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(addition)) {
    throw new RangeError('Aggregate contains a value outside the safe integer range.');
  }
  const sum = BigInt(total) + BigInt(addition);
  if (sum > BigInt(Number.MAX_SAFE_INTEGER) || sum < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError('Aggregate exceeds the safe integer range.');
  }
  return Number(sum);
}

/**
 * Aggregate simulator counters by combatant/item identity. The worker and tests
 * share this adapter so its first-seed totals can be compared with direct engine
 * output without retaining any event logs.
 */
export function addItemStatsToSeedSweepTotals(
  target: Map<string, SeedSweepAggregateRow>,
  rows: readonly ItemBattleStats[],
  includeR2BCounters: boolean,
): void {
  const add = (total: number, value: number, label: string): number => {
    if (!Number.isSafeInteger(value)) throw new RangeError(`R2B aggregate ${label} is missing or unsafe.`);
    return addSafeAggregate(total, value);
  };
  for (const row of rows) {
    const key = JSON.stringify([row.combatantId, row.itemInstanceId]);
    let totals = target.get(key);
    if (!totals) {
      totals = {
        combatantId: row.combatantId,
        itemInstanceId: row.itemInstanceId,
        definitionId: row.definitionId,
        acceptedActivations: 0,
        rejectedActivations: 0,
        rawDamageMilli: 0,
        effectiveHpDamageMilli: 0,
        armorAbsorbedMilli: 0,
        effectiveHealingMilli: 0,
        armorGeneratedMilli: 0,
        overkillMilli: 0,
        overhealMilli: 0,
        statusTicks: 0,
        reactions: 0,
        ...(includeR2BCounters && {
          regularActivations: 0,
          extraActivations: 0,
          rejectedExtraActivations: 0,
          acceptedReactions: 0,
          suppressedReactions: 0,
          statusStacksAdded: 0,
          statusStacksRemoved: 0,
          conversionCount: 0,
          conversionInputArmorMilli: 0,
          conversionInputHealingMilli: 0,
          conversionInputStatusStacks: 0,
          conversionOutputMilli: 0,
        }),
      };
    }
    totals.acceptedActivations = addSafeAggregate(totals.acceptedActivations, row.acceptedActivations);
    totals.rejectedActivations = addSafeAggregate(totals.rejectedActivations, row.failedActivationAttempts);
    totals.rawDamageMilli = addSafeAggregate(totals.rawDamageMilli, row.rawDamageMilli);
    totals.effectiveHpDamageMilli = addSafeAggregate(totals.effectiveHpDamageMilli, row.effectiveHpDamageMilli);
    totals.armorAbsorbedMilli = addSafeAggregate(totals.armorAbsorbedMilli, row.armorAbsorbedMilli);
    totals.effectiveHealingMilli = addSafeAggregate(totals.effectiveHealingMilli, row.effectiveHealingMilli);
    totals.armorGeneratedMilli = addSafeAggregate(totals.armorGeneratedMilli, row.armorGeneratedMilli);
    totals.overkillMilli = addSafeAggregate(totals.overkillMilli, row.overkillMilli);
    totals.overhealMilli = addSafeAggregate(totals.overhealMilli, row.overhealMilli);
    totals.statusTicks = addSafeAggregate(totals.statusTicks, row.statusTicks);
    totals.reactions = addSafeAggregate(totals.reactions, row.reactions);
    if (includeR2BCounters) {
      totals.regularActivations = add(totals.regularActivations!, row.regularActivations!, 'regularActivations');
      totals.extraActivations = add(totals.extraActivations!, row.extraActivations!, 'extraActivations');
      totals.rejectedExtraActivations = add(totals.rejectedExtraActivations!, row.rejectedExtraActivations!, 'rejectedExtraActivations');
      totals.acceptedReactions = add(totals.acceptedReactions!, row.acceptedReactions!, 'acceptedReactions');
      totals.suppressedReactions = add(totals.suppressedReactions!, row.suppressedReactions!, 'suppressedReactions');
      totals.statusStacksAdded = add(totals.statusStacksAdded!, row.statusStacksAdded!, 'statusStacksAdded');
      totals.statusStacksRemoved = add(totals.statusStacksRemoved!, row.statusStacksRemoved!, 'statusStacksRemoved');
      totals.conversionCount = add(totals.conversionCount!, row.conversionCount!, 'conversionCount');
      totals.conversionInputArmorMilli = add(totals.conversionInputArmorMilli!, row.conversionInputArmorMilli!, 'conversionInputArmorMilli');
      totals.conversionInputHealingMilli = add(totals.conversionInputHealingMilli!, row.conversionInputHealingMilli!, 'conversionInputHealingMilli');
      totals.conversionInputStatusStacks = add(totals.conversionInputStatusStacks!, row.conversionInputStatusStacks!, 'conversionInputStatusStacks');
      totals.conversionOutputMilli = add(totals.conversionOutputMilli!, row.conversionOutputMilli!, 'conversionOutputMilli');
    }
    target.set(key, totals);
  }
}

export function sumSafeAggregate(values: readonly number[]): number | undefined {
  try { return values.reduce((total, value) => addSafeAggregate(total, value), 0); }
  catch { return undefined; }
}

export function makeSeedSequence(startingSeed: number, count: number): readonly number[] {
  if (!Number.isSafeInteger(startingSeed) || startingSeed < 0 || startingSeed > 0xffff_ffff) {
    throw new RangeError('Starting seed must be an unsigned 32-bit integer.');
  }
  if (!Number.isSafeInteger(count) || count < 1 || count > 100) throw new RangeError('Seed sweep size must be from 1 through 100.');
  return Object.freeze(Array.from({ length: count }, (_, index) => (startingSeed + index) >>> 0));
}
