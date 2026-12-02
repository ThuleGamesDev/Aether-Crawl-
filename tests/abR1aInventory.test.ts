import { describe, expect, it } from 'vitest';
import {
  InventoryRegistry, adjacentItemIds, applyCommand, createInventoryState, markedItemIds, markerBoardCells,
  normalizeFootprint, occupiedCells, parseInventory, previewCommand, rotateFootprint, serializeInventory,
  transformMarkers, validateFootprint, validateInventoryState,
  type Cell, type InventoryCommand, type InventoryState, type Result,
} from '../autobattler/inventory';

const cells = (...points: [number, number][]): Cell[] => points.map(([x, y]) => ({ x, y }));
function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.code + ': ' + result.diagnostic);
  return result.value;
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
const single = { id: 'dot', name: 'Dot', kind: 'charm', rarity: 'common', affinities: ['earth'], footprint: cells([0, 0]) };
const elbow = {
  ...single, id: 'elbow', footprint: cells([0, 0], [1, 0], [0, 1]),
  synergyMarkers: cells([1, 1], [1, 2], [0, 0], [-4, -2]),
};
const line = { ...single, id: 'line', footprint: cells([0, 0], [1, 0]) };
const registry = unwrap(InventoryRegistry.create(freeze([single, elbow, line])));
const anchor = (x: number, y: number) => ({ x, y });
const place = (instanceId: string, x: number, y: number, definitionId = 'dot', rotation: 0 | 1 | 2 | 3 = 0): InventoryCommand =>
  ({ type: 'Place', instance: { instanceId, definitionId, tier: 2, enchantments: [] }, anchor: anchor(x, y), rotation });
function step(state: InventoryState, command: InventoryCommand) {
  const snapshot = JSON.stringify(state);
  const result = applyCommand(freeze(state), freeze(command), registry);
  expect(previewCommand(state, command, registry)).toEqual(result);
  expect(JSON.stringify(state)).toBe(snapshot);
  if (!result.ok) expect(result.state).toBe(state);
  else expect(validateInventoryState(result.state, registry)).toEqual({ ok: true, value: result.state });
  return result;
}
function commit(state: InventoryState, command: InventoryCommand) {
  const result = step(state, command);
  if (!result.ok) throw new Error(result.code + ': ' + result.diagnostic);
  return result.state;
}

describe('AB-R1A geometry', () => {
  it.each([
    ['single', cells([0, 0])],
    ['line', cells([0, 0], [1, 0], [2, 0])],
    ['rectangle', cells([0, 0], [1, 0], [0, 1], [1, 1])],
    ['L', elbow.footprint],
    ['T', cells([0, 0], [1, 0], [2, 0], [1, 1])],
    ['Z', cells([0, 0], [1, 0], [1, 1], [2, 1])],
    ['U', cells([0, 0], [2, 0], [0, 1], [1, 1], [2, 1])],
    ['cross', cells([1, 0], [0, 1], [1, 1], [2, 1], [1, 2])],
  ] as const)('preserves %s geometry and markers through four turns', (_, input) => {
    const translated = input.map(p => anchor(p.x - 7, p.y + 3)).reverse();
    let shape = unwrap(normalizeFootprint(translated));
    let markers = unwrap(transformMarkers(translated, cells([-9, 0], [-5, 6]), 0));
    const canonical = { shape, markers };
    for (let turn = 0; turn < 4; turn++) {
      markers = unwrap(transformMarkers(shape, markers, 1));
      shape = unwrap(rotateFootprint(shape, 1));
      expect(shape).toHaveLength(input.length);
      expect(shape).toEqual(unwrap(rotateFootprint(input, (turn + 1) % 4)));
      expect(validateFootprint(shape).ok).toBe(true);
    }
    expect({ shape, markers }).toEqual(canonical);
  });

  it('uses clockwise rotation with a shared origin shift', () => {
    expect(unwrap(rotateFootprint(elbow.footprint, 1))).toEqual(cells([0, 0], [1, 0], [1, 1]));
    expect(unwrap(transformMarkers(elbow.footprint, cells([-2, 3]), 1))).toEqual(cells([-2, -2]));
  });

  it('rejects invalid shapes and unsafe arithmetic', () => {
    expect(validateFootprint([])).toMatchObject({ code: 'EMPTY_FOOTPRINT' });
    expect(validateFootprint(cells([0, 0], [0, 0]))).toMatchObject({ code: 'DUPLICATE_CELL' });
    expect(validateFootprint(cells([0, 0], [1, 1]))).toMatchObject({ code: 'DISCONNECTED_CELLS' });
    expect(validateFootprint(cells([0.5, 0]))).toMatchObject({ code: 'INVALID_COORDINATE' });
    expect(rotateFootprint(single.footprint, 4)).toMatchObject({ code: 'INVALID_ROTATION' });
    const limit = Number.MAX_SAFE_INTEGER;
    expect(occupiedCells(line.footprint, anchor(limit, 0), 0)).toMatchObject({ code: 'COORDINATE_OVERFLOW' });
    expect(transformMarkers(cells([-limit, 0]), cells([limit, 0]), 0)).toMatchObject({ code: 'COORDINATE_OVERFLOW' });
  });

  it('validates definitions and normalizes markers with translated shapes', () => {
    expect(InventoryRegistry.create([single, single])).toMatchObject({ code: 'DUPLICATE_DEFINITION' });
    for (const affinities of [[], ['void'], ['earth', 'earth']]) {
      expect(InventoryRegistry.create([{ ...single, affinities }])).toMatchObject({ code: 'INVALID_AFFINITY' });
    }
    expect(InventoryRegistry.create([{ ...single, kind: 'potion' }])).toMatchObject({ code: 'INVALID_DEFINITION' });
    const translated = unwrap(InventoryRegistry.create([{
      ...single, footprint: cells([-3, 5]), synergyMarkers: cells([-4, 6]),
    }]));
    expect(translated.get('dot')).toMatchObject({ footprint: cells([0, 0]), synergyMarkers: cells([-1, 1]) });
  });
});

describe('AB-R1A transactions', () => {
  it('uses actual cells on an irregular board, including concavities', () => {
    const empty = { ...createInventoryState(), unlockedCells: cells([0, 0], [1, 0], [0, 1], [1, 1], [2, 1]) };
    let state = commit(empty, place('a', 0, 0, 'elbow'));
    state = commit(state, place('b', 1, 1));
    expect(step(state, { type: 'Move', instanceId: 'b', anchor: anchor(2, 0) })).toMatchObject({ code: 'LOCKED_CELL' });
    expect(step(state, { type: 'Rotate', instanceId: 'a', rotation: 1 })).toMatchObject({ code: 'OVERLAP' });
    state = commit(state, { type: 'Move', instanceId: 'b', anchor: anchor(2, 1) });
    state = commit(state, { type: 'Rotate', instanceId: 'a', rotation: 1 });
    expect(state.placements[0].rotation).toBe(1);
    expect(step(state, place('b', 0, 1))).toMatchObject({ code: 'DUPLICATE_INSTANCE' });
    expect(step(state, place('c', 0, 1, 'missing'))).toMatchObject({ code: 'UNKNOWN_DEFINITION' });
  });

  it('swaps anchors atomically while each item keeps its rotation', () => {
    let state = commit(createInventoryState(), place('a', 0, 0, 'elbow', 1));
    state = commit(state, place('b', 3, 1, 'line', 3));
    const swap: InventoryCommand = { type: 'Swap', firstId: 'a', secondId: 'b' };
    const swapped = commit(state, swap);
    expect(swapped.placements).toEqual([
      { instanceId: 'a', anchor: anchor(3, 1), rotation: 1 },
      { instanceId: 'b', anchor: anchor(0, 0), rotation: 3 },
    ]);
    const edge = commit(state, { type: 'Move', instanceId: 'b', anchor: anchor(5, 1) });
    expect(step(edge, swap)).toMatchObject({ code: 'LOCKED_CELL' });

    let mutual = commit(createInventoryState(), place('a', 1, 0, 'line'));
    mutual = commit(mutual, place('b', 0, 1, 'line', 1));
    expect(step(mutual, swap)).toMatchObject({ code: 'OVERLAP' });
    expect(step(mutual, { ...swap, secondId: 'missing' })).toMatchObject({ code: 'UNKNOWN_INSTANCE' });
  });

  it('preserves instance data during transfers and enforces staging capacity', () => {
    let state = createInventoryState();
    for (let i = 0; i < 5; i++) state = commit(state, place(String(i), i, 0));
    const stock = state.instances;
    for (let i = 0; i < 4; i++) state = commit(state, { type: 'Board-to-Staging', instanceId: String(i) });
    expect(step(state, { type: 'Board-to-Staging', instanceId: '4' })).toMatchObject({ code: 'STAGING_FULL' });
    expect(step(state, { type: 'Staging-to-Board', instanceId: '0', anchor: anchor(4, 0), rotation: 0 })).toMatchObject({ code: 'OVERLAP' });
    state = commit(state, { type: 'Staging-to-Board', instanceId: '0', anchor: anchor(0, 0), rotation: 3 });
    expect(state.instances).toEqual(stock);
    expect(state.stagingIds).toEqual(['1', '2', '3']);
    expect(step(state, { type: 'Remove', instanceId: 'missing' })).toMatchObject({ code: 'UNKNOWN_INSTANCE' });
    state = commit(state, { type: 'Remove', instanceId: '1' });
    state = commit(state, { type: 'Remove', instanceId: '0' });
    expect(state.instances.map(i => i.instanceId)).toEqual(['2', '3', '4']);
  });

  it('maintains validity, occupancy and inventory across a seeded command sequence', () => {
    let seed = 41;
    const random = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed >>> 16) % n;
    };
    let state = createInventoryState();
    for (let i = 0; i < 180; i++) {
      const instanceId = String(random(8));
      const position = anchor(random(8) - 1, random(7) - 1);
      const rotation = (random(4) as 0 | 1 | 2 | 3);
      const commands: InventoryCommand[] = [
        place(instanceId, position.x, position.y, random(2) ? 'elbow' : 'dot', rotation),
        { type: 'Move', instanceId, anchor: position }, { type: 'Rotate', instanceId, rotation },
        { type: 'Remove', instanceId }, { type: 'Swap', firstId: instanceId, secondId: String(random(8)) },
        { type: 'Board-to-Staging', instanceId }, { type: 'Staging-to-Board', instanceId, anchor: position, rotation },
      ];
      const command = commands[random(commands.length)];
      const result = step(state, command);
      if (!result.ok) continue;
      const expected = new Set(state.instances.map(item => item.instanceId));
      if (command.type === 'Place') expected.add(command.instance.instanceId);
      if (command.type === 'Remove') expected.delete(command.instanceId);
      state = result.state;
      expect(state.instances.map(item => item.instanceId)).toEqual([...expected].sort());
      const points = state.placements.flatMap(p => unwrap(occupiedCells(
        registry.get(state.instances.find(i => i.instanceId === p.instanceId)!.definitionId)!.footprint,
        p.anchor, p.rotation,
      )));
      expect(new Set(points.map(p => p.x + ',' + p.y)).size).toBe(points.length);
    }
  });
});

describe('AB-R1A queries and persistence', () => {
  it('deduplicates spatial targets and excludes self, staging and locked cells', () => {
    let state = commit(createInventoryState(), place('source', 0, 0, 'elbow'));
    state = commit(state, place('z', 1, 1, 'line', 1));
    state = commit(state, place('a', 2, 0));
    state = commit(state, place('staged', 5, 0));
    state = commit(state, { type: 'Board-to-Staging', instanceId: 'staged' });
    expect(unwrap(adjacentItemIds(state, 'source', registry))).toEqual(['a', 'z']);
    expect(unwrap(markedItemIds(state, 'source', registry))).toEqual(['z']);
    expect(unwrap(markerBoardCells(state, 'source', registry))).toEqual(cells([0, 0], [1, 1], [1, 2]));
    expect(unwrap(adjacentItemIds(state, 'staged', registry))).toEqual([]);
    expect(unwrap(markedItemIds(state, 'staged', registry))).toEqual([]);

    let touching = commit(createInventoryState(), place('left', 0, 0, 'line', 1));
    touching = commit(touching, place('right', 1, 0, 'line', 1));
    expect(unwrap(adjacentItemIds(touching, 'left', registry))).toEqual(['right']);
  });

  it('serializes unordered collections canonically and preserves staging order', () => {
    let state = createInventoryState();
    for (let i = 0; i < 4; i++) state = commit(state, place(String(i), i, 0));
    for (const id of ['3', '2']) state = commit(state, { type: 'Board-to-Staging', instanceId: id });
    const text = unwrap(serializeInventory(state, registry));
    const permuted = {
      ...state, instances: [...state.instances].reverse(), placements: [...state.placements].reverse(),
      unlockedCells: [...state.unlockedCells].reverse().map(({ x, y }) => ({ y, x })),
    };
    expect(unwrap(serializeInventory(permuted, registry))).toBe(text);
    expect(unwrap(parseInventory(text, registry))).toEqual(state);
    expect(unwrap(serializeInventory({ ...state, stagingIds: ['2', '3'] }, registry))).not.toBe(text);
  });

  it('rejects invalid decoded data and reference inconsistencies', () => {
    const state = commit(createInventoryState(), place('a', 0, 0));
    for (const [invalid, code] of [
      [{ ...state, schemaVersion: 2 }, 'UNSUPPORTED_VERSION'],
      [{ ...state, placements: [] }, 'ORPHAN_INSTANCE'],
      [{ ...state, instances: [] }, 'UNKNOWN_INSTANCE'],
      [{ ...state, instances: [state.instances[0], state.instances[0]] }, 'DUPLICATE_INSTANCE'],
      [{ ...state, stagingIds: ['a'] }, 'DUPLICATE_LOCATION'],
      [{ ...state, placements: [{ ...state.placements[0], rotation: 4 }] }, 'INVALID_ROTATION'],
      [{ ...state, instances: [{ ...state.instances[0], definitionId: 'missing' }] }, 'UNKNOWN_DEFINITION'],
      [{ ...state, instances: [{ ...state.instances[0], enchantments: ['fire'] }] }, 'INVALID_INSTANCE'],
      [{ ...state, unlockedCells: cells([0, 0], [1, 1]) }, 'DISCONNECTED_CELLS'],
      [{
        ...state, instances: [...state.instances, { ...state.instances[0], instanceId: 'b' }],
        placements: [...state.placements, { ...state.placements[0], instanceId: 'b' }],
      }, 'OVERLAP'],
    ] as const) {
      expect(parseInventory(JSON.stringify(invalid), registry)).toMatchObject({ code });
      expect(serializeInventory(invalid, registry)).toMatchObject({ code });
    }
    expect(parseInventory('{', registry)).toMatchObject({ code: 'INVALID_JSON' });
    expect(parseInventory(state, registry)).toMatchObject({ code: 'INVALID_JSON' });
  });
});
