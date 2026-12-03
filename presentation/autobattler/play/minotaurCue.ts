import type { BattleEvent } from '../../../autobattler/combat';

export interface MinotaurHudCue {
  readonly phase: 'warning' | 'appears' | 'active';
  readonly eventId: string;
  readonly eventTimeMs: number;
  readonly pulse?: number;
  readonly damageMilli?: number;
  readonly appearsAtMs?: number;
}

/** Projects only recorded intervention events that have reached the replay clock. */
export function deriveMinotaurHudCue(events: readonly BattleEvent[]): MinotaurHudCue | undefined {
  if (events.some(event => event.type === 'battleEnd')) return undefined;
  const pulse = [...events].reverse().find(event => event.type === 'minotaurPulse');
  if (pulse) return {
    phase: 'active', eventId: pulse.eventId, eventTimeMs: pulse.timeMs,
    pulse: Number(pulse.data.pulse), damageMilli: Number(pulse.data.damageMilli),
  };
  const appearance = [...events].reverse().find(event => event.type === 'minotaurAppears');
  if (appearance) return { phase: 'appears', eventId: appearance.eventId, eventTimeMs: appearance.timeMs };
  const warning = events.find(event => event.type === 'minotaurWarning');
  if (warning) return {
    phase: 'warning', eventId: warning.eventId, eventTimeMs: warning.timeMs,
    appearsAtMs: Number(warning.data.appearsAtMs),
  };
  return undefined;
}
