import { describe, expect, it } from 'vitest';
import { applyCommand, createInventoryState, type InventoryCommand, type InventoryState } from '../autobattler/inventory';
import { fuseAtForge, listFusionPairs } from '../autobattler/run/expeditionFusion';
import {
  charonCheckpoint, chooseFirstRoute, createFloorProgress, firstRouteStep, floorContent,
  floorStart, isForgeInReach, markCheckpoint,
} from '../autobattler/run/play04';

function change(board: InventoryState, command: InventoryCommand): InventoryState {
  const result = applyCommand(board,command,floorContent.inventoryRegistry,floorContent.inventoryRules);
  if (!result.ok) throw new Error(result.diagnostic);
  return result.state;
}
function makeCopies(tier = 1): InventoryState {
  let board = change(createInventoryState(),{type:'Place',instance:{instanceId:'z-kept',definitionId:'bronze_kopis',tier},anchor:{x:1,y:2},rotation:1});
  board = change(board,{type:'Place',instance:{instanceId:'a-spare',definitionId:'bronze_kopis',tier},anchor:{x:4,y:0},rotation:0});
  return board;
}

describe('Olympian Forge',()=>{
  it('can reopen at Charon’s stop while the dungeon route remains forward-only',()=>{
    const crossing={x:9,y:5};
    for (const route of ['north','south'] as const) {
      const progress=markCheckpoint(chooseFirstRoute(createFloorProgress(),route),charonCheckpoint);
      expect(firstRouteStep(progress,charonCheckpoint,crossing)).toBe('allowed');
      expect(firstRouteStep(progress,crossing,charonCheckpoint)).toBe('blocked');
      expect(firstRouteStep(progress,charonCheckpoint,{x:7,y:5})).toBe('blocked');
      expect(firstRouteStep(progress,crossing,{x:9,y:4})).toBe('blocked');
      expect(firstRouteStep(progress,crossing,{x:10,y:5})).toBe('allowed');
    }
    expect(isForgeInReach(charonCheckpoint)).toBe(true);
    expect(isForgeInReach(crossing)).toBe(true);
    for (const cell of [floorStart,{x:7,y:5},{x:9,y:4},{x:10,y:4},{x:10,y:5},{x:12,y:5}]) {
      expect(isForgeInReach(cell)).toBe(false);
    }
  });

  it('lists one stable match and prefers keeping the placed, rotated item over staging',()=>{
    const board=change(makeCopies(),{type:'Board-to-Staging',instanceId:'a-spare'});
    expect(listFusionPairs(board)).toEqual([{keepId:'z-kept',consumeId:'a-spare',definitionId:'bronze_kopis',inputTier:1,outputTier:2}]);
    const original=JSON.stringify(board);
    const fused=fuseAtForge(board,'z-kept','a-spare');
    expect(fused.ok).toBe(true);
    if(!fused.ok)throw new Error(fused.diagnostic);
    expect(fused.state.instances).toEqual([{instanceId:'z-kept',definitionId:'bronze_kopis',tier:2}]);
    expect(fused.state.placements).toEqual(board.placements);
    expect(fused.state.stagingIds).toEqual([]);
    expect(JSON.stringify(board)).toBe(original);
    expect(fuseAtForge(fused.state,'z-kept','a-spare')).toMatchObject({ok:false,state:fused.state});
  });

  it('also works with two staged copies and never changes the kept location',()=>{
    let board=change(makeCopies(),{type:'Board-to-Staging',instanceId:'a-spare'});
    board=change(board,{type:'Board-to-Staging',instanceId:'z-kept'});
    expect(listFusionPairs(board)[0]?.keepId).toBe('a-spare');
    const result=fuseAtForge(board,'a-spare','z-kept');
    expect(result).toMatchObject({ok:true,state:{stagingIds:['a-spare'],placements:[],instances:[{instanceId:'a-spare',tier:2}]}});
  });

  it('rejects attempts with wrong ingredients or max tiers without spending anything',()=>{
    const board=makeCopies();
    const wrongTier={...board,instances:board.instances.map(i=>i.instanceId==='a-spare'?{...i,tier:2}:i)};
    const wrongItem={...board,instances:board.instances.map(i=>i.instanceId==='a-spare'?{...i,definitionId:'ember_wand'}:i)};
    const maxed=makeCopies(5);
    const enchanted={...board,instances:board.instances.map(i=>i.instanceId==='a-spare'?{...i,enchantments:[{id:'mythic'}]}:i)} as unknown as InventoryState;
    for(const input of [wrongTier,wrongItem,maxed,enchanted]){
      expect(listFusionPairs(input)).toEqual([]);
      const failed=fuseAtForge(input,'z-kept','a-spare');
      expect(failed.ok).toBe(false);
      if(!failed.ok) expect(failed.state).toBe(input);
    }
    const same=fuseAtForge(board,'a-spare','a-spare');
    expect(same.ok).toBe(false);
    if(!same.ok) expect(same.state).toBe(board);
  });
});
