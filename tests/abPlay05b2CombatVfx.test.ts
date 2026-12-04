import { describe, expect, it } from 'vitest';
import type { BattleEvent } from '../autobattler/combat';
import { deriveCombatVfx, deriveTerminalCombatVfx, latestCombatVfxPerTarget } from '../presentation/autobattler/play/combatVfx';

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
    const coincidentButUnrelated = event('other-damage','damage',1000,{targetCombatantId:'enemy',source:{combatantId:'hero',itemInstanceId:'kopis',definitionId:'bronze_kopis'},rootEventId:'other-root',parentEventId:'activation',data:{damageType:'physical',attackStyle:'melee',effectiveHpDamageMilli:6000,armorAbsorbedMilli:0}});
    const cues = deriveCombatVfx([tick,linked,coincidentButUnrelated]);
    expect(cues.map(cue => [cue.event.eventId,cue.kind])).toEqual([['linked-damage','poison'],['other-damage','slash']]);
  });

  it('renders one truthful cue per hit for melee, spell and a fully absorbed block', () => {
    const events = [
      event('slash','damage',100,{targetCombatantId:'enemy',source:{combatantId:'hero',itemInstanceId:'kopis',definitionId:'bronze_kopis'},data:{damageType:'physical',attackStyle:'melee',effectiveHpDamageMilli:5000,armorAbsorbedMilli:0}}),
      event('spell','damage',200,{targetCombatantId:'enemy',source:{combatantId:'hero',itemInstanceId:'oracle',definitionId:'ember_wand'},data:{damageType:'magic',attackStyle:'spell',effectiveHpDamageMilli:7000,armorAbsorbedMilli:0}}),
      event('block','damage',300,{targetCombatantId:'hero',source:{combatantId:'enemy',itemInstanceId:'aspis',definitionId:'bronze_aspis'},data:{damageType:'physical',effectiveHpDamageMilli:0,armorAbsorbedMilli:8000}}),
    ];
    expect(deriveCombatVfx(events).map(cue => [cue.event.eventId,cue.kind,cue.asset])).toEqual([
      ['slash','slash','expedition/bronze-slash.png'],['spell','spell','oracle_spark.png'],['block','block','bronze_impact.png'],
    ]);
  });

  it('shows an actual ranged projectile and a readable critical cue only from explicit attack facts', () => {
    const ranged = event('arrow','damage',400,{targetCombatantId:'enemy',source:{combatantId:'stormcaller',itemInstanceId:'north-bow',definitionId:'labyrinth_bow'},data:{damageType:'physical',attackStyle:'ranged',criticalHit:true,criticalChanceBps:3000,criticalMultiplierBps:15000,criticalDamageBonusMilli:1000,effectiveHpDamageMilli:9000,armorAbsorbedMilli:0}});
    const magicWithoutSpellMetadata = event('spark','damage',500,{targetCombatantId:'enemy',source:{combatantId:'stormcaller',itemInstanceId:'conduit',definitionId:'zeus_conduit'},data:{damageType:'magic',effectiveHpDamageMilli:1000,armorAbsorbedMilli:0}});
    expect(deriveCombatVfx([ranged,magicWithoutSpellMetadata]).map(cue=>[cue.kind,cue.projectile,cue.label])).toEqual([
      ['ranged',true,'CRIT · ARROW · −9 HP'],['hit',undefined,'HIT · −1 HP'],
    ]);
  });

  it('uses original art only for the matching fire, lightning and burn events', () => {
    const base={targetCombatantId:'enemy',data:{damageType:'magic',effectiveHpDamageMilli:2000,armorAbsorbedMilli:0}};
    const fire=event('fire','damage',100,{...base,
      source:{combatantId:'hero',itemInstanceId:'wand',definitionId:'ember_wand',effectId:'ember'},
      data:{...base.data,attackStyle:'spell'}});
    const lightning=event('storm','damage',100,{...base,
      source:{combatantId:'hero',itemInstanceId:'conduit',definitionId:'zeus_conduit',effectId:'conduit-spark'}});
    const tick=event('burn-tick','statusTick',200,{targetCombatantId:'enemy',data:{status:'burn'}});
    const burn=event('burn-hit','damage',200,{...base,rootEventId:tick.eventId,parentEventId:tick.eventId});
    const shielded=event('shielded','damage',200,{targetCombatantId:'enemy',source:fire.source,data:{...fire.data,effectiveHpDamageMilli:0,armorAbsorbedMilli:2000}});
    expect(deriveCombatVfx([fire,lightning,tick,burn,shielded]).map(({kind,asset})=>[kind,asset])).toEqual([
      ['spell','expedition/ember-impact.png'],['lightning','expedition/storm-arc.png'],
      ['spell','expedition/ember-impact.png'],['block','bronze_impact.png'],
    ]);
  });

  it('keeps generic valid damage visible when no typed slash, spell, poison or block style applies', () => {
    const trueDamage = event('wrath-hit','damage',100,{targetCombatantId:'enemy',source:{systemId:'wrath-of-the-maze'},data:{damageType:'true',effectiveHpDamageMilli:1000,armorAbsorbedMilli:0}});
    expect(deriveCombatVfx([trueDamage])[0]).toMatchObject({kind:'hit',asset:'bronze_impact.png',label:'HIT · −1 HP'});
  });

  it('ignores zero damage and does not duplicate a visual for one simulator event', () => {
    const miss = event('zero','damage',100,{targetCombatantId:'enemy',data:{damageType:'physical',effectiveHpDamageMilli:0,armorAbsorbedMilli:0}});
    const hit = event('single','damage',100,{targetCombatantId:'enemy',data:{damageType:'physical',effectiveHpDamageMilli:1000,armorAbsorbedMilli:0}});
    expect(deriveCombatVfx([miss,hit,hit]).map(cue => cue.event.eventId)).toEqual(['single']);
  });

  it('shows only the latest simultaneous cue for each target side', () => {
    const events = [
      event('first-enemy-hit','damage',100,{targetCombatantId:'enemy',data:{damageType:'physical',effectiveHpDamageMilli:1000,armorAbsorbedMilli:0}}),
      event('latest-enemy-hit','damage',200,{targetCombatantId:'enemy',data:{damageType:'magic',effectiveHpDamageMilli:1000,armorAbsorbedMilli:0}}),
      event('hero-block','damage',200,{targetCombatantId:'hero',data:{damageType:'physical',effectiveHpDamageMilli:0,armorAbsorbedMilli:1000}}),
    ];
    expect(latestCombatVfxPerTarget(deriveCombatVfx(events)).map(cue => cue.event.eventId)).toEqual(['latest-enemy-hit','hero-block']);
  });

  it('does not resurrect a stale hit after a long draw or treat a fully absorbed terminal hit as lethal', () => {
    const earlierHit = event('earlier-hit','damage',1000,{targetCombatantId:'enemy',data:{damageType:'physical',effectiveHpDamageMilli:2000,armorAbsorbedMilli:0,hpAfterBatchMilli:3000}});
    const longDrawEnd = event('draw-end','battleEnd',9000,{data:{outcome:'draw',durationMs:9000}});
    expect(deriveTerminalCombatVfx([earlierHit,longDrawEnd],undefined,'enemy',0)).toBeUndefined();
    const blockedAtEnd = event('blocked-at-end','damage',9000,{targetCombatantId:'enemy',data:{damageType:'physical',effectiveHpDamageMilli:0,armorAbsorbedMilli:5000,hpAfterBatchMilli:0}});
    const victoryEnd = event('victory-end','battleEnd',9000,{data:{outcome:'victory',winnerId:'hero',durationMs:9000}});
    expect(deriveTerminalCombatVfx([earlierHit,blockedAtEnd,victoryEnd],'hero','enemy',0)).toBeUndefined();
  });

  it('holds only the actual terminal damage event that zeroed the loser HP', () => {
    const earlierHit = event('old-hit','damage',800,{targetCombatantId:'enemy',data:{damageType:'physical',effectiveHpDamageMilli:1000,armorAbsorbedMilli:0,hpAfterBatchMilli:1000}});
    const absorbed = event('absorbed','damage',1000,{targetCombatantId:'enemy',data:{damageType:'physical',effectiveHpDamageMilli:0,armorAbsorbedMilli:500,hpAfterBatchMilli:0}});
    const terminalHit = event('terminal-hit','damage',1000,{targetCombatantId:'enemy',source:{combatantId:'hero',itemInstanceId:'kopis',definitionId:'bronze_kopis'},data:{damageType:'physical',effectiveHpDamageMilli:1000,armorAbsorbedMilli:0,hpAfterBatchMilli:0,overkillMilli:300}});
    const end = event('end','battleEnd',1000,{data:{outcome:'victory',winnerId:'hero',durationMs:1000}});
    expect(deriveTerminalCombatVfx([earlierHit,absorbed,terminalHit,end],'hero','enemy',0)?.event.eventId).toBe('terminal-hit');
  });
});
