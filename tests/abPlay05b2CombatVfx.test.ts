import { describe, expect, it } from 'vitest';
import type { BattleEvent } from '../autobattler/combat';
import { WEAPON_ACTION_ABILITIES } from '../data/weaponActionAbilities';
import { deriveCombatVfx, supportsProjectileVisual } from '../presentation/autobattler/play/combatVfx';

function event(
  eventId: string,
  type: BattleEvent['type'],
  timeMs: number,
  options: Partial<Pick<BattleEvent, 'source' | 'targetCombatantId' | 'rootEventId' | 'parentEventId' | 'data'>> = {},
): BattleEvent {
  return { eventId, timeMs, phase: type === 'activation' ? 'activation' : 'primary', type,
    rootEventId: options.rootEventId ?? eventId, tags: [], ...options, data: options.data ?? {} };
}

describe('AB-PLAY05B2 world combat effects', () => {
  it('uses causal parent/root links for poison, never a same-time status coincidence', () => {
    const tick = event('poison-tick','statusTick',1000,{targetCombatantId:'enemy',data:{status:'poison'}});
    const linked = event('linked-damage','damage',1000,{targetCombatantId:'enemy',source:{combatantId:'hero',itemInstanceId:'fang',definitionId:'venom_fang'},rootEventId:tick.eventId,parentEventId:tick.eventId,data:{damageType:'physical',effectiveHpDamageMilli:4000,armorAbsorbedMilli:0}});
    const coincidentButUnrelated = event('other-damage','damage',1000,{targetCombatantId:'enemy',source:{combatantId:'hero',itemInstanceId:'kopis',definitionId:'bronze_kopis'},rootEventId:'other-root',parentEventId:'activation',data:{damageType:'physical',effectiveHpDamageMilli:6000,armorAbsorbedMilli:0}});
    const cues = deriveCombatVfx([tick,linked,coincidentButUnrelated]);
    expect(cues.map(cue => [cue.event.eventId,cue.kind])).toEqual([['linked-damage','poison'],['other-damage','slash']]);
  });

  it('renders one truthful cue per hit for melee, spell and a fully absorbed block', () => {
    const events = [
      event('slash','damage',100,{targetCombatantId:'enemy',source:{combatantId:'hero',itemInstanceId:'kopis',definitionId:'bronze_kopis'},data:{damageType:'physical',effectiveHpDamageMilli:5000,armorAbsorbedMilli:0}}),
      event('spell','damage',200,{targetCombatantId:'enemy',source:{combatantId:'hero',itemInstanceId:'oracle',definitionId:'oracle_relic'},data:{damageType:'magic',effectiveHpDamageMilli:7000,armorAbsorbedMilli:0}}),
      event('block','damage',300,{targetCombatantId:'hero',source:{combatantId:'enemy',itemInstanceId:'aspis',definitionId:'bronze_aspis'},data:{damageType:'physical',effectiveHpDamageMilli:0,armorAbsorbedMilli:8000}}),
    ];
    expect(deriveCombatVfx(events).map(cue => [cue.event.eventId,cue.kind,cue.asset])).toEqual([
      ['slash','slash','bronze_impact.png'],['spell','spell','oracle_spark.png'],['block','block','bronze_impact.png'],
    ]);
  });

  it('requires a typed projectile attack source; live Autobattler events do not imply one from damage type', () => {
    expect(supportsProjectileVisual(WEAPON_ACTION_ABILITIES.weapon_bow_arrow_shot)).toBe(true);
    expect(supportsProjectileVisual(WEAPON_ACTION_ABILITIES.weapon_xiphos_slash)).toBe(false);
    const melee = event('melee','damage',100,{targetCombatantId:'enemy',source:{combatantId:'hero',itemInstanceId:'kopis',definitionId:'bronze_kopis'},data:{damageType:'physical',effectiveHpDamageMilli:1000,armorAbsorbedMilli:0}});
    expect(deriveCombatVfx([melee])[0]?.kind).toBe('slash');
  });

  it('ignores zero damage and does not duplicate a visual for one simulator event', () => {
    const miss = event('zero','damage',100,{targetCombatantId:'enemy',data:{damageType:'physical',effectiveHpDamageMilli:0,armorAbsorbedMilli:0}});
    const hit = event('single','damage',100,{targetCombatantId:'enemy',data:{damageType:'physical',effectiveHpDamageMilli:1000,armorAbsorbedMilli:0}});
    expect(deriveCombatVfx([miss,hit,hit]).map(cue => cue.event.eventId)).toEqual(['single']);
  });
});
