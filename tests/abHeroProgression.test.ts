import { describe, expect, it } from 'vitest';
import { createDefaultBaseCombatantStats, resolveCombatantSnapshot } from '../autobattler/build';
import { floorContent, createHeroStartBoard } from '../autobattler/run/play04';
import {
  awardResolvedBattleXp, createHeroProgress, deriveExpeditionStats, expeditionBaseStats,
  HERO_PROGRESSION_TUNING, HERO_START_ATTRIBUTES, type HeroProgress,
} from '../autobattler/run/heroProgression';

describe('AB-PLAY hero XP and attribute progression', () => {
  it('uses the documented start attributes and awards the first level after one North victory', () => {
    expect(HERO_START_ATTRIBUTES).toEqual({
      hoplite: { strength: 10, dexterity: 5, intelligence: 5, vitality: 10 },
      stormcaller: { strength: 5, dexterity: 10, intelligence: 8, vitality: 7 },
      pyromancer: { strength: 4, dexterity: 5, intelligence: 13, vitality: 8 },
    });
    const first = awardResolvedBattleXp(createHeroProgress('hoplite'),'north-raider:1',{type:'victory',winnerId:'hoplite'});
    expect(first).toMatchObject({status:'awarded',awardedXp:HERO_PROGRESSION_TUNING.firstLevelXp,levelsGained:1});
    expect(first.progress).toMatchObject({level:2,xpIntoLevel:0,attributes:{strength:11,dexterity:6,intelligence:6,vitality:11}});
  });

  it('awards a bounded amount on defeat, never on draw, timeout or simulator error, and ignores duplicate battle IDs', () => {
    const initial=createHeroProgress('stormcaller');
    const loss=awardResolvedBattleXp(initial,'north-raider:1',{type:'victory',winnerId:'north-raider'});
    expect(loss).toMatchObject({status:'awarded',awardedXp:HERO_PROGRESSION_TUNING.defeatXp,levelsGained:0});
    expect(loss.progress.xpIntoLevel).toBe(12);
    const duplicate=awardResolvedBattleXp(loss.progress,'north-raider:1',{type:'victory',winnerId:'north-raider'});
    expect(duplicate).toMatchObject({status:'duplicate',awardedXp:0,levelsGained:0});
    expect(duplicate.progress).toBe(loss.progress);
    for(const [id,outcome] of [
      ['draw',{type:'draw'}],
      ['timeout',{type:'timeout'}],
      ['error',{type:'simulationError',code:'INVALID_RUNTIME_STATE',diagnostic:'fixture error'}],
    ] as const) {
      const result=awardResolvedBattleXp(loss.progress,id,outcome);
      expect(result).toMatchObject({status:'unresolved',awardedXp:0,levelsGained:0});
      expect(result.progress).toBe(loss.progress);
    }
    expect(awardResolvedBattleXp(loss.progress,'   ',{type:'victory',winnerId:'stormcaller'}).status).toBe('unresolved');
  });

  it('carries accumulated XP through later resolved battles and can gain more than one level', () => {
    let progress=createHeroProgress('pyromancer');
    for(let index=1;index<=2;index++) progress=awardResolvedBattleXp(progress,`win-${index}`,{type:'victory',winnerId:'pyromancer'}).progress;
    expect(progress).toMatchObject({level:2,xpIntoLevel:40});
    progress=awardResolvedBattleXp(progress,'win-3',{type:'victory',winnerId:'pyromancer'}).progress;
    expect(progress).toMatchObject({level:3,xpIntoLevel:10});
    // Repeated legitimate outcomes may cross later, increasingly expensive thresholds.
    for(let index=4;index<=8;index++) progress=awardResolvedBattleXp(progress,`win-${index}`,{type:'victory',winnerId:'pyromancer'}).progress;
    expect(progress.level).toBeGreaterThan(3);
    expect(progress.attributes.vitality).toBe(8 + progress.level - 1);
  });

  it('maps only current simulator stats to maximum HP, stamina and typed direct item damage', () => {
    const baselines=['hoplite','stormcaller','pyromancer'] as const;
    const derived=baselines.map(heroId=>deriveExpeditionStats(createHeroProgress(heroId),floorContent.ruleset));
    expect(derived.map(stats=>[stats.maxHpMilli,stats.maxStaminaMilli])).toEqual([[64_000,60_000],[61_000,57_000],[62_000,58_000]]);
    expect(derived.map(stats=>[stats.meleeDamageBonusMilli,stats.rangedDamageBonusMilli,stats.spellDamageBonusMilli,stats.criticalChanceBps,stats.criticalDamageBonusMilli]))
      .toEqual([[1_000,0,0,0,1_000],[0,1_000,0,1_250,0],[0,0,1_000,0,0]]);
    const leveled:HeroProgress={...createHeroProgress('hoplite'),attributes:{...createHeroProgress('hoplite').attributes,strength:15,intelligence:15,vitality:11}};
    expect(deriveExpeditionStats(leveled,floorContent.ruleset)).toMatchObject({
      maxHpMilli:65_000,maxStaminaMilli:61_000,meleeDamageBonusMilli:2_000,spellDamageBonusMilli:2_000,criticalChanceBps:0,criticalDamageBonusMilli:2_000,
    });

    const snapshot=(heroId:'hoplite'|'stormcaller'|'pyromancer',progress=createHeroProgress(heroId))=>{
      const result=resolveCombatantSnapshot({combatantId:heroId,inventory:createHeroStartBoard(heroId),baseStats:expeditionBaseStats(progress,floorContent.ruleset)},floorContent);
      expect(result.ok).toBe(true);
      if(!result.ok) throw new Error(result.diagnostic);
      return result.value;
    };
    const hop=snapshot('hoplite');
    const kopisAction=hop.activeItems.find(item=>item.definitionId==='bronze_kopis')?.effects[0]?.action;
    expect(kopisAction).toMatchObject({type:'damage',damageType:'physical',amountMilli:9_000});
    const pyro=snapshot('pyromancer');
    const emberAction=pyro.activeItems.find(item=>item.definitionId==='ember_wand')?.effects.find(effect=>effect.id==='ember')?.action;
    expect(emberAction).toMatchObject({type:'damage',damageType:'magic',amountMilli:10_000});
    const boosted= snapshot('hoplite',leveled);
    expect(boosted.activeItems.find(item=>item.definitionId==='bronze_kopis')?.effects[0]?.action).toMatchObject({amountMilli:10_000});
    const legacy=resolveCombatantSnapshot({combatantId:'legacy',inventory:createHeroStartBoard('hoplite'),baseStats:createDefaultBaseCombatantStats(floorContent.ruleset)},floorContent);
    expect(legacy.ok).toBe(true);
    if(legacy.ok) expect(legacy.value.activeItems.find(item=>item.definitionId==='bronze_kopis')?.effects[0]?.action).toMatchObject({amountMilli:8_000});
  });
});
