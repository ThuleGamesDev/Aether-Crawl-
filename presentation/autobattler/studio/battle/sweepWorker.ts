import { createBattleSpec } from '../../../../autobattler/build';
import { simulateBattle } from '../../../../autobattler/combat';
import type { ItemBattleStats, BattleResult } from '../../../../autobattler/combat';
import { ContentRegistry } from '../../../../autobattler/content';
import { addSafeAggregate, type SeedSweepBattleSummary, type SeedSweepItemTotals, type SeedSweepReport, type SeedSweepWorkerMessage, type SeedSweepWorkerReply } from './seedSweep';
import { validateStudioWorkload } from './workload';

const cancelledRuns = new Set<number>();

function send(message: SeedSweepWorkerReply): void {
  self.postMessage(message);
}

function recordItemTotals(target: Map<string, {
  combatantId: string; itemInstanceId: string; definitionId: string; acceptedActivations: number; rejectedActivations: number;
  rawDamageMilli: number; effectiveHpDamageMilli: number; armorAbsorbedMilli: number; effectiveHealingMilli: number;
  armorGeneratedMilli: number; overkillMilli: number; overhealMilli: number; statusTicks: number; reactions: number;
}>, rows: readonly ItemBattleStats[]): void {
  for (const row of rows) {
    const key = JSON.stringify([row.combatantId, row.itemInstanceId]);
    const totals = target.get(key) ?? {
      combatantId: row.combatantId, itemInstanceId: row.itemInstanceId, definitionId: row.definitionId,
      acceptedActivations: 0, rejectedActivations: 0, rawDamageMilli: 0, effectiveHpDamageMilli: 0,
      armorAbsorbedMilli: 0, effectiveHealingMilli: 0, armorGeneratedMilli: 0,
      overkillMilli: 0, overhealMilli: 0, statusTicks: 0, reactions: 0,
    };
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
    target.set(key, totals);
  }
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
  const itemTotals = new Map<string, {
    combatantId: string; itemInstanceId: string; definitionId: string; acceptedActivations: number; rejectedActivations: number;
    rawDamageMilli: number; effectiveHpDamageMilli: number; armorAbsorbedMilli: number; effectiveHealingMilli: number;
    armorGeneratedMilli: number; overkillMilli: number; overhealMilli: number; statusTicks: number; reactions: number;
  }>();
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
        recordItemTotals(itemTotals, result.itemStats);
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
    stableCompare(a.combatantId, b.combatantId) || stableCompare(a.itemInstanceId, b.itemInstanceId)) as SeedSweepItemTotals[];
  const report: SeedSweepReport = {
    schemaVersion: 'ab-r1c1-seed-sweep-v1',
    contentVersion: content.contentVersion,
    rulesetVersion: content.ruleset.version,
    setupFingerprint: message.setupFingerprint,
    startingSeed,
    seedCount: count,
    seedWrap: 'uint32 addition modulo 2^32',
    seeds,
    attempted: count,
    outcomes,
    validCompletedBattles: outcomes.victory + outcomes.defeat + outcomes.draw + outcomes.timeout,
    medianCompletedDurationMs: completedDurationMedian(durations),
    firstBattleSummary,
    itemTotals: rows,
    technicalErrorSamples: errorSamples,
  };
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
