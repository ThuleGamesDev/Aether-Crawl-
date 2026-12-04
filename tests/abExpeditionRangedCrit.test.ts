import { describe, expect, it } from 'vitest';
import { createBattleSpec, createDefaultBaseCombatantStats, resolveCombatantSnapshot } from '../autobattler/build';
import { simulateBattle } from '../autobattler/combat';
import { applyCommand, createInventoryState } from '../autobattler/inventory';
import { floorContent, createFloorProgress, createHeroStartBoard, floorEncounters, enemyLootOptions, collectFloorCache, purchaseCharonOffer, recordEncounterVictory, simulateFloorEncounter } from '../autobattler/run/play04';
import { awardResolvedBattleXp, createHeroProgress, deriveExpeditionStats, expeditionBaseStats } from '../autobattler/run/heroProgression';
import { deriveCombatVfx } from '../presentation/autobattler/play/combatVfx';
import { makeItemTooltipData } from '../presentation/autobattler/itemTooltipData';

function addBow(board: ReturnType<typeof createHeroStartBoard>, instanceId = 'north-bow') {
  const placed = applyCommand(board, {
    type:'Place', instance:{instanceId,definitionId:'labyrinth_bow',tier:1}, anchor:{x:5,y:0}, rotation:0,
  }, floorContent.inventoryRegistry, floorContent.inventoryRules);
  if (!placed.ok) throw new Error(placed.diagnostic);
  return placed.state;
}

function snapshot(combatantId: string, inventory: ReturnType<typeof createInventoryState>, baseStats: ReturnType<typeof createDefaultBaseCombatantStats>) {
  const result = resolveCombatantSnapshot({combatantId,inventory,baseStats},floorContent);
  if (!result.ok) throw new Error(result.diagnostic);
  return result.value;
}

describe('AB-PLAY05B4 Expedition ranged attacks and critical hits', () => {
  it('registers the existing Hunting Bow as explicit, Stamina-funded ranged loot without changing starter kits', () => {
    const north = floorEncounters.find(encounter=>encounter.id==='north-raider')!;
    const option = enemyLootOptions(north).find(item=>item.definition.id==='labyrinth_bow');
    expect(option).toMatchObject({instance:{instanceId:'north-bow',definitionId:'labyrinth_bow'},sourceLocation:'reserve'});
    expect(floorContent.inventoryRegistry.get('labyrinth_bow')).toMatchObject({name:'Hunting Bow',kind:'weapon',rarity:'uncommon'});
    expect(floorContent.getBattleItem('labyrinth_bow')?.tiers[0]).toMatchObject({attackStyle:'ranged',staminaCostMilli:4_000});
    expect(floorContent.getBattleItem('labyrinth_bow')?.tiers[0]).not.toHaveProperty('manaCostMilli');
    const bowDefinition=floorContent.inventoryRegistry.get('labyrinth_bow')!;
    const bowTier=floorContent.getBattleItem('labyrinth_bow')!.tiers[0];
    expect(makeItemTooltipData(bowDefinition,bowTier,0).damage).toBe('10');
    expect(makeItemTooltipData(bowDefinition,bowTier,0,{effectiveAttackDamageBonusMilli:1_000}).damage).toBe('11');
    expect(createHeroStartBoard('hoplite').instances.map(item=>item.definitionId)).toEqual(['bronze_kopis']);
    expect(createHeroStartBoard('stormcaller').instances.map(item=>item.definitionId)).toEqual(['zeus_conduit','thunderstone','bronze_kopis']);
    expect(createHeroStartBoard('pyromancer').instances.map(item=>item.definitionId)).toEqual(['ember_wand','cinder_charm']);
  });

  it('maps STR, DEX and INT by explicit attack style, not physical or magic damage type', () => {
    const hoplite = createHeroProgress('hoplite');
    const stormcaller = createHeroProgress('stormcaller');
    const pyromancer = createHeroProgress('pyromancer');
    expect([deriveExpeditionStats(hoplite,floorContent.ruleset),deriveExpeditionStats(stormcaller,floorContent.ruleset),deriveExpeditionStats(pyromancer,floorContent.ruleset)]
      .map(stats=>[stats.meleeDamageBonusMilli,stats.rangedDamageBonusMilli,stats.spellDamageBonusMilli,stats.criticalChanceBps,stats.criticalDamageBonusMilli]))
      .toEqual([[1_000,0,0,0,1_000],[0,1_000,0,1_250,0],[0,0,1_000,0,0]]);

    const stormBow = snapshot('stormcaller',addBow(createHeroStartBoard('stormcaller')),
      expeditionBaseStats(stormcaller,floorContent.ruleset));
    const bow = stormBow.activeItems.find(item=>item.definitionId==='labyrinth_bow')!;
    expect(bow.attackStyle).toBe('ranged');
    expect(bow.effects[0].action).toMatchObject({type:'damage',damageType:'physical',amountMilli:11_000});

    const highStrength = {...hoplite,attributes:{...hoplite.attributes,strength:15}};
    const bowWithoutDexterity = snapshot('hoplite',addBow(createHeroStartBoard('hoplite')),
      expeditionBaseStats(highStrength,floorContent.ruleset));
    expect(bowWithoutDexterity.activeItems.find(item=>item.definitionId==='labyrinth_bow')?.effects[0].action)
      .toMatchObject({amountMilli:10_000});
    expect(floorContent.getBattleItem('hephaestus_ember')?.tiers.every(tier=>tier.attackStyle==='spell')).toBe(true);
    const highInt = {...stormcaller,attributes:{...stormcaller.attributes,intelligence:20}};
    const conduit = snapshot('stormcaller',createHeroStartBoard('stormcaller'),expeditionBaseStats(highInt,floorContent.ruleset));
    expect(conduit.activeItems.find(item=>item.definitionId==='zeus_conduit')?.attackStyle).toBeUndefined();
    expect(conduit.activeItems.find(item=>item.definitionId==='zeus_conduit')?.effects.find(effect=>effect.id==='conduit-spark')?.action)
      .toMatchObject({type:'damage',damageType:'magic',amountMilli:1_000});
  });

  it('uses a bounded seed-keyed crit only on explicit direct attacks and charges one stamina cost per Bow activation', () => {
    const stormcaller = {...createHeroProgress('stormcaller'),attributes:{...createHeroProgress('stormcaller').attributes,dexterity:55}};
    expect(deriveExpeditionStats(stormcaller,floorContent.ruleset).criticalChanceBps).toBe(5_000);
    const rangedBoard = addBow(createHeroStartBoard('stormcaller'));
    const bowSnapshot = snapshot('stormcaller',rangedBoard,expeditionBaseStats(stormcaller,floorContent.ruleset));
    const emptyEnemy = snapshot('empty-enemy',createInventoryState(),{
      ...createDefaultBaseCombatantStats(floorContent.ruleset), maxHpMilli:100_000, startingHpMilli:100_000,
    });
    const spec = createBattleSpec(0x51a7,bowSnapshot,emptyEnemy,floorContent);
    if (!spec.ok) throw new Error(spec.diagnostic);
    const first = simulateBattle(spec.value,floorContent);
    const repeated = simulateBattle(spec.value,floorContent);
    if (!first.ok) throw new Error(first.diagnostic);
    if (!repeated.ok) throw new Error(repeated.diagnostic);
    expect(first.value).toEqual(repeated.value);
    const rangedHits = first.value.events.filter(event=>event.type==='damage'&&event.source&&'definitionId'in event.source&&event.source.definitionId==='labyrinth_bow');
    expect(rangedHits.length).toBeGreaterThan(0);
    expect(rangedHits.every(event=>event.data.attackStyle==='ranged')).toBe(true);
    expect(rangedHits.some(event=>event.data.criticalHit===true)).toBe(true);
    expect(rangedHits.every(event=>Number(event.data.criticalChanceBps)<=5_000)).toBe(true);
    expect(rangedHits.filter(event=>event.data.criticalHit===true).every(event=>event.data.criticalMultiplierBps===15_000)).toBe(true);
    const activations = first.value.events.filter(event=>event.type==='activation'&&event.source&&'definitionId'in event.source&&event.source.definitionId==='labyrinth_bow');
    const costs = first.value.events.filter(event=>event.type==='resourceChanged'&&event.source&&'definitionId'in event.source&&event.source.definitionId==='labyrinth_bow'&&event.data.reason==='activationCost');
    expect(costs).toHaveLength(activations.length);
    expect(costs.every(event=>event.data.resource==='stamina'&&event.data.amountMilli===-4_000)).toBe(true);
    expect(first.value.finalStates.every(state=>state.staminaMilli>=0)).toBe(true);
    const worldCues = deriveCombatVfx(first.value.events);
    expect(worldCues.some(cue=>cue.projectile&&cue.event.source&&'definitionId'in cue.event.source&&cue.event.source.definitionId==='labyrinth_bow')).toBe(true);
    expect(worldCues.some(cue=>cue.label.startsWith('CRIT · ARROW'))).toBe(true);
  });

  it('never rolls crits for system pressure, status ticks or shield reactions; old unconfigured R2B stays untyped', () => {
    const ranged = snapshot('hoplite',addBow(createHeroStartBoard('hoplite')),
      expeditionBaseStats(createHeroProgress('hoplite'),floorContent.ruleset));
    const longLivedEnemy = snapshot('long-lived-enemy',createInventoryState(),{
      ...createDefaultBaseCombatantStats(floorContent.ruleset),maxHpMilli:2_000_000,startingHpMilli:2_000_000,
    });
    const longBattle = createBattleSpec(0x55aa,ranged,longLivedEnemy,floorContent);
    if(!longBattle.ok)throw new Error(longBattle.diagnostic);
    const pressureRun=simulateBattle(longBattle.value,floorContent);
    if(!pressureRun.ok)throw new Error(pressureRun.diagnostic);
    const environment = pressureRun.value.events.filter(event=>event.source&&'systemId'in event.source&&event.source.systemId==='minotaur-intervention');
    expect(environment.some(event=>event.type==='damage')).toBe(true);
    expect(environment.every(event=>event.data.criticalHit===undefined&&event.data.attackStyle===undefined)).toBe(true);
    const pyromancer = simulateFloorEncounter(createHeroStartBoard('pyromancer'),62_000,'vault-plunderer',3,'pyromancer');
    const statusTicks = pyromancer.events.filter(event=>event.type==='statusTick');
    expect(statusTicks.length).toBeGreaterThan(0);
    expect(statusTicks.every(event=>event.data.criticalHit===undefined&&event.data.attackStyle===undefined)).toBe(true);
    const shieldItems = floorContent.getBattleItem('bronze_aspis')!;
    expect(shieldItems.tiers.every(tier=>tier.attackStyle===undefined)).toBe(true);
    const directNonRanged=[
      {heroId:'stormcaller' as const,definitionId:'bronze_kopis',attackStyle:'melee'},
      {heroId:'pyromancer' as const,definitionId:'ember_wand',attackStyle:'spell'},
    ];
    for(const {heroId,definitionId,attackStyle} of directNonRanged){
      const base = createHeroProgress(heroId);
      const progress = {...base,attributes:{...base.attributes,dexterity:55,strength:15}};
      const source=snapshot(heroId,createHeroStartBoard(heroId),expeditionBaseStats(progress,floorContent.ruleset));
      const battle=createBattleSpec(0x55ab,source,longLivedEnemy,floorContent);
      if(!battle.ok)throw new Error(battle.diagnostic);
      const result=simulateBattle(battle.value,floorContent);
      if(!result.ok)throw new Error(result.diagnostic);
      expect(simulateBattle(battle.value,floorContent)).toEqual(result);
      const hits=result.value.events.filter(event=>event.type==='damage'&&event.source&&'definitionId'in event.source&&event.source.definitionId===definitionId&&event.data.attackStyle===attackStyle);
      expect(hits.length,`${definitionId} makes real direct hits`).toBeGreaterThan(0);
      expect(hits.filter(event=>event.data.criticalHit===true).length,`${attackStyle} attacks can crit`).toBeGreaterThan(0);
      const crits=hits.filter(event=>event.data.criticalHit===true);
      expect(crits.every(event=>event.data.criticalChanceBps===5_000&&event.data.criticalMultiplierBps===15_000&&event.data.criticalDamageBonusMilli===2_000)).toBe(true);
      const incidental=result.value.events.filter(event=>event.type==='damage'&&event.source&&'definitionId'in event.source&&event.source.definitionId==='zeus_conduit');
      if(heroId==='stormcaller')expect(incidental.length).toBeGreaterThan(0);
      expect(incidental.every(event=>event.data.criticalHit===undefined)).toBe(true);
    }
  });

  it('simulates a complete safe North floor for all heroes, including a real optional reward choice', () => {
    const placeReward = (board:ReturnType<typeof createInventoryState>,definitionId:string,instanceId:string,tier:number) => {
      for(let y=0;y<5;y++)for(let x=0;x<6;x++){
        const result=applyCommand(board,{type:'Place',instance:{instanceId,definitionId,tier},anchor:{x,y},rotation:0},floorContent.inventoryRegistry,floorContent.inventoryRules);
        if(result.ok)return result.state;
      }
      throw new Error(`No legal pack placement for ${definitionId}.`);
    };
    for (const heroId of ['hoplite','stormcaller','pyromancer'] as const) {
      let board=createHeroStartBoard(heroId);
      let progress=createHeroProgress(heroId);
      let floor=createFloorProgress();
      for(const [index,enemyId] of ['north-raider','vault-plunderer','floor-guardian'].entries()){
        const hp=deriveExpeditionStats(progress,floorContent.ruleset).maxHpMilli;
        const result=simulateFloorEncounter(board,hp,enemyId,0,heroId,progress);
        expect(result.outcome,`${heroId} vs ${enemyId}`).toMatchObject({type:'victory',winnerId:heroId});
        const award=awardResolvedBattleXp(progress,`${heroId}-safe-floor-${enemyId}`,result.outcome);
        expect(award.status).toBe('awarded');
        progress=award.progress;
        if(index===0){
          floor=collectFloorCache(recordEncounterVictory(floor,floorEncounters.find(encounter=>encounter.id==='north-raider')!),'north-cache');
          if(heroId==='pyromancer'){
            board=placeReward(board,'bronze_xiphos','north-xiphos',3);
            const purchase=purchaseCharonOffer(floor,board,'charon-bronze-aspis');
            expect(purchase.ok,'Pyromancer uses earned North clear + cache currency at Charon.').toBe(true);
            if(!purchase.ok)throw new Error(`Charon Aspis transaction failed: ${purchase.reason}`);
            floor=purchase.progress; board=purchase.board;
          }else{
            const reward={id:'bronze_xiphos',instanceId:'north-xiphos',tier:3};
            board=placeReward(board,reward.id,reward.instanceId,reward.tier);
          }
        }
      }
      expect(progress.awardedBattleIds).toHaveLength(3);
    }
  });
});
