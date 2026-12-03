import { describe, expect, it } from 'vitest';
import {
  FIXTURE_CONTENT,
  createBattleSpec,
  createDefaultBaseCombatantStats,
  resolveCombatantSnapshot,
  simulateBattle,
  type BattleEvent,
  type CombatantSnapshot,
} from '../autobattler';
import { applyCommand, createInventoryState } from '../autobattler/inventory';
import {
  advanceBattleReplayTime,
  battleOutcomeLabel,
  buildBattleReplayTimeline,
  deriveBattleReplayFrame,
  replayTimerKey,
} from '../presentation/autobattler/studio/battle/replay';
import { addSafeAggregate, makeSeedSequence, sumSafeAggregate } from '../presentation/autobattler/studio/battle/seedSweep';
import { validateStudioWorkload } from '../presentation/autobattler/studio/battle/workload';

if (!FIXTURE_CONTENT.ok) throw new Error(FIXTURE_CONTENT.diagnostic);
const content = FIXTURE_CONTENT.value;

function makeSnapshot(combatantId: string, instanceId = 'same-instance'): CombatantSnapshot {
  const placed = applyCommand(createInventoryState(), {
    type: 'Place',
    instance: { instanceId, definitionId: 'bronze_kopis', tier: 1 },
    anchor: { x: 0, y: 0 },
    rotation: 0,
  }, content.inventoryRegistry, content.inventoryRules);
  if (!placed.ok) throw new Error(placed.diagnostic);
  const result = resolveCombatantSnapshot({
    combatantId,
    baseStats: createDefaultBaseCombatantStats(content.ruleset),
    inventory: placed.state,
  }, content);
  if (!result.ok) throw new Error(result.diagnostic);
  return result.value;
}

describe('AB-R1C1 replay adapters', () => {
  it('derives both sides from the actual simulator batches and distinguishes equal item IDs by combatant', () => {
    const hero = makeSnapshot('studio-hero');
    const opponent = makeSnapshot('studio-opponent');
    const spec = createBattleSpec(7, hero, opponent, content);
    expect(spec.ok).toBe(true);
    if (!spec.ok) return;
    const result = simulateBattle(spec.value, content);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const serializedBefore = JSON.stringify(result.value);
    const timeline = buildBattleReplayTimeline(result.value, [hero, opponent]);
    const simultaneous = result.value.events.filter(event => event.timeMs === 0);
    expect(timeline.batches.find(batch => batch.timeMs === 0)?.events).toEqual(simultaneous);

    const timerFrames = timeline.batches.flatMap(batch => Object.keys(deriveBattleReplayFrame(timeline, batch.timeMs, result.value.durationMs).itemTimers));
    expect(timerFrames).toContain(replayTimerKey('studio-hero', 'same-instance'));
    expect(timerFrames).toContain(replayTimerKey('studio-opponent', 'same-instance'));
    for (const speed of [1, 2, 4] as const) {
      const replayTime = advanceBattleReplayTime(0, result.value.durationMs, speed, result.value.durationMs);
      const frame = deriveBattleReplayFrame(timeline, replayTime, result.value.durationMs);
      expect(frame.combatants['studio-hero'].hpMilli).toBe(result.value.finalStates.find(state => state.combatantId === 'studio-hero')?.hpMilli);
      expect(frame.combatants['studio-opponent'].hpMilli).toBe(result.value.finalStates.find(state => state.combatantId === 'studio-opponent')?.hpMilli);
    }
    expect(JSON.stringify(result.value)).toBe(serializedBefore);
  });

  it('keeps combatant and item IDs distinct when they contain delimiter characters', () => {
    const first = makeSnapshot('a', 'b:c');
    const second = makeSnapshot('a:b', 'c');
    const spec = createBattleSpec(91, first, second, content);
    expect(spec.ok).toBe(true);
    if (!spec.ok) return;
    const result = simulateBattle(spec.value, content);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const timeline = buildBattleReplayTimeline(result.value, [first, second]);
    const frame = deriveBattleReplayFrame(timeline, result.value.durationMs, result.value.durationMs);
    expect(frame.itemTimers[replayTimerKey('a', 'b:c')]).toBeDefined();
    expect(frame.itemTimers[replayTimerKey('a:b', 'c')]).toBeDefined();
    expect(replayTimerKey('a', 'b:c')).not.toBe(replayTimerKey('a:b', 'c'));
  });

  it('uses the scheduled interval for initial and stamina-retry timer bars', () => {
    const hero = makeSnapshot('studio-hero', 'timer-item');
    const opponent = makeSnapshot('studio-opponent', 'opponent-item');
    const spec = createBattleSpec(8, hero, opponent, content);
    expect(spec.ok).toBe(true);
    if (!spec.ok) return;
    const simulated = simulateBattle(spec.value, content);
    expect(simulated.ok).toBe(true);
    if (!simulated.ok) return;

    const scheduled = (eventId: string, timeMs: number, dueAtMs: number, reason: string): BattleEvent => ({
      eventId, timeMs, phase: 'scheduler', type: 'itemTimerScheduled',
      source: { combatantId: 'studio-hero', itemInstanceId: 'timer-item', definitionId: 'bronze_kopis' },
      rootEventId: 'timer-root', tags: [], data: { dueAtMs, reason },
    });
    const timeline = buildBattleReplayTimeline({
      ...simulated.value,
      durationMs: 2_500,
      events: [scheduled('timer-initial', 0, 1_000, 'initial'), scheduled('timer-retry', 1_500, 2_000, 'stamina-retry')],
    }, [hero, opponent]);
    const initial = deriveBattleReplayFrame(timeline, 0, 2_500).itemTimers[replayTimerKey('studio-hero', 'timer-item')];
    const retry = deriveBattleReplayFrame(timeline, 1_500, 2_500).itemTimers[replayTimerKey('studio-hero', 'timer-item')];

    expect(initial).toMatchObject({ dueAtMs: 1_000, durationMs: 1_000 });
    expect(retry).toMatchObject({ dueAtMs: 2_000, durationMs: 500 });
  });

  it('uses the selected hero identity for outcome labels and wraps seeds modulo uint32', () => {
    const hero = makeSnapshot('hero');
    const opponent = makeSnapshot('opponent');
    const spec = createBattleSpec(10, hero, opponent, content);
    expect(spec.ok).toBe(true);
    if (!spec.ok) return;
    const result = simulateBattle(spec.value, content);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    if (result.value.outcome.type === 'victory') {
      const winnerId = result.value.outcome.winnerId;
      expect(battleOutcomeLabel(result.value, winnerId)).toBe('Victory');
      expect(battleOutcomeLabel(result.value, winnerId === 'hero' ? 'opponent' : 'hero')).toBe('Defeat');
    }
    expect(makeSeedSequence(0xffff_fffe, 4)).toEqual([0xffff_fffe, 0xffff_ffff, 0, 1]);
    expect(makeSeedSequence(1, 3)).toEqual([1, 2, 3]);
    expect(() => makeSeedSequence(-1, 10)).toThrow(RangeError);
    expect(() => makeSeedSequence(1, 101)).toThrow(RangeError);
    expect(addSafeAggregate(1_000, 2_500)).toBe(3_500);
    expect(sumSafeAggregate([Number.MAX_SAFE_INTEGER, 1])).toBeUndefined();
    expect(() => addSafeAggregate(Number.MAX_SAFE_INTEGER, 1)).toThrow(RangeError);
    expect(validateStudioWorkload(content.ruleset, 100).ok).toBe(true);
    expect(validateStudioWorkload({ ...content.ruleset, maxSchedulerWork: 500_001 }, 1).ok).toBe(false);
    expect(validateStudioWorkload(content.ruleset, 101).ok).toBe(false);
  });
});
