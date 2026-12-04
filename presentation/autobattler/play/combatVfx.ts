import type { BattleEvent } from '../../../autobattler/combat';

export type CombatVfxKind = 'slash' | 'ranged' | 'spell' | 'lightning' | 'poison' | 'block' | 'hit';

export interface CombatVfxCue {
  readonly event: BattleEvent;
  readonly kind: CombatVfxKind;
  readonly asset: string;
  readonly label: string;
  readonly projectile?: boolean;
}

function causalStatusForDamage(event: BattleEvent, eventsById: ReadonlyMap<string, BattleEvent>): string | undefined {
  const visited = new Set<string>();
  let parentId = event.parentEventId;
  while (parentId && !visited.has(parentId)) {
    visited.add(parentId);
    const parent = eventsById.get(parentId);
    if (!parent) return undefined;
    if (parent.type === 'statusTick') {
      const linkedRoot = event.rootEventId === parent.eventId || event.rootEventId === parent.rootEventId;
      return linkedRoot && parent.targetCombatantId === event.targetCombatantId ? String(parent.data.status ?? '') : undefined;
    }
    parentId = parent.parentEventId;
  }
  return undefined;
}

export function deriveCombatVfx(events: readonly BattleEvent[]): CombatVfxCue[] {
  const byId = new Map(events.map(event => [event.eventId, event]));
  const cues: CombatVfxCue[] = [];
  const renderedEventIds = new Set<string>();
  for (const event of events) {
    if (event.type !== 'damage' || !event.targetCombatantId || renderedEventIds.has(event.eventId)) continue;
    if (event.source && 'systemId' in event.source && event.source.systemId === 'minotaur-intervention') continue;
    renderedEventIds.add(event.eventId);
    const effective = Number(event.data.effectiveHpDamageMilli ?? 0);
    const absorbed = Number(event.data.armorAbsorbedMilli ?? 0);
    if (effective <= 0 && absorbed <= 0) continue;

    const status = causalStatusForDamage(event, byId);
    const attackStyle = typeof event.data.attackStyle === 'string' ? event.data.attackStyle : undefined;
    const projectile = attackStyle === 'ranged' && (effective > 0 || absorbed > 0);
    const critical = event.data.criticalHit === true;
    const source = event.source && 'definitionId' in event.source ? event.source : undefined;
    const fireStrike = attackStyle === 'spell' && source?.effectId === 'ember' &&
      (source.definitionId === 'ember_wand' || source.definitionId === 'hephaestus_ember');
    const stormStrike = (source?.definitionId === 'zeus_conduit' && source.effectId === 'conduit-spark') ||
      (attackStyle === 'melee' && source?.definitionId === 'thunderstone' && source.effectId === 'strike');
    let kind: CombatVfxKind;
    let asset: string;
    if (status === 'poison' && effective > 0) {
      kind = 'poison'; asset = 'serpent_venom.png';
    } else if (status === 'burn' && effective > 0) {
      kind = 'spell'; asset = 'expedition/ember-impact.png';
    } else if (absorbed > 0) {
      kind = 'block'; asset = 'bronze_impact.png';
    } else if (attackStyle === 'ranged') {
      kind = 'ranged'; asset = 'bronze_impact.png';
    } else if (fireStrike) {
      kind = 'spell'; asset = 'expedition/ember-impact.png';
    } else if (stormStrike) {
      kind = 'lightning'; asset = 'expedition/storm-arc.png';
    } else if (attackStyle === 'spell') {
      kind = 'spell'; asset = 'oracle_spark.png';
    } else if (attackStyle === 'melee') {
      kind = 'slash'; asset = 'expedition/bronze-slash.png';
    } else {
      kind = 'hit'; asset = 'bronze_impact.png';
    }

    const hpLabel = effective > 0 ? `−${(effective / 1000).toLocaleString('en-US',{maximumFractionDigits:3})} HP` : '';
    const blockedLabel = absorbed > 0 ? `${(absorbed / 1000).toLocaleString('en-US',{maximumFractionDigits:3})} blocked` : '';
    const detail = kind === 'block'
      ? `BLOCK${hpLabel ? ` · ${hpLabel}` : ''}${blockedLabel ? ` · ${blockedLabel}` : ''}`
      : `${kind === 'slash' ? 'SLASH' : kind === 'ranged' ? 'ARROW' : kind === 'poison' ? 'POISON' : kind === 'spell' ? (fireStrike ? 'FIRE' : status === 'burn' ? 'BURN' : 'SPELL') : kind === 'lightning' ? 'SHOCK' : 'HIT'}${hpLabel ? ` · ${hpLabel}` : ''}${blockedLabel ? ` · ${blockedLabel}` : ''}`;
    const label = `${critical ? 'CRIT · ' : ''}${detail}`;
    cues.push({ event, kind, asset, label, ...(projectile && { projectile }) });
  }
  return cues;
}

export function latestCombatVfxPerTarget(cues: readonly CombatVfxCue[]): CombatVfxCue[] {
  const latest = new Map<string, CombatVfxCue>();
  for (const cue of cues) {
    const targetId = cue.event.targetCombatantId;
    if (targetId) latest.set(targetId, cue);
  }
  return [...latest.values()];
}

export function deriveTerminalCombatVfx(
  events: readonly BattleEvent[],
  winnerId: string | undefined,
  loserId: string | undefined,
  loserHpMilli: number | undefined,
): CombatVfxCue | undefined {
  if (!winnerId || !loserId || loserHpMilli !== 0) return undefined;
  const battleEnd = [...events].reverse().find(event => event.type === 'battleEnd' && event.data.outcome === 'victory' && event.data.winnerId === winnerId);
  if (!battleEnd) return undefined;
  const lethalIds = new Set(events.filter(event => event.type === 'damage' && event.timeMs === battleEnd.timeMs &&
    event.targetCombatantId === loserId && Number(event.data.effectiveHpDamageMilli ?? 0) > 0 && Number(event.data.hpAfterBatchMilli ?? 1) === 0)
    .map(event => event.eventId));
  if (lethalIds.size === 0) return undefined;
  const cues = deriveCombatVfx(events).filter(cue => lethalIds.has(cue.event.eventId));
  const overkill = cues.filter(cue => Number(cue.event.data.overkillMilli ?? 0) > 0);
  const candidates = overkill.length > 0 ? overkill : cues;
  return candidates[candidates.length - 1];
}
