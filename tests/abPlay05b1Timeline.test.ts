import { describe, expect, it } from 'vitest';
import type { BattleEvent } from '../autobattler/combat';
import { deriveItemCombatCues } from '../presentation/autobattler/play/itemCombatCues';

function event(
  eventId: string,
  timeMs: number,
  type: BattleEvent['type'],
  combatantId: string,
  itemInstanceId: string,
  data: BattleEvent['data'] = {},
): BattleEvent {
  return { eventId, timeMs, phase: type === 'activation' ? 'activation' : 'scheduler', type,
    source: { combatantId, itemInstanceId, definitionId: itemInstanceId }, rootEventId: 'root', tags: [], data };
}

describe('AB-PLAY05B1 item timeline cues', () => {
  it('derives an initial timer from its recorded due time and reports a real activation pulse', () => {
    const events = [
      event('initial', 0, 'itemTimerScheduled', 'hero', 'short', { dueAtMs: 1000, reason: 'initial' }),
      event('fire', 1000, 'activation', 'hero', 'short'),
      event('next', 1000, 'itemTimerScheduled', 'hero', 'short', { dueAtMs: 1750, cooldownMs: 750, reason: 'activation' }),
    ];
    const mid = deriveItemCombatCues(events, 'hero', 1375).get('short');
    expect(mid).toMatchObject({ state: 'cooldown', progress: 0.5, remainingMs: 375, pulse: true, activationCount: 1 });
    expect(deriveItemCombatCues(events, 'hero', 1451).get('short')?.pulse).toBe(false);
  });

  it('keeps different item intervals independent and bounds replay to the rendered time', () => {
    const events = [
      event('a0', 0, 'itemTimerScheduled', 'hero', 'fast', { dueAtMs: 1000, reason: 'initial' }),
      event('b0', 0, 'itemTimerScheduled', 'hero', 'slow', { dueAtMs: 2000, reason: 'initial' }),
      event('a1', 1000, 'activation', 'hero', 'fast'),
      event('a2', 1000, 'itemTimerScheduled', 'hero', 'fast', { dueAtMs: 1500, cooldownMs: 500, reason: 'activation' }),
      event('future', 1900, 'activation', 'hero', 'slow'),
    ];
    const cues = deriveItemCombatCues(events, 'hero', 1250);
    expect(cues.get('fast')).toMatchObject({ progress: 0.5, remainingMs: 250, activationCount: 1, pulse: true });
    expect(cues.get('slow')).toMatchObject({ progress: 0.625, remainingMs: 750, activationCount: 0, pulse: false });
  });

  it('marks a stamina retry distinctly and applies same-time event ordering', () => {
    const events = [
      event('start', 0, 'itemTimerScheduled', 'hero', 'fang', { dueAtMs: 1000, reason: 'initial' }),
      event('retry', 1000, 'itemTimerScheduled', 'hero', 'fang', { dueAtMs: 1400, reason: 'stamina-retry' }),
      event('accepted', 1400, 'activation', 'hero', 'fang'),
      event('cooldown', 1400, 'itemTimerScheduled', 'hero', 'fang', { dueAtMs: 2400, cooldownMs: 1000, reason: 'activation' }),
    ];
    expect(deriveItemCombatCues(events, 'hero', 1200).get('fang')).toMatchObject({ state: 'resource-wait', progress: 0.5, remainingMs: 200 });
    expect(deriveItemCombatCues(events, 'hero', 1400).get('fang')).toMatchObject({ state: 'cooldown', progress: 0, pulse: true, activationCount: 1 });
  });

  it('isolates actors and returns no timer or pulse for another actor or a new attempt', () => {
    const events = [
      event('heroTimer', 0, 'itemTimerScheduled', 'hero', 'same-id', { dueAtMs: 1000, reason: 'initial' }),
      event('enemyTimer', 0, 'itemTimerScheduled', 'enemy', 'same-id', { dueAtMs: 2500, reason: 'initial' }),
      event('heroFire', 500, 'activation', 'hero', 'same-id'),
    ];
    expect(deriveItemCombatCues(events, 'hero', 600).get('same-id')).toMatchObject({ progress: 0.6, activationCount: 1, pulse: true });
    expect(deriveItemCombatCues(events, 'enemy', 600).get('same-id')).toMatchObject({ progress: 0.24, activationCount: 0, pulse: false });
    expect(deriveItemCombatCues([], 'hero', 600).size).toBe(0);
    expect(deriveItemCombatCues(events, 'hero', 100).get('same-id')).toMatchObject({ progress: 0.1, activationCount: 0, pulse: false });
  });

  it('pulses a real untimed reactive activation without inventing a cooldown', () => {
    const activation = event('reactive', 250, 'activation', 'hero', 'reactive-ward');
    expect(deriveItemCombatCues([activation], 'hero', 350).get('reactive-ward')).toMatchObject({ state: 'activation', pulse: true, remainingMs: 0 });
    expect(deriveItemCombatCues([activation], 'hero', 800).size).toBe(0);
    expect(deriveItemCombatCues([], 'hero', 800).size).toBe(0);
  });
});
