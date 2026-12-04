import { applyCommand, validateInventoryState, type CommandResult, type InventoryState } from '../inventory';
import { floorContent } from './play04';

export type FusionPair = Readonly<{
  keepId: string;
  consumeId: string;
  definitionId: string;
  inputTier: number;
  outputTier: number;
}>;

function nextTier(definitionId: string, tier: number): number | undefined {
  const next = tier + 1;
  return next <= floorContent.inventoryRules.maxTier &&
    floorContent.getBattleItem(definitionId)?.tiers.some(record=>record.tier===next) ? next : undefined;
}

export function listFusionPairs(state: InventoryState): readonly FusionPair[] {
  const placed = new Set(state.placements.map(location=>location.instanceId));
  const groups = new Map<string,typeof state.instances[number][]>();
  for (const item of state.instances) {
    if (item.enchantments?.length || nextTier(item.definitionId,item.tier) === undefined) continue;
    const key = JSON.stringify([item.definitionId,item.tier]);
    const options = groups.get(key);
    if (options) options.push(item); else groups.set(key,[item]);
  }
  return [...groups.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).flatMap(([,items])=>{
    if (items.length < 2) return [];
    const [keep,consume] = items.sort((a,b)=>Number(placed.has(b.instanceId))-Number(placed.has(a.instanceId)) ||
      (a.instanceId<b.instanceId?-1:a.instanceId>b.instanceId?1:0));
    return [{keepId:keep.instanceId,consumeId:consume.instanceId,definitionId:keep.definitionId,inputTier:keep.tier,outputTier:keep.tier+1}];
  });
}

/** A free, atomic fuse at the Forge. The surviving item keeps its placement or staging position. */
export function fuseAtForge(state: InventoryState, keepId: string, consumeId: string): CommandResult {
  const reject = (diagnostic: string): CommandResult=>({ok:false,code:'INVALID_COMMAND',diagnostic,state});
  if (keepId===consumeId) return reject('Choose two different copies.');
  const keep = state.instances.find(item=>item.instanceId===keepId);
  const consume = state.instances.find(item=>item.instanceId===consumeId);
  if (!keep || !consume) return reject('Both copies must still be in the pack or staging.');
  if (keep.definitionId!==consume.definitionId || keep.tier!==consume.tier) return reject('The items and their tiers must match.');
  if (keep.enchantments?.length || consume.enchantments?.length) return reject('Enchanted items cannot be fused.');
  const outputTier = nextTier(keep.definitionId,keep.tier);
  if (outputTier===undefined) return reject('No higher tier is available for this item.');
  const { inventoryRegistry, inventoryRules } = floorContent;
  const removed = applyCommand(state,{type:'Remove',instanceId:consumeId},inventoryRegistry,inventoryRules);
  if (!removed.ok) return {...removed,state};
  const proposed = {...removed.state,instances:removed.state.instances.map(item=>item.instanceId===keepId?{...item,tier:outputTier}:item)};
  const validated = validateInventoryState(proposed,inventoryRegistry,inventoryRules);
  return validated.ok ? {ok:true,state:validated.value} : {...validated,state};
}
