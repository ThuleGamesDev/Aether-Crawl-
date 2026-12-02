export const AFFINITIES = ['storm', 'fire', 'earth', 'water', 'nature', 'spirit', 'light', 'war'] as const;
export const KINDS = ['weapon', 'shield', 'armor', 'relic', 'consumable', 'charm', 'catalyst', 'spell'] as const;
export const RARITIES = ['common', 'uncommon', 'rare', 'epic', 'mythic'] as const;

export const INVENTORY_SCHEMA_VERSION = 1;
export const DEFAULT_INVENTORY_RULES = Object.freeze({ stagingCapacity: 4, maxTier: 5 });
export const DEFAULT_BOARD_SIZE = Object.freeze({ width: 6, height: 5 });
export type InventoryRules = Readonly<{ stagingCapacity: number; maxTier: number }>;
export type Cell = Readonly<{ x: number; y: number }>;
export type Rotation = 0 | 1 | 2 | 3;
export interface InventoryItemDefinition {
  readonly id: string;
  readonly name: string;
  readonly kind: typeof KINDS[number];
  readonly rarity: typeof RARITIES[number];
  readonly affinities: readonly typeof AFFINITIES[number][];
  readonly footprint: readonly Cell[];
  readonly synergyMarkers?: readonly Cell[];
  readonly iconAssetId?: string;
}
export interface ItemInstance {
  readonly instanceId: string;
  readonly definitionId: string;
  readonly tier: number;
  readonly enchantments?: readonly never[];
}
export interface Placement {
  readonly instanceId: string;
  readonly anchor: Cell;
  readonly rotation: Rotation;
}
export interface InventoryState {
  readonly schemaVersion: 1;
  readonly unlockedCells: readonly Cell[];
  readonly placements: readonly Placement[];
  readonly instances: readonly ItemInstance[];
  readonly stagingIds: readonly string[];
}
export type InventoryCommand =
  | { type: 'Place'; instance: ItemInstance; anchor: Cell; rotation: Rotation }
  | { type: 'Move'; instanceId: string; anchor: Cell }
  | { type: 'Rotate'; instanceId: string; rotation: Rotation }
  | { type: 'Remove'; instanceId: string }
  | { type: 'Swap'; firstId: string; secondId: string }
  | { type: 'Board-to-Staging'; instanceId: string }
  | { type: 'Staging-to-Board'; instanceId: string; anchor: Cell; rotation: Rotation };

export type ErrorCode =
  | 'INVALID_COORDINATE' | 'COORDINATE_OVERFLOW' | 'EMPTY_FOOTPRINT' | 'DUPLICATE_CELL'
  | 'DISCONNECTED_CELLS' | 'INVALID_ROTATION' | 'INVALID_DEFINITION' | 'DUPLICATE_DEFINITION'
  | 'INVALID_AFFINITY' | 'INVALID_RULES' | 'INVALID_STATE' | 'UNSUPPORTED_VERSION'
  | 'INVALID_BOARD' | 'INVALID_INSTANCE' | 'DUPLICATE_INSTANCE' | 'UNKNOWN_DEFINITION'
  | 'UNKNOWN_INSTANCE' | 'DUPLICATE_LOCATION' | 'ORPHAN_INSTANCE' | 'INVALID_PLACEMENT'
  | 'LOCKED_CELL' | 'OVERLAP' | 'STAGING_FULL' | 'INVALID_COMMAND' | 'WRONG_LOCATION' | 'INVALID_JSON';

export type Failure = { ok: false; code: ErrorCode; diagnostic: string };
export type Result<T> = { ok: true; value: T } | Failure;
export type CommandResult = { ok: true; state: InventoryState } | (Failure & { state: InventoryState });
export const success = <T>(value: T): Result<T> => ({ ok: true, value });
export const failure = (code: ErrorCode, diagnostic: string): Failure => ({ ok: false, code, diagnostic });

export function createInventoryState(): InventoryState {
  const { width, height } = DEFAULT_BOARD_SIZE;
  const unlockedCells = Array.from({ length: width * height }, (_, i) => ({
    x: i % width, y: Math.floor(i / width),
  }));
  return { schemaVersion: INVENTORY_SCHEMA_VERSION, unlockedCells, placements: [], instances: [], stagingIds: [] };
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const hasOnly = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).every(key => keys.includes(key));
export const isId = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
export const isRotation = (value: unknown): value is Rotation =>
  value === 0 || value === 1 || value === 2 || value === 3;
export const compareIds = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export const isInteger = (value: unknown): value is number => Number.isSafeInteger(value);
