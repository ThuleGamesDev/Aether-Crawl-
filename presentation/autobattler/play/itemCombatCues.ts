import type { BattleEvent } from '../../../autobattler/combat';

export interface ItemCombatCue {
  readonly state: 'cooldown' | 'resource-wait' | 'activation';
  readonly waitingFor?: 'stamina' | 'mana';
  readonly progress: number;
  readonly remainingMs: number;
  readonly pulse: boolean;
  readonly activationCount: number;
}

/** Project recorded scheduler and activation facts onto the displayed simulation time. */
export function deriveItemCombatCues(
  events: readonly BattleEvent[],
  combatantId: string,
  renderedTimeMs: number,
  pulseDurationMs = 450,
): ReadonlyMap<string, ItemCombatCue> {
  const itemEvents = events
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => event.timeMs <= renderedTimeMs && event.source &&
      'combatantId' in event.source && event.source.combatantId === combatantId &&
      typeof event.source.itemInstanceId === 'string' &&
      (event.type === 'itemTimerScheduled' || event.type === 'activation'))
    .sort((left, right) => left.event.timeMs - right.event.timeMs || left.index - right.index);

  const timers = new Map<string, { state: ItemCombatCue['state']; waitingFor?: 'stamina'|'mana'; startAt: number; dueAt: number; durationMs: number }>();
  const activations = new Map<string, { timeMs: number; count: number }>();
  for (const { event } of itemEvents) {
    const itemId = event.source && 'itemInstanceId' in event.source ? event.source.itemInstanceId : undefined;
    if (!itemId) continue;
    if (event.type === 'activation') {
      const prior = activations.get(itemId);
      activations.set(itemId, { timeMs: event.timeMs, count: (prior?.count ?? 0) + 1 });
    } else if (event.type === 'itemTimerScheduled') {
      const dueAt = Number(event.data.dueAtMs);
      if (!Number.isFinite(dueAt)) continue;
      const reason = event.data.reason;
      const cooldownMs = Number(event.data.cooldownMs);
      const durationMs = Number.isFinite(cooldownMs) && cooldownMs > 0 ? cooldownMs : Math.max(1, dueAt - event.timeMs);
      timers.set(itemId, {
        state: typeof reason === 'string' && reason.endsWith('-retry') ? 'resource-wait' : 'cooldown',
        ...(typeof reason === 'string' && reason.endsWith('-retry') && { waitingFor: reason.startsWith('mana-') ? 'mana' : 'stamina' }),
        startAt: event.timeMs,
        dueAt: Math.max(event.timeMs + 1, dueAt),
        durationMs,
      });
    }
  }

  const cues = new Map<string, ItemCombatCue>();
  const itemIds = new Set([...timers.keys(), ...activations.keys()]);
  for (const itemId of itemIds) {
    const timer = timers.get(itemId);
    const activation = activations.get(itemId);
    const inPulseWindow = Boolean(activation && renderedTimeMs - activation.timeMs >= 0 && renderedTimeMs - activation.timeMs <= pulseDurationMs);
    if (!timer && !inPulseWindow) continue;
    const remainingMs = timer ? Math.max(0, timer.dueAt - renderedTimeMs) : 0;
    cues.set(itemId, {
      state: timer?.state ?? 'activation',
      ...(timer?.waitingFor && { waitingFor: timer.waitingFor }),
      progress: timer ? Math.max(0, Math.min(1, (renderedTimeMs - timer.startAt) / timer.durationMs)) : 0,
      remainingMs,
      pulse: inPulseWindow,
      activationCount: activation?.count ?? 0,
    });
  }
  return cues;
}
