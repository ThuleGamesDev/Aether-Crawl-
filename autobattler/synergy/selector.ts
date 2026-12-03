import { AFFINITIES, KINDS, type InventoryState } from '../inventory';
import {
  compareStableIds,
  hasOnly,
  isIdentifier,
  isRecord,
  type BattleSynergySelector,
} from '../content';
import type { ContentRegistry } from '../content/registry';
import type { ResolvedBattleItem } from '../content/model';
import { adjacentCells, keyOf } from '../inventory/geometry';
import { inspectState, markerCells } from '../inventory/state';

export type SelectorWorkConsumer = (units: number) => boolean;

export type SynergyTargetQueryResult =
  | Readonly<{ ok: true; value: readonly string[] }>
  | Readonly<{ ok: false; code: 'INVALID_INVENTORY' | 'INVALID_SELECTOR' | 'WORK_BUDGET_EXCEEDED'; diagnostic: string }>;

function sortWork(length: number): number {
  return length < 2 ? 0 : length * Math.ceil(Math.log2(length));
}

function transformedShapeWork(footprintLength: number, markerLength: number): number {
  return 16 * footprintLength + 5 * markerLength + sortWork(footprintLength) + sortWork(markerLength);
}

function consume(consumer: SelectorWorkConsumer | undefined, units: number): boolean {
  if (!consumer || units === 0) return true;
  return Number.isSafeInteger(units) && units > 0 ? consumer(units) : consumer(Number.MAX_SAFE_INTEGER);
}

function chargeInspectionWork(
  inventory: InventoryState,
  content: ContentRegistry,
  consumer?: SelectorWorkConsumer,
): boolean {
  const unlocked = Array.isArray(inventory.unlockedCells) ? inventory.unlockedCells.length : 0;
  const instances = Array.isArray(inventory.instances) ? inventory.instances : [];
  const placements = Array.isArray(inventory.placements) ? inventory.placements : [];
  const staging = Array.isArray(inventory.stagingIds) ? inventory.stagingIds.length : 0;
  // Charge before inspecting each collection. Geometry costs below cover the
  // repeated footprint validation and transforms performed for every placement.
  const base = 7 * unlocked + sortWork(unlocked) +
    8 * instances.length + sortWork(instances.length) +
    6 * placements.length + sortWork(placements.length) + 3 * staging + 1;
  if (!consume(consumer, base)) return false;
  const instanceById = new Map<string, { definitionId: string }>();
  let maxInstanceIdLength = 0;
  for (const instance of instances) {
    if (instance && typeof instance === 'object' && typeof instance.instanceId === 'string') {
      const instanceIdLength = instance.instanceId.length;
      const definitionIdLength = typeof instance.definitionId === 'string' ? instance.definitionId.length : 0;
      if (!consume(consumer, 3 * (instanceIdLength + definitionIdLength))) return false;
      maxInstanceIdLength = Math.max(maxInstanceIdLength, instanceIdLength);
      instanceById.set(instance.instanceId, instance);
    }
  }
  let maxPlacementIdLength = 0;
  for (const placement of placements) {
    const placementIdLength = placement && typeof placement === 'object' && typeof placement.instanceId === 'string'
      ? placement.instanceId.length
      : 0;
    if (!consume(consumer, 3 * placementIdLength)) return false;
    maxPlacementIdLength = Math.max(maxPlacementIdLength, placementIdLength);
    const instance = placement && typeof placement === 'object' && typeof placement.instanceId === 'string'
      ? instanceById.get(placement.instanceId)
      : undefined;
    if (instance && !consume(consumer, instance.definitionId.length)) return false;
    const definition = instance && content.getInventoryDefinition(instance.definitionId);
    if (!definition) continue;
    const markers = definition.synergyMarkers?.length ?? 0;
    if (!consume(consumer, 2 * transformedShapeWork(definition.footprint.length, markers))) return false;
  }
  if (!consume(consumer,
    sortWork(instances.length) * maxInstanceIdLength + sortWork(placements.length) * maxPlacementIdLength)) return false;
  if (Array.isArray(inventory.stagingIds)) {
    for (const id of inventory.stagingIds) {
      if (typeof id === 'string' && !consume(consumer, 2 * id.length)) return false;
    }
  }
  return true;
}

function workBudgetFailure(): SynergyTargetQueryResult {
  return { ok: false, code: 'WORK_BUDGET_EXCEEDED', diagnostic: 'The deterministic selector work budget was exceeded.' };
}

function isSelector(value: unknown): value is BattleSynergySelector {
  if (!isRecord(value) || !hasOnly(value, ['geometry', 'affinity', 'kind', 'definitionId'])) return false;
  if (value.geometry !== 'adjacent' && value.geometry !== 'marked' && value.geometry !== 'global') return false;
  if (value.affinity !== undefined && !AFFINITIES.includes(value.affinity as typeof AFFINITIES[number])) return false;
  if (value.kind !== undefined && !KINDS.includes(value.kind as typeof KINDS[number])) return false;
  if (value.definitionId !== undefined && !isIdentifier(value.definitionId)) return false;
  return true;
}

/**
 * Resolves a same-board spatial selector from the active listener item.
 * Geometry comes from the R1A inventory queries; filters are combined with AND.
 * Staged instances and the listener itself are never returned.
 */
export function resolveSynergyTargets(
  inventory: InventoryState,
  content: ContentRegistry,
  listenerInstanceId: string,
  selector: BattleSynergySelector,
  consumeWork?: SelectorWorkConsumer,
): SynergyTargetQueryResult {
  const listenerIdLength = typeof listenerInstanceId === 'string' ? listenerInstanceId.length : 0;
  const selectorDefinitionIdLength = selector && typeof selector === 'object' &&
    typeof (selector as { definitionId?: unknown }).definitionId === 'string'
    ? (selector as { definitionId: string }).definitionId.length
    : 0;
  if (!consume(consumeWork, listenerIdLength + selectorDefinitionIdLength + 1)) return workBudgetFailure();
  if (!isIdentifier(listenerInstanceId) || !isSelector(selector)) {
    return { ok: false, code: 'INVALID_SELECTOR', diagnostic: 'A selector requires an active listener ID and supported geometry/filter fields.' };
  }
  if (selector.definitionId !== undefined && !content.getInventoryDefinition(selector.definitionId)) {
    return { ok: false, code: 'INVALID_SELECTOR', diagnostic: 'The selector references an unknown inventory definition.' };
  }

  if (!chargeInspectionWork(inventory, content, consumeWork)) return workBudgetFailure();

  const inspected = inspectState(inventory, content.inventoryRegistry, content.inventoryRules);
  if (!inspected.ok) {
    return { ok: false, code: 'INVALID_INVENTORY', diagnostic: inspected.diagnostic };
  }
  const listener = inspected.value.instances.get(listenerInstanceId);
  if (!listener) {
    return { ok: false, code: 'INVALID_INVENTORY', diagnostic: 'The selector listener instance is not present on its inventory board.' };
  }
  // A listener in staging is inert and therefore has no spatial targets.
  if (!inspected.value.placements.has(listenerInstanceId)) return { ok: true, value: [] };

  if (!consume(consumeWork, inspected.value.placements.size)) return workBudgetFailure();
  const placedIds = [...inspected.value.placements.keys()];
  const placedIdCharacters = placedIds.reduce((sum, id) => sum + id.length, 0);
  if (!consume(consumeWork, placedIdCharacters * 2 + listenerInstanceId.length * placedIds.length)) {
    return workBudgetFailure();
  }

  let candidates: readonly string[];
  if (selector.geometry === 'adjacent') {
    const cells = inspected.value.cellsById.get(listenerInstanceId)!;
    if (!consume(consumeWork, 24 * cells.length)) return workBudgetFailure();
    const ids = new Set<string>();
    for (const point of cells.flatMap(adjacentCells)) {
      const target = inspected.value.occupancy.get(keyOf(point));
      if (target !== undefined && target !== listenerInstanceId) ids.add(target);
    }
    candidates = [...ids];
  } else if (selector.geometry === 'marked') {
    const instance = inspected.value.instances.get(listenerInstanceId)!;
    const definition = content.getInventoryDefinition(instance.definitionId)!;
    if (!consume(consumeWork, transformedShapeWork(definition.footprint.length, definition.synergyMarkers?.length ?? 0))) {
      return workBudgetFailure();
    }
    const markers = markerCells(inspected.value.placements.get(listenerInstanceId)!, instance, content.inventoryRegistry);
    if (!markers.ok) return { ok: false, code: 'INVALID_INVENTORY', diagnostic: markers.diagnostic };
    const ids = new Set<string>();
    for (const point of markers.value) {
      const target = inspected.value.occupancy.get(keyOf(point));
      if (target !== undefined && target !== listenerInstanceId) ids.add(target);
    }
    candidates = [...ids];
  } else {
    candidates = placedIds.filter(instanceId => instanceId !== listenerInstanceId);
  }

  if (!consume(consumeWork, 5 * candidates.length)) return workBudgetFailure();
  const candidateIds = candidates;
  let candidateIdCharacters = 0;
  let maxCandidateIdLength = 0;
  for (const id of candidateIds) {
    candidateIdCharacters += id.length;
    maxCandidateIdLength = Math.max(maxCandidateIdLength, id.length);
  }
  if (!consume(consumeWork, candidateIdCharacters * 2 + sortWork(candidates.length) * maxCandidateIdLength)) {
    return workBudgetFailure();
  }
  let definitionIdCharacters = 0;
  for (const id of candidates) {
    const instance = inspected.value.instances.get(id);
    if (instance) definitionIdCharacters += instance.definitionId.length;
  }
  if (selector.definitionId !== undefined) definitionIdCharacters += selector.definitionId.length * candidates.length;
  if (!consume(consumeWork, definitionIdCharacters * 2)) return workBudgetFailure();

  const matches = candidates.filter(instanceId => {
    if (instanceId === listenerInstanceId) return false;
    const instance = inspected.value.instances.get(instanceId);
    const definition = instance && content.getInventoryDefinition(instance.definitionId);
    if (!definition) return false;
    return (selector.affinity === undefined || definition.affinities.includes(selector.affinity)) &&
      (selector.kind === undefined || definition.kind === selector.kind) &&
      (selector.definitionId === undefined || definition.id === selector.definitionId);
  }).sort(compareStableIds);

  return { ok: true, value: Object.freeze(matches) };
}

/** Resolves the exact targets runtime can activate, including the firstMatch rule. */
export function resolveExtraActivationTargets(
  inventory: InventoryState,
  content: ContentRegistry,
  listenerInstanceId: string,
  selector: BattleSynergySelector,
  select: 'firstMatch' | 'eachMatch',
  activeItems: readonly ResolvedBattleItem[],
  consumeWork?: SelectorWorkConsumer,
): SynergyTargetQueryResult {
  const resolved = resolveSynergyTargets(inventory, content, listenerInstanceId, selector, consumeWork);
  if (!resolved.ok) return resolved;
  if (!consume(consumeWork, activeItems.length + resolved.value.length)) return workBudgetFailure();
  const activeItemIdCharacters = activeItems.reduce((sum, item) => sum + item.instanceId.length, 0);
  const targetIdCharacters = resolved.value.reduce((sum, id) => sum + id.length, 0);
  if (!consume(consumeWork, activeItemIdCharacters + 2 * targetIdCharacters +
    listenerInstanceId.length * resolved.value.length)) return workBudgetFailure();
  const activeById = new Map(activeItems.map(item => [item.instanceId, item]));
  const eligible: string[] = [];
  for (const instanceId of resolved.value) {
    const item = activeById.get(instanceId);
    if (!item || item.instanceId === listenerInstanceId || item.cooldownMs === undefined) continue;
    if (!consume(consumeWork, item.effects.length)) return workBudgetFailure();
    if (item.effects.some(effect => effect.trigger === 'onActivate')) eligible.push(instanceId);
  }
  return { ok: true, value: Object.freeze(select === 'firstMatch' ? eligible.slice(0, 1) : eligible) };
}
