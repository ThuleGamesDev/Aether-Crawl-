import type { BattleRuleset } from '../../../../autobattler/content';

export const STUDIO_RULESET_BUDGET_CEILINGS = Object.freeze({
  maxEventsPerBattle: 1_000_000,
  maxReactionsPerRoot: 1_024,
  maxSchedulerWork: 500_000,
});

export const STUDIO_MAX_SWEEP_SCHEDULER_WORK = 50_000_000;
export const STUDIO_MAX_SWEEP_SIZE = 100;

export type StudioWorkloadCheck =
  | Readonly<{ ok: true; estimatedSchedulerWork: number }>
  | Readonly<{ ok: false; diagnostic: string }>;

/** Enforce the R1B engine budgets and a fixed aggregate CPU budget for browser sweeps. */
export function validateStudioWorkload(ruleset: BattleRuleset, seedCount: number): StudioWorkloadCheck {
  if (!Number.isSafeInteger(seedCount) || seedCount < 1 || seedCount > STUDIO_MAX_SWEEP_SIZE) {
    return { ok: false, diagnostic: `Studio runs accept 1–${STUDIO_MAX_SWEEP_SIZE} seed(s) per request.` };
  }
  for (const [key, maximum] of Object.entries(STUDIO_RULESET_BUDGET_CEILINGS) as [keyof typeof STUDIO_RULESET_BUDGET_CEILINGS, number][]) {
    if (ruleset[key] > maximum) {
      return { ok: false, diagnostic: `The imported ruleset sets ${key} above the R1C1 browser limit (${maximum.toLocaleString('en-US')}). Lower that technical engine budget before running this setup.` };
    }
  }
  const estimated = BigInt(ruleset.maxSchedulerWork) * BigInt(seedCount);
  if (estimated > BigInt(STUDIO_MAX_SWEEP_SCHEDULER_WORK)) {
    return { ok: false, diagnostic: `This sweep exceeds the ${STUDIO_MAX_SWEEP_SCHEDULER_WORK.toLocaleString('en-US')} scheduler-work browser budget. Reduce the seed count or the ruleset scheduler budget.` };
  }
  return { ok: true, estimatedSchedulerWork: Number(estimated) };
}
