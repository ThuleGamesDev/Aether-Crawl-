import { createBattleSpec } from '../../../../autobattler/build';
import { simulateBattle } from '../../../../autobattler/combat';
import type { BattleResult } from '../../../../autobattler/combat';
import { ContentRegistry } from '../../../../autobattler/content';
import { addItemStatsToSeedSweepTotals, LEGACY_SEED_SWEEP_SCHEMA_VERSION, R2B_SEED_SWEEP_SCHEMA_VERSION, type R2BSeedSweepItemTotals, type SeedSweepAggregateRow, type SeedSweepBattleSummary, type SeedSweepItemTotalsBase, type SeedSweepReport, type SeedSweepWorkerMessage, type SeedSweepWorkerReply } from './seedSweep';
import { validateStudioWorkload } from './workload';

const cancelledRuns = new Set<number>();

function send(message: SeedSweepWorkerReply): void {
  self.postMessage(message);
}

function completedDurationMedian(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function classify(result: BattleResult, heroId: string): 'victory' | 'defeat' | 'draw' | 'timeout' | 'error' {
  if (result.outcome.type === 'simulationError') return 'error';
  if (result.outcome.type === 'draw') return 'draw';
  if (result.outcome.type === 'timeout') return 'timeout';
  return result.outcome.winnerId === heroId ? 'victory' : 'defeat';
}

async function runSweep(message: Extract<SeedSweepWorkerMessage, { type: 'run' }>): Promise<void> {
  const { runId, startingSeed, count, heroId } = message;
  if (!Number.isSafeInteger(startingSeed) || startingSeed < 0 || startingSeed > 0xffff_ffff ||
      !Number.isSafeInteger(count) || count < 1 || count > 100) {
    send({ type: 'error', runId, diagnostic: 'Seed sweep requires a uint32 start seed and a count from 1 through 100.' });
    return;
  }
  const contentResult = ContentRegistry.create(message.content);
  if (!contentResult.ok) {
    send({ type: 'error', runId, diagnostic: `${contentResult.code}: ${contentResult.diagnostic}` });
    return;
  }
  const content = contentResult.value;
  const workload = validateStudioWorkload(content.ruleset, count);
  if (!workload.ok) {
    send({ type: 'error', runId, diagnostic: workload.diagnostic });
    return;
  }
  const first = message.combatants[0] as Parameters<typeof createBattleSpec>[1];
  const second = message.combatants[1] as Parameters<typeof createBattleSpec>[2];
  const seeds = Array.from({ length: count }, (_, index) => (startingSeed + index) >>> 0);
  const outcomes = { victory: 0, defeat: 0, draw: 0, timeout: 0, error: 0 };
  const durations: number[] = [];
  const isR2B = content.ruleset.version === 'ab-r2b-dynamic-rules-v1';
  const itemTotals = new Map<string, SeedSweepAggregateRow>();
  const errorSamples: { seed: number; code: string; diagnostic: string }[] = [];
  let firstBattleSummary: SeedSweepBattleSummary | undefined;

  for (let index = 0; index < seeds.length; index++) {
    const seed = seeds[index];
    if (cancelledRuns.has(runId)) {
      cancelledRuns.delete(runId);
      send({ type: 'cancelled', runId, progress: { completed: index, total: count, currentSeed: seed } });
      return;
    }
    const specResult = createBattleSpec(seed, first, second, content);
    if (!specResult.ok) {
      outcomes.error++;
      if (errorSamples.length < 20) errorSamples.push({ seed, code: specResult.code, diagnostic: specResult.diagnostic });
      if (index === 0) firstBattleSummary = {
        seed, simulatorStatus: 'invalidSpec', durationMs: null,
        error: { code: specResult.code, diagnostic: specResult.diagnostic }, itemStats: [],
      };
    } else {
      const simulation = simulateBattle(specResult.value, content);
      if (!simulation.ok) {
        outcomes.error++;
        if (errorSamples.length < 20) errorSamples.push({ seed, code: simulation.code, diagnostic: simulation.diagnostic });
        if (index === 0) firstBattleSummary = {
          seed, simulatorStatus: 'simulationFailure', durationMs: null,
          error: { code: simulation.code, diagnostic: simulation.diagnostic }, itemStats: [],
        };
      } else {
        const result = simulation.value;
        const bucket = classify(result, heroId);
        outcomes[bucket]++;
        if (bucket !== 'error') durations.push(result.durationMs);
        if (result.outcome.type === 'simulationError' && errorSamples.length < 20) {
          errorSamples.push({ seed, code: result.outcome.code, diagnostic: result.outcome.diagnostic });
        }
        addItemStatsToSeedSweepTotals(itemTotals, result.itemStats, isR2B);
        if (index === 0) firstBattleSummary = {
          seed,
          simulatorStatus: 'simulated',
          outcomeType: result.outcome.type,
          ...(result.outcome.type === 'victory' && { winnerId: result.outcome.winnerId }),
          durationMs: result.durationMs,
          ...(result.outcome.type === 'simulationError' && { error: { code: result.outcome.code, diagnostic: result.outcome.diagnostic } }),
          itemStats: result.itemStats,
        };
      }
    }
    send({ type: 'progress', runId, progress: { completed: index + 1, total: count, currentSeed: seed } });
    // Let cancellation and progress events be processed between bounded simulator runs.
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }

  if (cancelledRuns.has(runId)) {
    cancelledRuns.delete(runId);
    send({ type: 'cancelled', runId, progress: { completed: count, total: count, currentSeed: seeds[count - 1] } });
    return;
  }
  if (!firstBattleSummary) {
    send({ type: 'error', runId, diagnostic: 'Seed sweep completed without a first-seed comparison summary.' });
    return;
  }

  const stableCompare = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
  const rows = [...itemTotals.values()].sort((a, b) =>
    stableCompare(a.combatantId, b.combatantId) || stableCompare(a.itemInstanceId, b.itemInstanceId));
  const commonReport = {
    contentVersion: content.contentVersion,
    rulesetVersion: content.ruleset.version,
    setupFingerprint: message.setupFingerprint,
    startingSeed,
    seedCount: count,
    seedWrap: 'uint32 addition modulo 2^32' as const,
    seeds,
    attempted: count,
    outcomes,
    validCompletedBattles: outcomes.victory + outcomes.defeat + outcomes.draw + outcomes.timeout,
    medianCompletedDurationMs: completedDurationMedian(durations),
    firstBattleSummary,
    technicalErrorSamples: errorSamples,
  };
  let report: SeedSweepReport;
  if (isR2B) {
    const r2bRows: R2BSeedSweepItemTotals[] = rows.map(row => {
      const dynamic = [
        row.regularActivations, row.extraActivations, row.rejectedExtraActivations,
        row.acceptedReactions, row.suppressedReactions, row.statusStacksAdded, row.statusStacksRemoved,
        row.conversionCount, row.conversionInputArmorMilli, row.conversionInputHealingMilli,
        row.conversionInputStatusStacks, row.conversionOutputMilli,
      ];
      if (dynamic.some(value => value === undefined || !Number.isSafeInteger(value))) {
        throw new RangeError(`R2B worker result for ${row.combatantId}/${row.itemInstanceId} is missing safe dynamic counters.`);
      }
      return {
        ...row,
        regularActivations: row.regularActivations!, extraActivations: row.extraActivations!,
        rejectedExtraActivations: row.rejectedExtraActivations!, acceptedReactions: row.acceptedReactions!,
        suppressedReactions: row.suppressedReactions!, statusStacksAdded: row.statusStacksAdded!,
        statusStacksRemoved: row.statusStacksRemoved!, conversionCount: row.conversionCount!,
        conversionInputArmorMilli: row.conversionInputArmorMilli!, conversionInputHealingMilli: row.conversionInputHealingMilli!,
        conversionInputStatusStacks: row.conversionInputStatusStacks!, conversionOutputMilli: row.conversionOutputMilli!,
      };
    });
    report = { ...commonReport, schemaVersion: R2B_SEED_SWEEP_SCHEMA_VERSION, itemTotals: r2bRows };
  } else {
    const legacyRows: SeedSweepItemTotalsBase[] = rows.map(row => ({
      combatantId: row.combatantId, itemInstanceId: row.itemInstanceId, definitionId: row.definitionId,
      acceptedActivations: row.acceptedActivations, rejectedActivations: row.rejectedActivations,
      rawDamageMilli: row.rawDamageMilli, effectiveHpDamageMilli: row.effectiveHpDamageMilli,
      armorAbsorbedMilli: row.armorAbsorbedMilli, effectiveHealingMilli: row.effectiveHealingMilli,
      armorGeneratedMilli: row.armorGeneratedMilli, overkillMilli: row.overkillMilli, overhealMilli: row.overhealMilli,
      statusTicks: row.statusTicks, reactions: row.reactions,
    }));
    report = { ...commonReport, schemaVersion: LEGACY_SEED_SWEEP_SCHEMA_VERSION, itemTotals: legacyRows };
  }
  cancelledRuns.delete(runId);
  send({ type: 'complete', runId, report });
}

self.addEventListener('message', (event: MessageEvent<SeedSweepWorkerMessage>) => {
  const message = event.data;
  if (message.type === 'cancel') {
    cancelledRuns.add(message.runId);
    return;
  }
  void runSweep(message).catch(error => send({
    type: 'error', runId: message.runId,
    diagnostic: error instanceof Error ? error.message : 'Unexpected seed sweep worker failure.',
  }));
});
