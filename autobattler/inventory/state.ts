import { compareCells, keyOf, isCell, occupiedCells, transformMarkers, translateCells, validateFootprint } from './geometry';
import {
  DEFAULT_INVENTORY_RULES, INVENTORY_SCHEMA_VERSION, compareIds, failure, hasOnly, isId, isInteger,
  isRecord, isRotation, success, type Cell, type InventoryRules, type InventoryState,
  type ItemInstance, type Placement, type Result,
} from './model';
import type { InventoryRegistry } from './registry';

export function validateInstance(value: unknown, registry: InventoryRegistry, rules: InventoryRules): Result<ItemInstance> {
  if (!isRecord(value) || !hasOnly(value, ['instanceId', 'definitionId', 'tier', 'enchantments']) ||
      !isId(value.instanceId) || !isId(value.definitionId) || !isInteger(value.tier) ||
      value.tier < 1 || value.tier > rules.maxTier ||
      (value.enchantments !== undefined && (!Array.isArray(value.enchantments) || value.enchantments.length !== 0))) {
    return failure('INVALID_INSTANCE', 'Expected stable IDs, a tier within the rules, and optional empty enchantments.');
  }
  if (!registry.get(value.definitionId)) return failure('UNKNOWN_DEFINITION', 'Unknown definition ' + value.definitionId + '.');
  return success({
    instanceId: value.instanceId, definitionId: value.definitionId, tier: value.tier,
    ...(value.enchantments !== undefined && { enchantments: [] }),
  });
}

export function markerCells(placement: Placement, instance: ItemInstance, registry: InventoryRegistry): Result<readonly Cell[]> {
  const definition = registry.get(instance.definitionId)!;
  const markers = transformMarkers(definition.footprint, definition.synergyMarkers, placement.rotation);
  return markers.ok ? translateCells(markers.value, placement.anchor) : markers;
}

export function inspectState(input: unknown, registry: InventoryRegistry, rules: InventoryRules) {
  if (!isInteger(rules?.stagingCapacity) || rules.stagingCapacity < 0 ||
      !isInteger(rules.maxTier) || rules.maxTier < 1) {
    return failure('INVALID_RULES', 'Expected nonnegative staging capacity and positive maximum tier.');
  }
  if (!isRecord(input)) return failure('INVALID_STATE', 'Expected an inventory object.');
  if (input.schemaVersion !== INVENTORY_SCHEMA_VERSION) return failure('UNSUPPORTED_VERSION', 'Expected inventory schema version 1.');
  if (!hasOnly(input, ['schemaVersion', 'unlockedCells', 'placements', 'instances', 'stagingIds']) ||
      !Array.isArray(input.placements) || !Array.isArray(input.instances) || !Array.isArray(input.stagingIds)) {
    return failure('INVALID_STATE', 'Expected schema version, board cells, placements, instances and staging IDs.');
  }
  if (!Array.isArray(input.unlockedCells) || !input.unlockedCells.length) {
    return failure('INVALID_BOARD', 'Expected at least one unlocked board cell.');
  }
  const board = validateFootprint(input.unlockedCells);
  if (!board.ok) return board;
  const unlocked = new Set(board.value.map(keyOf));
  const instances = new Map<string, ItemInstance>();
  for (const entry of input.instances) {
    const instance = validateInstance(entry, registry, rules);
    if (!instance.ok) return instance;
    const id = instance.value.instanceId;
    if (instances.has(id)) return failure('DUPLICATE_INSTANCE', 'Repeated instance ' + id + '.');
    instances.set(id, instance.value);
  }

  const placements = new Map<string, Placement>();
  const occupancy = new Map<string, string>();
  const cellsById = new Map<string, readonly Cell[]>();
  for (const entry of input.placements) {
    if (!isRecord(entry) || !hasOnly(entry, ['instanceId', 'rotation', 'anchor']) || !isId(entry.instanceId)) {
      return failure('INVALID_PLACEMENT', 'Expected a placement with an instance ID, rotation and anchor.');
    }
    const { instanceId, rotation, anchor } = entry;
    if (!isRotation(rotation)) return failure('INVALID_ROTATION', 'Rotation must be 0, 1, 2 or 3.');
    if (!isCell(anchor)) return failure('INVALID_COORDINATE', 'Anchor requires safe integer x and y.');
    const instance = instances.get(instanceId);
    if (!instance) return failure('UNKNOWN_INSTANCE', 'Unknown instance ' + instanceId + '.');
    if (placements.has(instanceId)) return failure('DUPLICATE_LOCATION', 'Repeated placement for ' + instanceId + '.');
    const placement = { instanceId, anchor: { x: anchor.x || 0, y: anchor.y || 0 }, rotation: rotation || 0 } as const;
    const shape = registry.get(instance.definitionId)!.footprint;
    const cells = occupiedCells(shape, anchor, rotation);
    if (!cells.ok) return cells;
    for (const point of cells.value) {
      const key = keyOf(point);
      if (!unlocked.has(key)) return failure('LOCKED_CELL', 'Cell ' + key + ' is outside the unlocked board.');
      if (occupancy.has(key)) return failure('OVERLAP', 'Multiple placements occupy cell ' + key + '.');
      occupancy.set(key, instanceId);
    }
    const markers = markerCells(placement, instance, registry);
    if (!markers.ok) return markers;
    placements.set(instanceId, placement);
    cellsById.set(instanceId, cells.value);
  }

  if (input.stagingIds.length > rules.stagingCapacity) return failure('STAGING_FULL', 'Staging capacity exceeded.');
  const staged = new Set<string>();
  for (const id of input.stagingIds) {
    if (!isId(id) || !instances.has(id)) return failure('UNKNOWN_INSTANCE', 'Staging references an unknown instance.');
    if (staged.has(id) || placements.has(id)) return failure('DUPLICATE_LOCATION', 'Multiple locations for ' + id + '.');
    staged.add(id);
  }
  if (placements.size + staged.size !== instances.size) {
    return failure('ORPHAN_INSTANCE', 'Every instance must be placed or staged.');
  }

  const state: InventoryState = {
    schemaVersion: INVENTORY_SCHEMA_VERSION,
    unlockedCells: [...board.value].sort(compareCells),
    placements: [...placements.values()].sort((a, b) => compareIds(a.instanceId, b.instanceId)),
    instances: [...instances.values()].sort((a, b) => compareIds(a.instanceId, b.instanceId)),
    stagingIds: [...staged],
  };
  return { ok: true as const, value: { state, unlocked, occupancy, cellsById, instances, placements } };
}

export function validateInventoryState(input: unknown, registry: InventoryRegistry, rules: InventoryRules = DEFAULT_INVENTORY_RULES): Result<InventoryState> {
  const result = inspectState(input, registry, rules);
  return result.ok ? success(result.value.state) : result;
}
