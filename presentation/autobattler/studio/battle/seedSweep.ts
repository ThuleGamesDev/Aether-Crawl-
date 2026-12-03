import type { ItemBattleStats } from '../../../../autobattler/combat';

export interface SeedSweepItemTotals {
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

export interface SeedSweepReport {
  readonly schemaVersion: 'ab-r1c1-seed-sweep-v1';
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
  readonly itemTotals: readonly SeedSweepItemTotals[];
  readonly technicalErrorSamples: readonly Readonly<{ seed: number; code: string; diagnostic: string }>[];
}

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
