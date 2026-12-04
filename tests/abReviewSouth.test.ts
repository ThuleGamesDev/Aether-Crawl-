import {it,expect} from 'vitest';
import { applyCommand } from '../autobattler/inventory';
import { floorContent, createFloorProgress, createFloorStartBoard, floorEncounters, enemyLootOptions, collectFloorCache, purchaseCharonOffer, recordEncounterVictory, simulateFloorEncounter } from '../autobattler/run/play04';
import { awardResolvedBattleXp, createHeroProgress, deriveExpeditionStats } from '../autobattler/run/heroProgression';
it.each([['stormcaller','storm-wind-bell'],['pyromancer','fire-kopis']] as const)('South route with %s', (hero,kit) => {
  let pack=createFloorStartBoard(kit,hero);
  let progress=createHeroProgress(hero);
  let floor=createFloorProgress();
  for (const [index,enemy] of ['south-gateward','vault-plunderer','floor-guardian'].entries()) {
    const result=simulateFloorEncounter(pack,deriveExpeditionStats(progress,floorContent.ruleset).maxHpMilli,enemy,0,hero,progress);
    const outcome=result.outcome;
    expect(outcome).toMatchObject({type:'victory',winnerId:hero});
    progress=awardResolvedBattleXp(progress,enemy,outcome).progress;
    if (index===0) {
      const match=floorEncounters.find(e=>e.id===enemy)!;
      const loot=enemyLootOptions(match).find(x=>x.definition.id==='venom_fang')!;
      let placed;
      for(let y=0;y<5&&!placed;y++) for(let x=0;x<6&&!placed;x++) {
        const p=applyCommand(pack,{type:'Place',instance:loot.instance,anchor:{x,y},rotation:0},floorContent.inventoryRegistry,floorContent.inventoryRules);
        if (p.ok) placed=p.state;
      }
      expect(placed).toBeDefined();pack=placed!;
      floor=collectFloorCache(recordEncounterVictory(floor,match),'south-cache');
      const purchase=purchaseCharonOffer(floor,pack,'charon-bronze-aspis');
      expect(purchase.ok).toBe(true); if(purchase.ok)pack=purchase.board;
    }
  }
});
