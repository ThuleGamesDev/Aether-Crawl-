import { describe, expect, it } from 'vitest';
import {
  ContentRegistry, R2B_FIXTURE_CONTENT, R2B_FIXTURE_CONTENT_INPUT,
  createBattleSpec, createDefaultBaseCombatantStats, resolveCombatantSnapshot, simulateBattle,
  type BattleItemTier, type ContentPackageInput,
} from '../autobattler';
import { applyCommand, createInventoryState, type InventoryState } from '../autobattler/inventory';
import { createHeroStartBoard, EXPEDITION_RESOURCE_RULES, floorContent, simulateFloorEncounter } from '../autobattler/run/play04';
import { createHeroProgress, deriveExpeditionStats, expeditionBaseStats } from '../autobattler/run/heroProgression';
import { deriveCombatResources } from '../presentation/autobattler/play/combatResources';

function must<T>(result: {ok:true;value:T}|{ok:false;code?:string;diagnostic:string}): T {
  if (!result.ok) throw new Error(result.diagnostic);
  return result.value;
}

function resourceContent(suffix: string, patches: Readonly<Record<string,Partial<BattleItemTier>>> = {}, regen = 1_000) {
  const input: ContentPackageInput = {
    ...R2B_FIXTURE_CONTENT_INPUT,
    contentVersion: `${R2B_FIXTURE_CONTENT_INPUT.contentVersion}-mana-test-${suffix}`,
    ruleset: {
      ...R2B_FIXTURE_CONTENT_INPUT.ruleset,
      maxBattleDurationMs: 8_000,
      wrathStartMs: 8_000,
      maxManaMilli: 10_000,
      manaRegenerationPerSecondMilli: regen,
    },
    battleItems: R2B_FIXTURE_CONTENT_INPUT.battleItems.map(item => {
      const patch = patches[item.definitionId];
      return patch ? { ...item, tiers: item.tiers.map(tier => tier.tier === 1 ? { ...tier, ...patch } : tier) } : item;
    }),
  };
  return must(ContentRegistry.create(input));
}

function snapshot(content: ReturnType<typeof resourceContent>, combatantId: string,
  items: readonly {definitionId:string;instanceId:string;x:number;y?:number}[], stats: Record<string,number> = {}) {
  let inventory: InventoryState = createInventoryState();
  for (const item of items) {
    const placed = applyCommand(inventory, {type:'Place',instance:{definitionId:item.definitionId,instanceId:item.instanceId,tier:1},anchor:{x:item.x,y:item.y ?? 0},rotation:0},
      content.inventoryRegistry,content.inventoryRules);
    if (!placed.ok) throw new Error(placed.diagnostic);
    inventory = placed.state;
  }
  return must(resolveCombatantSnapshot({combatantId,inventory,baseStats:{
    ...createDefaultBaseCombatantStats(content.ruleset), maxHpMilli:500_000, startingHpMilli:500_000, ...stats,
  }},content));
}

function simulate(content: ReturnType<typeof resourceContent>, items: Parameters<typeof snapshot>[2], stats: Record<string,number> = {}) {
  const hero = snapshot(content,'hero',items,stats);
  const enemy = snapshot(content,'foe',[]);
  return must(simulateBattle(must(createBattleSpec(303,hero,enemy,content)),content));
}

describe('AB-RES expedition-only Stamina and Mana', () => {
  it('classifies only registered spells as Mana actions and derives hero capacity from Intelligence', () => {
    expect(EXPEDITION_RESOURCE_RULES).toEqual({maxManaMilli:12_000,manaRegenerationPerSecondMilli:3_000});
    for (const spell of ['ember_wand','hephaestus_ember']) {
      const tier=floorContent.getBattleItem(spell)?.tiers[0];
      expect(tier).toMatchObject({manaCostMilli:5_000,staminaCostMilli:0});
    }
    expect(floorContent.getBattleItem('bronze_kopis')?.tiers[0].staminaCostMilli).toBeGreaterThan(0);
    expect(floorContent.getBattleItem('bronze_aspis')?.tiers[0].staminaCostMilli).toBe(4_000);
    expect(floorContent.getBattleItem('zeus_conduit')?.tiers[0]).toMatchObject({staminaCostMilli:1_000});
    expect(floorContent.getBattleItem('zeus_conduit')?.tiers[0].manaCostMilli).toBeUndefined();
    expect(floorContent.getBattleItem('cinder_charm')?.tiers[0].manaCostMilli).toBeUndefined();
    for (const definition of R2B_FIXTURE_CONTENT_INPUT.inventoryDefinitions.filter(item => item.kind === 'spell')) {
      const activeTiers=floorContent.getBattleItem(definition.id)?.tiers.filter(tier=>tier.cooldownMs!==undefined)??[];
      for(const tier of activeTiers)expect(tier).toMatchObject({staminaCostMilli:0,manaCostMilli:expect.any(Number)});
    }

    const capacity=['hoplite','stormcaller','pyromancer'].map(id => deriveExpeditionStats(createHeroProgress(id as 'hoplite'|'stormcaller'|'pyromancer'),floorContent.ruleset).maxManaMilli);
    expect(capacity).toEqual([15_000,18_000,23_000]);
    const leveled={...createHeroProgress('pyromancer'),attributes:{...createHeroProgress('pyromancer').attributes,intelligence:15}};
    expect(deriveExpeditionStats(leveled,floorContent.ruleset).maxManaMilli).toBe(25_000);
    expect(expeditionBaseStats(createHeroProgress('pyromancer'),floorContent.ruleset)).toMatchObject({maxManaMilli:23_000,startingManaMilli:23_000});
  });

  it('spends weapon and spell costs from separate pools and regenerates each on simulation ticks', () => {
    const content=resourceContent('separate-spend',{
      bronze_kopis:{cooldownMs:2_000,initialDelayMs:0,staminaCostMilli:4_000},
      ember_wand:{cooldownMs:2_000,initialDelayMs:0,staminaCostMilli:0,manaCostMilli:5_000},
    });
    const result=simulate(content,[
      {definitionId:'bronze_kopis',instanceId:'blade',x:0},
      {definitionId:'ember_wand',instanceId:'spell',x:2},
    ],{startingStaminaMilli:4_000,startingManaMilli:5_000});
    const costs=result.events.filter(event=>event.type==='resourceChanged'&&event.data.reason==='activationCost');
    expect(costs.find(event=>event.source&&'itemInstanceId'in event.source&&event.source.itemInstanceId==='blade')?.data)
      .toMatchObject({resource:'stamina',amountMilli:-4_000,staminaMilli:0});
    expect(costs.find(event=>event.source&&'itemInstanceId'in event.source&&event.source.itemInstanceId==='spell')?.data)
      .toMatchObject({resource:'mana',amountMilli:-5_000,manaMilli:0});
    expect(result.events.some(event=>event.type==='regeneration'&&Number(event.data.staminaMilli)>0)).toBe(true);
    expect(result.events.some(event=>event.type==='resourceChanged'&&event.data.resource==='mana'&&event.data.reason==='regeneration'&&Number(event.data.manaMilli)>0)).toBe(true);
    const finalHero=result.finalStates.find(state=>state.combatantId==='hero')!;
    expect(finalHero.maxManaMilli).toBe(10_000);
    expect(finalHero.manaMilli).toBeGreaterThanOrEqual(0);
    expect(finalHero.manaMilli).toBeLessThanOrEqual(10_000);
    expect(result.events.every(event=>event.data.amountMilli===undefined || event.data.resource!=='mana' || typeof event.data.amountMilli==='number')).toBe(true);
  });

  it('waits without overspending, then retries both resource types once they regenerate', () => {
    const stamina=resourceContent('stamina-retry',{
      bronze_kopis:{cooldownMs:500,initialDelayMs:0,staminaCostMilli:5_000},
    });
    const weapon=simulate(stamina,[{definitionId:'bronze_kopis',instanceId:'blade',x:0}],{startingStaminaMilli:0});
    const staminaWait=weapon.events.find(event=>event.type==='itemTimerScheduled'&&event.data.reason==='stamina-retry');
    const weaponActivation=weapon.events.find(event=>event.type==='activation'&&event.source&&'itemInstanceId'in event.source&&event.source.itemInstanceId==='blade');
    expect(staminaWait).toBeDefined();
    expect(weapon.events.some(event=>event.type==='activationRejected'&&event.data.reason==='insufficientStamina')).toBe(true);
    expect(weaponActivation?.timeMs).toBeGreaterThan(0);
    expect(weapon.finalStates.find(state=>state.combatantId==='hero')?.staminaMilli).toBeGreaterThanOrEqual(0);

    const mana=resourceContent('mana-retry',{
      ember_wand:{cooldownMs:500,initialDelayMs:0,staminaCostMilli:0,manaCostMilli:5_000},
    },3_000);
    const caster=simulate(mana,[{definitionId:'ember_wand',instanceId:'ember',x:0}],{startingManaMilli:0});
    const manaWait=caster.events.find(event=>event.type==='itemTimerScheduled'&&event.data.reason==='mana-retry');
    const spellActivation=caster.events.find(event=>event.type==='activation'&&event.source&&'itemInstanceId'in event.source&&event.source.itemInstanceId==='ember');
    expect(manaWait).toBeDefined();
    expect(caster.events.some(event=>event.type==='activationRejected'&&event.data.reason==='insufficientMana')).toBe(true);
    expect(spellActivation?.timeMs).toBeGreaterThan(0);
    expect(caster.finalStates.find(state=>state.combatantId==='hero')?.manaMilli).toBeGreaterThanOrEqual(0);
  });

  it('makes overfilled weapon and spell builds wait, then resume from their own regenerating pools', () => {
    const stamina=resourceContent('overfilled-weapons',{bronze_kopis:{cooldownMs:500,initialDelayMs:0,staminaCostMilli:5_000}});
    const weapons=simulate(stamina,[0,1,2,3].map((x,index)=>({definitionId:'bronze_kopis',instanceId:`blade-${index}`,x})),{startingStaminaMilli:10_000});
    expect(weapons.events.some(event=>event.type==='itemTimerScheduled'&&event.data.reason==='stamina-retry')).toBe(true);
    expect(weapons.events.some(event=>event.type==='activation'&&event.timeMs>0)).toBe(true);

    const mana=resourceContent('overfilled-spells',{ember_wand:{cooldownMs:500,initialDelayMs:0,staminaCostMilli:0,manaCostMilli:5_000}},3_000);
    const spells=simulate(mana,[0,1,2,3].map((x,index)=>({definitionId:'ember_wand',instanceId:`spell-${index}`,x})),{startingManaMilli:10_000});
    expect(spells.events.some(event=>event.type==='itemTimerScheduled'&&event.data.reason==='mana-retry')).toBe(true);
    expect(spells.events.some(event=>event.type==='activation'&&event.timeMs>0)).toBe(true);
    expect(spells.finalStates.find(state=>state.combatantId==='hero')?.manaMilli).toBeGreaterThanOrEqual(0);
  });

  it('charges Mana exactly once for a triggered extra spell and rejects an unaffordable trigger without a free cast', () => {
    const trigger={id:'relay-spell',trigger:'onActivate' as const,action:{type:'triggerItem' as const,
      selector:{geometry:'global' as const,definitionId:'ember_wand'},select:'firstMatch' as const}};
    const content=resourceContent('extra-mana',{
      zeus_conduit:{cooldownMs:1_000,initialDelayMs:0,staminaCostMilli:0,effects:[trigger]},
      ember_wand:{cooldownMs:5_000,initialDelayMs:7_000,staminaCostMilli:0,manaCostMilli:5_000},
    },0);
    const items=[{definitionId:'zeus_conduit',instanceId:'relay',x:0},{definitionId:'ember_wand',instanceId:'ember',x:2}];
    const paid=simulate(content,items,{startingManaMilli:5_000});
    const request=paid.events.find(event=>event.type==='extraActivationRequested');
    const extra=paid.events.find(event=>event.type==='activation'&&event.data.activationKind==='extra'&&event.source&&'itemInstanceId'in event.source&&event.source.itemInstanceId==='ember');
    const charges=paid.events.filter(event=>event.type==='resourceChanged'&&event.data.reason==='extraActivationCost'&&event.source&&'itemInstanceId'in event.source&&event.source.itemInstanceId==='ember');
    expect(request?.data).toMatchObject({result:'accepted',resource:'mana',manaCostMilli:5_000,manaBeforeMilli:5_000});
    expect(extra?.data).toMatchObject({manaCostMilli:5_000,manaMilli:0});
    expect(charges).toHaveLength(1);

    const noMana=simulate(content,items,{startingManaMilli:0});
    expect(noMana.events.some(event=>event.type==='extraActivationRequested'&&event.data.reason==='insufficientMana'&&event.data.result==='rejected')).toBe(true);
    expect(noMana.events.some(event=>event.type==='activation'&&event.data.activationKind==='extra'&&event.source&&'itemInstanceId'in event.source&&event.source.itemInstanceId==='ember')).toBe(false);
    expect(noMana.events.some(event=>event.type==='resourceChanged'&&event.data.reason==='extraActivationCost'&&event.data.resource==='mana')).toBe(false);
  });

  it('keeps unconfigured R1B/R2B content and event identities Mana-free', () => {
    if (!R2B_FIXTURE_CONTENT.ok) throw new Error(R2B_FIXTURE_CONTENT.diagnostic);
    expect(R2B_FIXTURE_CONTENT.value.ruleset.maxManaMilli).toBeUndefined();
    expect(R2B_FIXTURE_CONTENT_INPUT.battleItems.every(item=>item.tiers.every(tier=>tier.manaCostMilli===undefined))).toBe(true);
    const zeroCostMana=ContentRegistry.create({...R2B_FIXTURE_CONTENT_INPUT,battleItems:R2B_FIXTURE_CONTENT_INPUT.battleItems.map(item=>item.definitionId==='ember_wand'
      ? {...item,tiers:item.tiers.map(tier=>tier.tier===1?{...tier,manaCostMilli:0}:tier)}:item)});
    expect(zeroCostMana.ok).toBe(false);
    expect(createDefaultBaseCombatantStats(R2B_FIXTURE_CONTENT.value.ruleset)).not.toHaveProperty('maxManaMilli');
    expect(floorContent.getBattleItem('ember_wand')?.tiers[0].manaCostMilli).toBe(5_000);
    const old=must(resolveCombatantSnapshot({combatantId:'old',inventory:createHeroStartBoard('hoplite'),baseStats:createDefaultBaseCombatantStats(R2B_FIXTURE_CONTENT.value.ruleset)},R2B_FIXTURE_CONTENT.value));
    expect(old.resolvedStats).not.toHaveProperty('maxManaMilli');
    expect(old.activeItems.find(item=>item.definitionId==='ember_wand')?.manaCostMilli).toBeUndefined();
    const oldRejected=simulate(R2B_FIXTURE_CONTENT.value,[{definitionId:'bronze_kopis',instanceId:'legacy-blade',x:0}],{startingStaminaMilli:0})
      .events.find(event=>event.type==='activationRejected'&&event.data.activationKind==='regular');
    expect(oldRejected?.data.reason).toBe('insufficientStamina');
    expect(oldRejected?.data).not.toHaveProperty('resource');
    const result=simulateFloorEncounter(createHeroStartBoard('pyromancer'),64_000,'north-raider',0,'pyromancer');
    const heroStart=result.events.find(event=>event.type==='combatantStart'&&event.source&&'combatantId'in event.source&&event.source.combatantId==='pyromancer');
    expect(heroStart?.data).toMatchObject({manaMilli:23_000,maxManaMilli:23_000,staminaMilli:58_000,maxStaminaMilli:58_000});
  });

  it('projects current player and opponent resources from only the recorded visible timeline', () => {
    const result=simulateFloorEncounter(createHeroStartBoard('pyromancer'),64_000,'north-raider',0,'pyromancer');
    const timeline=result.events.filter(event=>event.timeMs<=2_000);
    const hero=deriveCombatResources(timeline,'pyromancer');
    const enemy=deriveCombatResources(timeline,'north-raider');
    expect(hero).toMatchObject({maxMana:23_000,mana:expect.any(Number),maxStamina:58_000,stamina:expect.any(Number)});
    expect(enemy).toMatchObject({maxMana:12_000,mana:expect.any(Number),maxStamina:60_000,stamina:expect.any(Number)});
    expect(deriveCombatResources(timeline,'missing')).toBeUndefined();
  });
});
