import type { BattleEvent } from '../../../autobattler/combat';

export type CombatVfxKind = 'slash' | 'spell' | 'poison' | 'block';

export interface CombatVfxCue {
  readonly event: BattleEvent;
  readonly kind: CombatVfxKind;
  readonly asset: string;
  readonly label: string;
}

export interface ProjectileAttackProfile {
  readonly kind: 'PROJECTILE';
  readonly projectileSpeed: number;
}

/** A projectile needs explicit source-definition metadata; damage type or range alone is not enough. */
export function supportsProjectileVisual(profile: { readonly kind: string; readonly projectileSpeed?: number } | undefined): profile is ProjectileAttackProfile {
  return profile?.kind === 'PROJECTILE' && typeof profile.projectileSpeed === 'number' && profile.projectileSpeed > 0;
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
    renderedEventIds.add(event.eventId);
    const effective = Number(event.data.effectiveHpDamageMilli ?? 0);
    const absorbed = Number(event.data.armorAbsorbedMilli ?? 0);
    if (effective <= 0 && absorbed <= 0) continue;

    const status = causalStatusForDamage(event, byId);
    let kind: CombatVfxKind | undefined;
    let asset: string | undefined;
    if (status === 'poison' && effective > 0) {
      kind = 'poison'; asset = 'serpent_venom.png';
    } else if (status === 'burn' && effective > 0) {
      kind = 'spell'; asset = 'promethean_flame.png';
    } else if (absorbed > 0) {
      kind = 'block'; asset = 'bronze_impact.png';
    } else if (event.data.damageType === 'magic') {
      kind = 'spell'; asset = 'oracle_spark.png';
    } else if (event.data.damageType === 'physical') {
      kind = 'slash'; asset = 'bronze_impact.png';
    }
    if (!kind || !asset) continue;

    const hpLabel = effective > 0 ? `−${(effective / 1000).toLocaleString('en-US',{maximumFractionDigits:3})} HP` : '';
    const blockedLabel = absorbed > 0 ? `${(absorbed / 1000).toLocaleString('en-US',{maximumFractionDigits:3})} blocked` : '';
    const label = kind === 'block'
      ? `BLOCK${hpLabel ? ` · ${hpLabel}` : ''}${blockedLabel ? ` · ${blockedLabel}` : ''}`
      : `${kind === 'slash' ? 'SLASH' : kind === 'poison' ? 'POISON' : 'SPELL'}${hpLabel ? ` · ${hpLabel}` : ''}${blockedLabel ? ` · ${blockedLabel}` : ''}`;
    cues.push({ event, kind, asset, label });
  }
  return cues;
}
