import { normalizeFootprint, transformMarkers } from './geometry';
import {
  AFFINITIES, KINDS, RARITIES, failure, hasOnly, isId, isRecord, success,
  type InventoryItemDefinition, type Result,
} from './model';

function isMember<T extends string>(values: readonly T[], value: unknown): value is T {
  return values.some(member => member === value);
}

function validateDefinition(value: unknown): Result<InventoryItemDefinition> {
  if (!isRecord(value) || !hasOnly(value, ['id', 'name', 'kind', 'rarity', 'affinities', 'footprint', 'synergyMarkers', 'iconAssetId']) ||
      !isId(value.id) || !isId(value.name) || !isMember(KINDS, value.kind) || !isMember(RARITIES, value.rarity) ||
      (value.iconAssetId !== undefined && !isId(value.iconAssetId))) {
    return failure('INVALID_DEFINITION', 'Expected a definition with a valid ID, name, kind, rarity and optional icon ID.');
  }
  if (!Array.isArray(value.affinities) || value.affinities.length === 0) {
    return failure('INVALID_AFFINITY', 'A definition requires at least one affinity.');
  }
  const affinities = new Set<typeof AFFINITIES[number]>();
  for (const affinity of value.affinities) {
    if (!isMember(AFFINITIES, affinity) || affinities.has(affinity)) {
      return failure('INVALID_AFFINITY', 'Affinities must be known and unique.');
    }
    affinities.add(affinity);
  }
  const footprint = normalizeFootprint(value.footprint);
  if (!footprint.ok) return footprint;
  const markers = transformMarkers(value.footprint, value.synergyMarkers, 0);
  if (!markers.ok) return markers;
  // Validate all permitted orientations before accepting content.
  for (const rotation of [1, 2, 3]) {
    const rotated = transformMarkers(footprint.value, markers.value, rotation);
    if (!rotated.ok) return rotated;
  }
  return success(Object.freeze({
    id: value.id, name: value.name, kind: value.kind, rarity: value.rarity,
    affinities: Object.freeze([...affinities].sort()),
    footprint: Object.freeze(footprint.value.map(point => Object.freeze(point))),
    ...(value.synergyMarkers !== undefined && {
      synergyMarkers: Object.freeze(markers.value.map(point => Object.freeze(point))),
    }),
    ...(value.iconAssetId !== undefined && { iconAssetId: value.iconAssetId }),
  }));
}

export class InventoryRegistry {
  private constructor(private readonly definitions: ReadonlyMap<string, InventoryItemDefinition>) {}

  static create(input: unknown): Result<InventoryRegistry> {
    if (!Array.isArray(input)) return failure('INVALID_DEFINITION', 'Expected an array of definitions.');
    const definitions = new Map<string, InventoryItemDefinition>();
    for (const value of input) {
      const result = validateDefinition(value);
      if (!result.ok) return result;
      const definition = result.value;
      if (definitions.has(definition.id)) return failure('DUPLICATE_DEFINITION', 'Repeated definition ' + definition.id + '.');
      definitions.set(definition.id, definition);
    }
    return success(new InventoryRegistry(definitions));
  }

  get(id: string): InventoryItemDefinition | undefined {
    return this.definitions.get(id);
  }
}
