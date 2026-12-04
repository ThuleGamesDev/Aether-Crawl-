import { describe, expect, it } from 'vitest';
import { applyCommand, createInventoryState } from '../autobattler/inventory';
import {
  ahead, bypassEncounter, canBypassEncounter, chooseFirstRoute, encounterResolved, encounterStartingHp, firstRouteStep, charonOffer, charonCheckpoint, collectFloorCache, floorCacheInReach, createFloorProgress, enemyLootOptions, floorEncounters, floorMap, floorStart,
  createFloorStartBoard, finishFloor, floorStartKits, loseOneThread, markCheckpoint, placeEnemyLoot, resolveEncounterLoot,
  purchaseCharonOffer, recordEncounterDefeat, recordEncounterVictory, sealedForkCells, simulateFloorEncounter, tierLabel,
} from '../autobattler/run/play04';
import { maxHp, starter } from '../autobattler/run/play01';
import { floorContent } from '../autobattler/run/play04';
import { createHeroProgress } from '../autobattler/run/heroProgression';
import { makeItemTooltipData } from '../presentation/autobattler/itemTooltipData';
import { compactItemEffects } from '../presentation/autobattler/play/ItemInfo';

function place(board: typeof starter, definitionId: string, instanceId: string, x: number, y: number, tier = 2) {
  const result = applyCommand(board, { type: 'Place', instance: { instanceId, definitionId, tier }, anchor: { x, y }, rotation: 0 }, floorContent.inventoryRegistry, floorContent.inventoryRules);
  if (!result.ok) throw new Error(result.diagnostic);
  return result.state;
}

describe('AB-PLAY04 floor', () => {
  it('commits either fork and keeps it through a thread return', () => {
    const fork = {x:3,y:5};
    for (const x of [1,2,8,9,10,11,12]) {
      expect(firstRouteStep(createFloorProgress(),{x,y:5},{x:x+1,y:5})).toBe('allowed');
      expect(firstRouteStep(createFloorProgress(),{x:x+1,y:5},{x,y:5})).toBe('blocked');
    }
    expect(firstRouteStep(createFloorProgress(),{x:10,y:5},{x:10,y:4})).toBe('blocked');
    const north = [{x:3,y:4},{x:3,y:3},{x:4,y:3},{x:5,y:3},{x:6,y:3},{x:7,y:3},{x:7,y:4},{x:7,y:5},{x:8,y:5}];
    const south = [{x:3,y:6},{x:3,y:7},{x:4,y:7},{x:5,y:7},{x:6,y:7},{x:7,y:7},{x:7,y:6},{x:7,y:5},{x:8,y:5}];
    expect(firstRouteStep(createFloorProgress(),fork,north[0])).toBe('choose');
    for (const [route, path, other] of [['north',north,south],['south',south,north]] as const) {
      const chosen = chooseFirstRoute(createFloorProgress(),route);
      expect(chooseFirstRoute(chosen,route === 'north' ? 'south' : 'north')).toBe(chosen);
      expect(firstRouteStep(chosen,fork,other[0])).toBe('blocked');
      expect(firstRouteStep(chosen,fork,{x:2,y:5})).toBe('blocked');
      const cells = [fork,...path];
      for (let i=0;i<cells.length-1;i++) {
        expect(firstRouteStep(chosen,cells[i],cells[i+1])).toBe('allowed');
        expect(firstRouteStep(chosen,cells[i+1],cells[i])).toBe('blocked');
      }
      const returned = loseOneThread({...chosen,checkpoint:cells[3]}).progress;
      expect(returned.firstRoute).toBe(route);
      expect(firstRouteStep(returned,returned.checkpoint,cells[4])).toBe('allowed');
    }
  });
  it('has two connected branch paths that rejoin at Charon and a locked exit beyond the guardian', () => {
    expect(floorMap[5][14]).toBe(3);
    expect(floorMap[3][5]).toBe(0);
    expect(floorMap[7][5]).toBe(0);
    const visited = new Set([`${floorStart.x},${floorStart.y}`]);
    const queue = [floorStart];
    while (queue.length) {
      const cell = queue.shift()!;
      for (const next of [ahead(cell, 0), ahead(cell, 1), ahead(cell, 2), ahead(cell, 3)]) {
        if (floorMap[next.y]?.[next.x] === 0 && !visited.has(`${next.x},${next.y}`)) {
          visited.add(`${next.x},${next.y}`); queue.push(next);
        }
      }
    }
    for (const cell of [{ x: 5, y: 3 }, { x: 5, y: 7 }, charonCheckpoint, { x: 12, y: 5 }, { x: 13, y: 5 }]) {
      expect(visited.has(`${cell.x},${cell.y}`)).toBe(true);
    }
    expect(visited.has('14,5')).toBe(false);
  });

  it('lets you loot a cleared vase from its tile or the adjacent tile you face', () => {
    for (const [enemyId,cacheId,y,amount] of [['north-raider','north-cache',3,8],['south-gateward','south-cache',7,16]] as const) {
      const enemy=floorEncounters.find(candidate=>candidate.id===enemyId)!;
      const start=createFloorProgress();
      expect(floorCacheInReach(start,{x:5,y},0)).toBeUndefined();
      const cleared=recordEncounterVictory(start,enemy);
      expect(floorCacheInReach(cleared,{x:4,y},0)).toBeUndefined();
      expect(floorCacheInReach(cleared,{x:5,y},1)).toBeUndefined();
      expect(floorCacheInReach(cleared,{x:5,y},0)?.id).toBe(cacheId);
      expect(floorCacheInReach(cleared,{x:6,y},2)?.id).toBe(cacheId);
      const collected=collectFloorCache(cleared,cacheId);
      expect(collected.drachmas-cleared.drachmas).toBe(amount);
      expect(floorCacheInReach(collected,{x:5,y},0)).toBeUndefined();
      expect(floorCacheInReach(collected,{x:6,y},2)).toBeUndefined();
      expect(collectFloorCache(collected,cacheId)).toBe(collected);
    }
  });

  it('keeps cleared foes, legal rewards and shop transactions idempotent across a thread return', () => {
    const north = floorEncounters[0];
    expect(purchaseCharonOffer({...createFloorProgress(),drachmas:24},starter)).toEqual({ok:false,reason:'offer-closed'});
    let progress = recordEncounterVictory(createFloorProgress(), north);
    progress = recordEncounterVictory(progress, north);
    expect(progress.drachmas).toBe(18);
    progress = resolveEncounterLoot(progress, north.id);
    expect(resolveEncounterLoot(progress, north.id)).toBe(progress);
    progress = collectFloorCache(progress, 'north-cache');
    expect(collectFloorCache(progress, 'north-cache')).toBe(progress);
    expect(progress.drachmas).toBe(26);

    const purchase = purchaseCharonOffer(progress, starter);
    expect(purchase.ok).toBe(true);
    if (!purchase.ok) return;
    expect(purchase.progress.drachmas).toBe(26 - charonOffer.cost);
    expect(purchase.board.instances.some(item => item.instanceId === charonOffer.item.instanceId)).toBe(true);
    expect(purchaseCharonOffer(purchase.progress, purchase.board)).toEqual({ ok: false, reason: 'already-purchased' });
    expect(purchase.progress.drachmas).toBe(2);

    const beforeLoss = { ...purchase.progress, checkpoint: charonCheckpoint };
    const loss = loseOneThread(beforeLoss);
    expect(loss.ended).toBe(false);
    expect(loss.progress.threads).toBe(4);
    expect(loss.progress.drachmas).toBe(beforeLoss.drachmas);
    expect(loss.progress.cleared).toEqual(beforeLoss.cleared);
    expect(loss.progress.claimedLoot).toEqual(beforeLoss.claimedLoot);
    expect(loss.progress.purchases).toEqual(beforeLoss.purchases);
    expect(loseOneThread({ ...loss.progress, threads: 1 }).progress.threads).toBe(0);
    expect(loseOneThread({ ...loss.progress, threads: 1 }).ended).toBe(true);
    expect(markCheckpoint(progress, charonCheckpoint).checkpoint).toEqual(charonCheckpoint);
  });

  it('keeps each Charon offer atomic on insufficient funds and a full pack', () => {
    const progress = {...recordEncounterVictory(createFloorProgress(),floorEncounters[0]),drachmas:99};
    let full = createInventoryState();
    for(let i=0;i<30;i++) full=place(full,'ambrosia_flask',`filled-${i}`,i%6,Math.floor(i/6),1);
    for(const id of ['charon-bronze-aspis','charon-venom-fang','charon-ambrosia']) {
      expect(purchaseCharonOffer({...progress,drachmas:0},starter,id)).toEqual({ok:false,reason:'insufficient-drachmas'});
      expect(purchaseCharonOffer(progress,full,id)).toEqual({ok:false,reason:'no-room'});
    }
    expect(progress.drachmas).toBe(99);expect(progress.purchases).toEqual([]);expect(full.instances).toHaveLength(30);
  });

  it('derives loot choices only from explicitly marked equipped or carried enemy instances', () => {
    for (const encounter of floorEncounters) {
      const options = enemyLootOptions(encounter);
      expect(options.length).toBeGreaterThan(0);
      expect(new Set(options.map(option => option.sourceInstanceId)).size).toBe(options.length);
      for (const option of options) {
        const source = encounter.inventory.instances.find(item => item.instanceId === option.sourceInstanceId);
        expect(source).toBeDefined();
        expect(encounter.inventory.placements.some(placement => placement.instanceId === option.sourceInstanceId) || encounter.inventory.stagingIds.includes(option.sourceInstanceId)).toBe(true);
        expect(option.instance).toMatchObject({definitionId:source?.definitionId,tier:source?.tier});
        expect(option.instance.instanceId).not.toBe(source?.instanceId);
      }
      expect(encounter.excludedScriptRewards.length).toBeGreaterThan(0);
    }
    expect(enemyLootOptions(floorEncounters.find(enemy => enemy.id === 'south-gateward')!).map(option => option.definition.id)).toContain('venom_fang');
    expect(enemyLootOptions(floorEncounters.find(enemy => enemy.id === 'vault-plunderer')!).map(option => option.definition.id)).toContain('ambrosia_flask');
    expect(enemyLootOptions(floorEncounters[0]).find(option => option.definition.id === 'bronze_xiphos')?.instance.instanceId).toBe('north-xiphos');
    expect(floorEncounters.find(enemy => enemy.id === 'floor-guardian')?.excludedScriptRewards).toContain('The Bronze Seal is a floor-progression flag, not an item.');
  });

  it('commits exactly one loot item only after a valid R1A placement', () => {
    const encounter = floorEncounters.find(enemy => enemy.id === 'north-raider')!;
    const option = enemyLootOptions(encounter)[0];
    const progress = recordEncounterVictory(createFloorProgress(),encounter);
    expect(progress.drachmas).toBe(18);
    expect(progress.claimedLoot).toEqual([]);
    expect(placeEnemyLoot(createFloorProgress(),starter,encounter.id,option.sourceInstanceId,{x:0,y:0},0)).toMatchObject({ok:false,reason:'not-cleared'});
    expect(placeEnemyLoot(progress,starter,encounter.id,'scripted-xiphos',{x:0,y:0},0)).toMatchObject({ok:false,reason:'not-lootable'});

    let full = createInventoryState();
    for (let index=0;index<30;index++) {
      const placed = applyCommand(full,{type:'Place',instance:{instanceId:`full-${index}`,definitionId:'ambrosia_flask',tier:1},anchor:{x:index%6,y:Math.floor(index/6)},rotation:0},floorContent.inventoryRegistry,floorContent.inventoryRules);
      if (!placed.ok) throw new Error(placed.diagnostic);
      full = placed.state;
    }
    const fullPack = placeEnemyLoot(progress,full,encounter.id,option.sourceInstanceId,{x:0,y:0},0);
    expect(fullPack).toMatchObject({ok:false,reason:'invalid-placement'});
    expect(progress.claimedLoot).toEqual([]);
    const wrongFootprint = placeEnemyLoot(progress,starter,encounter.id,option.sourceInstanceId,{x:5,y:4},0);
    expect(wrongFootprint).toMatchObject({ok:false,reason:'invalid-placement'});
    expect(progress.claimedLoot).toEqual([]);

    const placed = placeEnemyLoot(progress,starter,encounter.id,option.sourceInstanceId,{x:0,y:0},0);
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    expect(placed.instance).toMatchObject({definitionId:option.instance.definitionId,tier:option.instance.tier});
    expect(placed.instance.instanceId).not.toBe(option.sourceInstanceId);
    expect(placed.board.instances.some(item => item.instanceId === placed.instance.instanceId)).toBe(true);
    expect(placed.progress.claimedLoot).toEqual([encounter.id]);
    expect(placeEnemyLoot(placed.progress,placed.board,encounter.id,option.sourceInstanceId,{x:3,y:0},0)).toMatchObject({ok:false,reason:'already-resolved'});

    const skipped = resolveEncounterLoot(progress,encounter.id);
    expect(skipped.claimedLoot).toEqual([encounter.id]);
    expect(resolveEncounterLoot(skipped,encounter.id)).toBe(skipped);
    expect(placeEnemyLoot(skipped,starter,encounter.id,option.sourceInstanceId,{x:0,y:0},0)).toMatchObject({ok:false,reason:'already-resolved'});
  });

  it('awards the guardian gate only after its actual victory', () => {
    const progress = createFloorProgress();
    expect(finishFloor(progress).complete).toBe(false);
    const guardian = floorEncounters.find(enemy => enemy.id === 'floor-guardian')!;
    expect(finishFloor(recordEncounterVictory(progress, guardian)).complete).toBe(true);
  });

  it('seals only unused branch entries on the map, never changing collision tiles', () => {
    expect(sealedForkCells()).toEqual([]);
    for (const [chosen,closedY] of [['south',4],['north',6]] as const) {
      expect(sealedForkCells(chosen)).toEqual([{x:3,y:closedY},{x:7,y:closedY}]);
      const progress = chooseFirstRoute(createFloorProgress(),chosen);
      for (const x of [3,7]) {
        expect(floorMap[closedY][x]).toBe(0);
        expect(firstRouteStep(progress,{x,y:5},{x,y:closedY})).toBe('blocked');
      }
    }
  });

  it('allows a lost ordinary encounter to be bypassed without another Thread, rewards or cache', () => {
    const south = floorEncounters.find(enemy=>enemy.id==='south-gateward')!;
    const start = {...chooseFirstRoute(createFloorProgress(),'south'),drachmas:24};
    const board = createFloorStartBoard('kopis');
    const battle = simulateFloorEncounter(board,maxHp,south.id);
    expect(battle.outcome).toMatchObject({type:'victory',winnerId:south.id});
    expect(bypassEncounter(start,south.id)).toBe(start);
    expect(recordEncounterDefeat(start,south,{...battle,outcome:{type:'draw'}}).progress).toBe(start);
    const lost = recordEncounterDefeat(start,south,battle).progress;
    expect(lost.threads).toBe(4);
    expect(canBypassEncounter(lost,south.id)).toBe(true);
    expect(bypassEncounter({...lost,threads:0},south.id).bypassedEncounters).toEqual([]);
    const passed = bypassEncounter(lost,south.id);
    expect(passed).toMatchObject({threads:4,drachmas:24,cleared:[],claimedLoot:[],bypassedEncounters:[south.id]});
    expect(encounterResolved(passed,south.id)).toBe(true);
    expect(bypassEncounter(passed,south.id)).toBe(passed);
    expect(recordEncounterVictory(passed,south)).toBe(passed);
    expect(collectFloorCache(passed,'south-cache')).toBe(passed);
    expect(resolveEncounterLoot(passed,south.id)).toBe(passed);
    expect(purchaseCharonOffer(passed,board).ok).toBe(true);
    expect(finishFloor(passed)).toBe(passed);
  });

  it('keeps the guardian mandatory and carries wounds into its actual simulation', () => {
    const guardian = floorEncounters.find(enemy=>enemy.id==='floor-guardian')!;
    const start = createFloorProgress();
    const board = createInventoryState();
    const first = simulateFloorEncounter(board,maxHp,guardian.id);
    expect(first.outcome).toMatchObject({type:'victory',winnerId:guardian.id});
    const hp = first.finalStates.find(actor=>actor.combatantId===guardian.id)!.hpMilli;
    expect(hp).toBeLessThan(guardian.hp);
    const lost = recordEncounterDefeat(start,guardian,first).progress;
    expect(encounterStartingHp(guardian,lost)).toBe(Math.max(1000,hp));
    expect(bypassEncounter(lost,guardian.id)).toBe(lost);
    expect(finishFloor(lost)).toBe(lost);
    const rematch = simulateFloorEncounter(board,maxHp,guardian.id,0,'hoplite',createHeroProgress('hoplite'),lost);
    const guardianHp = (result: typeof first) => result.finalStates.find(actor=>actor.combatantId===guardian.id)!.hpMilli;
    expect(guardianHp(rematch)).toBeLessThan(guardianHp(first));
    const weakenedAgain = recordEncounterDefeat(lost,guardian,rematch).progress;
    expect(encounterStartingHp(guardian,weakenedAgain)).toBeLessThan(encounterStartingHp(guardian,lost));
  });

  it('shows Thunderstone damage once while preserving its distinct Shock effect', () => {
    const definition = floorContent.inventoryRegistry.get('thunderstone')!;
    const tier = floorContent.getBattleItem('thunderstone')!.tiers[0];
    const tooltip = makeItemTooltipData(definition,tier,0);
    expect(tooltip.damage).toBe('5');
    expect(compactItemEffects(tier,tooltip.effects)).toEqual(['+1 shock']);
  });

  it('resolves floor battles through the deterministic R2B fixture simulator', () => {
    const first = simulateFloorEncounter(starter, maxHp, 'north-raider');
    const again = simulateFloorEncounter(starter, maxHp, 'north-raider');
    expect(first).toEqual(again);
    expect(first.events.some(event => event.type === 'activation')).toBe(true);
  });

  it('offers a fresh-run South kit that wins narrowly and a distinct safer-route kit', () => {
    expect(floorStartKits.map(kit => kit.id)).toEqual(['xiphos','aspis','kopis']);
    const safe = createFloorStartBoard('xiphos');
    const risk = createFloorStartBoard('aspis');
    expect(safe.placements.some(item => item.instanceId === 'start-xiphos')).toBe(true);
    expect(risk.placements.some(item => item.instanceId === 'start-aspis')).toBe(true);
    expect(createFloorStartBoard('kopis').placements).toEqual(starter.placements);
    const north = simulateFloorEncounter(safe,maxHp,'north-raider');
    const south = simulateFloorEncounter(risk,maxHp,'south-gateward');
    const nakedSouth = simulateFloorEncounter(createFloorStartBoard('kopis'),maxHp,'south-gateward');
    const northEncounter = floorEncounters.find(enemy => enemy.id === 'north-raider')!;
    const xiphosReward = enemyLootOptions(northEncounter).find(option => option.definition.id === 'bronze_xiphos')!;
    expect(xiphosReward.instance.tier).toBe(3);
    expect(xiphosReward.definition.name).toBe('Bronze Xiphos');
    expect(tierLabel(xiphosReward.instance.tier)).toBe('Tier III');
    expect(north.outcome).toEqual({type:'victory',winnerId:'hoplite'});
    expect(south.outcome).toEqual({type:'victory',winnerId:'hoplite'});
    const southernHp=south.finalStates.find(state => state.combatantId === 'hoplite')?.hpMilli ?? 0;
    expect(southernHp).toBeGreaterThan(0);
    expect(southernHp).toBeLessThan(10_000);
    expect(south.events.some(event => event.type === 'minotaurWarning')).toBe(true);
    expect(south.events.some(event => event.type === 'minotaurPulse')).toBe(true);
    expect(south.durationMs).toBe(8_000);
    const southEnd = [...south.events].reverse().find(event => event.type === 'battleEnd');
    const terminalLethalDamage = south.events.filter(event => event.type === 'damage' && event.timeMs === southEnd?.timeMs &&
      Number(event.data.hpAfterBatchMilli) === 0 && Number(event.data.effectiveHpDamageMilli) > 0);
    expect(terminalLethalDamage.length).toBeGreaterThan(0);
    expect(terminalLethalDamage.every(event => event.source && 'systemId' in event.source && event.source.systemId === 'minotaur-intervention')).toBe(true);
    expect(nakedSouth.outcome).toEqual({type:'victory',winnerId:'south-gateward'});
  });

  it('uses the announced Minotaur to resolve the former Gatekeeper draw deterministically', () => {
    const north = floorEncounters.find(enemy => enemy.id === 'north-raider')!;
    const vault = floorEncounters.find(enemy => enemy.id === 'vault-plunderer')!;
    const guardian = floorEncounters.find(enemy => enemy.id === 'floor-guardian')!;
    const xiphosAtTwoZero = place(starter,'bronze_xiphos','north-xiphos',2,0,3);
    expect(xiphosAtTwoZero.placements.some(item => item.instanceId === 'bronze_kopis' && item.anchor.x === 1 && item.anchor.y === 1)).toBe(true);
    const northResult = simulateFloorEncounter(xiphosAtTwoZero,maxHp,north.id);
    const vaultResult = simulateFloorEncounter(xiphosAtTwoZero,maxHp,vault.id);
    expect(northResult).toMatchObject({durationMs:2_300,outcome:{type:'victory',winnerId:'hoplite'}});
    expect(vaultResult).toMatchObject({durationMs:4_600,outcome:{type:'victory',winnerId:'hoplite'}});
    const noPhysicalBonus = { ...createHeroProgress('hoplite'), attributes: { ...createHeroProgress('hoplite').attributes, strength: 5 } };
    for (const attempt of [0, 1, 2]) {
      const result = simulateFloorEncounter(xiphosAtTwoZero,maxHp,guardian.id,attempt,'hoplite',noPhysicalBonus);
      expect(result).toMatchObject({durationMs:8_400,outcome:{type:'victory',winnerId:'hoplite',reason:'minotaur-relative-hp'}});
      expect(result.finalStates.map(state => state.hpMilli)).toEqual([0, 0]);
      expect(result.events.filter(event => event.type === 'minotaurPulse').map(event => event.timeMs)).toEqual([8_000]);
    }
  });
});
