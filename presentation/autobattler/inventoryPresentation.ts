import {
  DEFAULT_BOARD_SIZE,
  markerBoardCells,
  occupiedCells,
  rotateFootprint,
  transformMarkers,
  type Cell,
  type InventoryItemDefinition,
  type InventoryRegistry,
  type InventoryState,
  type Placement,
  type Rotation,
  type ItemInstance,
} from '../../autobattler/inventory';

export interface BoardItemView {
  readonly instance: ItemInstance;
  readonly definition: InventoryItemDefinition;
  readonly placement: Placement;
  readonly occupiedCells: readonly Cell[];
  readonly markerCells: readonly Cell[];
}

export interface InventoryBoardView {
  readonly width: number;
  readonly height: number;
  readonly unlockedCells: ReadonlySet<string>;
  readonly itemCells: ReadonlyMap<string, string>;
  readonly markerOwners: ReadonlyMap<string, readonly string[]>;
  readonly items: readonly BoardItemView[];
  readonly stagedItems: readonly ItemInstance[];
}

export const boardCellKey = (cell: Cell): string => `${cell.x},${cell.y}`;

export function makeInventoryBoardView(
  state: InventoryState,
  registry: InventoryRegistry,
  width = DEFAULT_BOARD_SIZE.width,
  height = DEFAULT_BOARD_SIZE.height,
): InventoryBoardView {
  const instanceById = new Map(state.instances.map(instance => [instance.instanceId, instance]));
  const itemCells = new Map<string, string>();
  const markerOwners = new Map<string, string[]>();
  const items = state.placements.map(placement => {
    const instance = instanceById.get(placement.instanceId);
    const definition = instance && registry.get(instance.definitionId);
    if (!instance || !definition) throw new Error(`Inventory placement ${placement.instanceId} is missing fixture content.`);
    const occupied = occupiedCells(definition.footprint, placement.anchor, placement.rotation);
    if (!occupied.ok) throw new Error(`${occupied.code}: ${occupied.diagnostic}`);
    const markers = markerBoardCells(state, instance.instanceId, registry);
    if (!markers.ok) throw new Error(`${markers.code}: ${markers.diagnostic}`);
    occupied.value.forEach(cell => itemCells.set(boardCellKey(cell), instance.instanceId));
    markers.value.forEach(cell => markerOwners.set(boardCellKey(cell), [...(markerOwners.get(boardCellKey(cell)) ?? []), instance.instanceId]));
    return { instance, definition, placement, occupiedCells: occupied.value, markerCells: markers.value };
  });
  const stagedItems = state.stagingIds.map(id => {
    const instance = instanceById.get(id);
    if (!instance) throw new Error(`Staging item ${id} is missing from inventory state.`);
    return instance;
  });
  return {
    width,
    height,
    unlockedCells: new Set(state.unlockedCells.map(boardCellKey)),
    itemCells,
    markerOwners,
    items,
    stagedItems,
  };
}

export interface FootprintPreview {
  readonly cells: readonly Cell[];
  readonly markers: readonly Cell[];
  readonly width: number;
  readonly height: number;
  readonly offsetX: number;
  readonly offsetY: number;
}

export function makeFootprintPreview(definition: InventoryItemDefinition, rotation: Rotation): FootprintPreview {
  const rotated = rotateFootprint(definition.footprint, rotation);
  const markers = transformMarkers(definition.footprint, definition.synergyMarkers, rotation);
  if (!rotated.ok) throw new Error(`${rotated.code}: ${rotated.diagnostic}`);
  if (!markers.ok) throw new Error(`${markers.code}: ${markers.diagnostic}`);
  const all = [...rotated.value, ...markers.value];
  const minX = Math.min(...all.map(cell => cell.x));
  const maxX = Math.max(...all.map(cell => cell.x));
  const minY = Math.min(...all.map(cell => cell.y));
  const maxY = Math.max(...all.map(cell => cell.y));
  return {
    cells: rotated.value,
    markers: markers.value,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    offsetX: -minX,
    offsetY: -minY,
  };
}

export function tooltipRotation(placement: Placement | undefined): Rotation {
  return placement?.rotation ?? 0;
}
