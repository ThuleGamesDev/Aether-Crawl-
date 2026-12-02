import { adjacentCells, keyOf } from './geometry';
import {
  DEFAULT_INVENTORY_RULES, compareIds, failure, success,
  type Cell, type InventoryRules, type InventoryState, type Result,
} from './model';
import type { InventoryRegistry } from './registry';
import { inspectState, markerCells } from './state';

type QueryMode = 'adjacent' | 'marked';
function targets(
  mode: QueryMode, state: InventoryState, instanceId: string, registry: InventoryRegistry, rules: InventoryRules,
): Result<readonly string[]> {
  const result = inspectState(state, registry, rules);
  if (!result.ok) return result;
  const { occupancy, cellsById, instances, placements } = result.value;
  const instance = instances.get(instanceId);
  if (!instance) return failure('UNKNOWN_INSTANCE', 'Unknown instance ' + instanceId + '.');
  const placement = placements.get(instanceId);
  if (!placement) return success([]);

  let cells: readonly Cell[];
  if (mode === 'marked') {
    const markers = markerCells(placement, instance, registry);
    if (!markers.ok) return markers;
    cells = markers.value;
  } else {
    cells = cellsById.get(instanceId)!.flatMap(adjacentCells);
  }

  const ids = new Set<string>();
  for (const point of cells) {
    const target = occupancy.get(keyOf(point));
    if (target !== undefined && target !== instanceId) ids.add(target);
  }
  return success([...ids].sort(compareIds));
}

export function adjacentItemIds(
  state: InventoryState, instanceId: string, registry: InventoryRegistry, rules: InventoryRules = DEFAULT_INVENTORY_RULES,
): Result<readonly string[]> {
  return targets('adjacent', state, instanceId, registry, rules);
}

export function markedItemIds(
  state: InventoryState, instanceId: string, registry: InventoryRegistry, rules: InventoryRules = DEFAULT_INVENTORY_RULES,
): Result<readonly string[]> {
  return targets('marked', state, instanceId, registry, rules);
}

export function markerBoardCells(
  state: InventoryState, instanceId: string, registry: InventoryRegistry, rules: InventoryRules = DEFAULT_INVENTORY_RULES,
): Result<readonly Cell[]> {
  const result = inspectState(state, registry, rules);
  if (!result.ok) return result;
  const { unlocked, instances, placements } = result.value;
  const instance = instances.get(instanceId);
  if (!instance) return failure('UNKNOWN_INSTANCE', 'Unknown instance ' + instanceId + '.');
  const placement = placements.get(instanceId);
  if (!placement) return success([]);
  const markers = markerCells(placement, instance, registry);
  return markers.ok ? success(markers.value.filter(point => unlocked.has(keyOf(point)))) : markers;
}
