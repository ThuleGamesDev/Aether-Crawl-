export { AFFINITIES, KINDS, RARITIES, INVENTORY_SCHEMA_VERSION, DEFAULT_INVENTORY_RULES, DEFAULT_BOARD_SIZE, createInventoryState } from './model';
export type {
  Cell, Rotation, InventoryItemDefinition, ItemInstance, Placement, InventoryState, InventoryRules,
  InventoryCommand, CommandResult, ErrorCode, Result,
} from './model';
export { InventoryRegistry } from './registry';
export { normalizeFootprint, validateFootprint, rotateFootprint, transformMarkers, occupiedCells } from './geometry';
export { applyCommand, previewCommand } from './commands';
export { adjacentItemIds, markedItemIds, markerBoardCells } from './queries';
export { validateInventoryState } from './state';
export { serializeInventory, parseInventory } from './persistence';
