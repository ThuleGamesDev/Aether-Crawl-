import { describe, expect, it } from 'vitest';
import {
  ContentRegistry,
  DEFAULT_BATTLE_RULESET,
  R2A_CONTENT_VERSION,
  R2A_RULESET_VERSION,
  type BattleSynergyRule,
  type ContentPackageInput,
} from '../autobattler/content';
import { createInventoryState, type InventoryItemDefinition, type InventoryState } from '../autobattler/inventory';
import { resolveSynergyLayout } from '../autobattler/synergy';

const cell = (x: number, y: number) => ({ x, y });
const line2 = [cell(0, 0), cell(0, 1)];
const square = [cell(0, 0), cell(1, 0), cell(0, 1), cell(1, 1)];

function definition(
  id: string,
  options: Partial<InventoryItemDefinition> = {},
): InventoryItemDefinition {
  return {
    id,
    name: id,
    kind: options.kind ?? 'weapon',
    rarity: options.rarity ?? 'common',
    affinities: options.affinities ?? ['storm'],
    footprint: options.footprint ?? [cell(0, 0)],
    ...(options.synergyMarkers !== undefined && { synergyMarkers: options.synergyMarkers }),
  };
}

function makeInput(definitions: readonly InventoryItemDefinition[], rules: Readonly<Record<string, readonly BattleSynergyRule[]>> = {}): ContentPackageInput {
  return {
    contentVersion: R2A_CONTENT_VERSION,
    inventoryDefinitions: definitions,
    battleItems: definitions.map(item => ({
      definitionId: item.id,
      tiers: [{ tier: 1, cooldownMs: 1_000, effects: [], ...(rules[item.id] && { synergies: rules[item.id] }) }],
    })),
    ruleset: { ...DEFAULT_BATTLE_RULESET, version: R2A_RULESET_VERSION },
  };
}

function makeContent(definitions: readonly InventoryItemDefinition[], rules: Readonly<Record<string, readonly BattleSynergyRule[]>> = {}) {
  const input = makeInput(definitions, rules);
  const result = ContentRegistry.create(input);
  if (!result.ok) throw new Error(result.diagnostic);
  return result.value;
}

function inventory(
  items: readonly Readonly<{ instanceId: string; definitionId: string; x: number; y: number; rotation?: 0 | 1 | 2 | 3; tier?: number; staged?: boolean }>[],
  unlockedCells = createInventoryState().unlockedCells,
  reverse = false,
): InventoryState {
  const instances = items.map(item => ({ instanceId: item.instanceId, definitionId: item.definitionId, tier: item.tier ?? 1 }));
  const placements = items.filter(item => !item.staged).map(item => ({
    instanceId: item.instanceId,
    anchor: cell(item.x, item.y),
    rotation: item.rotation ?? 0,
  }));
  return {
    schemaVersion: 1,
    unlockedCells: [...unlockedCells],
    instances: reverse ? instances.reverse() : instances,
    placements: reverse ? placements.reverse() : placements,
    stagingIds: items.filter(item => item.staged).map(item => item.instanceId),
  };
}

function resolve(state: InventoryState, content: ContentRegistry) {
  const result = resolveSynergyLayout(state, content);
  if (!result.ok) throw new Error(result.diagnostic);
  return result.value;
}

describe('AB-R2A spatial synergy resolver', () => {
  it('counts orthogonal multi-cell contacts once and excludes diagonal-only neighbors', () => {
    const source = definition('source', { footprint: line2 });
    const broadTarget = definition('broad_target', { footprint: square, affinities: ['storm', 'fire'] });
    const diagonalTarget = definition('diagonal_target');
    const rule: BattleSynergyRule = {
      id: 'storm_neighbors', selector: { geometry: 'adjacent', affinity: 'storm' }, recipient: 'source',
      modifier: { stat: 'activationRateBps', operation: 'addPerMatch', amountBps: 800 },
    };
    const content = makeContent([source, broadTarget, diagonalTarget], { source: [rule] });
    const result = resolve(inventory([
      { instanceId: 'source-1', definitionId: 'source', x: 0, y: 0 },
      { instanceId: 'target-wide', definitionId: 'broad_target', x: 1, y: 0 },
      { instanceId: 'target-diagonal', definitionId: 'diagonal_target', x: 1, y: 2 },
    ]), content);

    expect(result.rules[0].matches).toEqual([{ instanceId: 'target-wide', cells: [cell(1, 0), cell(1, 1)] }]);
    expect(result.items.find(item => item.instanceId === 'source-1')?.bonuses.activationRateBps).toBe(800);
    expect(result.contributions).toHaveLength(1);
    expect(result.contributions[0].matchedInstanceId).toBe('target-wide');
  });

  it('does not count an item deep inside a concave polyomino cavity as adjacent', () => {
    const ring = Array.from({ length: 5 }, (_, y) => Array.from({ length: 5 }, (_, x) =>
      (x === 0 || x === 4 || y === 0 || y === 4) ? cell(x, y) : null,
    )).flat().filter((point): point is ReturnType<typeof cell> => point !== null);
    const source = definition('hollow_relic', { kind: 'relic', footprint: ring });
    const target = definition('cavity_item');
    const rule: BattleSynergyRule = {
      id: 'adjacent_items', selector: { geometry: 'adjacent' }, recipient: 'source',
      modifier: { stat: 'damageBonusBps', operation: 'addPerMatch', amountBps: 700 },
    };
    const content = makeContent([source, target], { hollow_relic: [rule] });
    const result = resolve(inventory([
      { instanceId: 'ring', definitionId: 'hollow_relic', x: 0, y: 0 },
      { instanceId: 'in-cavity', definitionId: 'cavity_item', x: 2, y: 2 },
    ]), content);

    expect(result.rules[0]).toMatchObject({ status: 'inactive', matches: [] });
    expect(result.items.find(item => item.instanceId === 'ring')?.bonuses.damageBonusBps).toBe(0);
  });

  it('uses rotated marker geometry and distinguishes matched, locked and out-of-bounds cells', () => {
    const markerSource = definition('marker_source', { synergyMarkers: [cell(1, 0), cell(-1, 0), cell(1, 1), cell(2, 0)] });
    const target = definition('target');
    const fireTarget = definition('fire_target', { affinities: ['fire'] });
    const rule: BattleSynergyRule = {
      id: 'marked_storm', selector: { geometry: 'marked', affinity: 'storm' }, recipient: 'source',
      modifier: { stat: 'damageBonusBps', operation: 'addPerMatch', amountBps: 1_000 },
    };
    const content = makeContent([markerSource, target, fireTarget], { marker_source: [rule] });
    const unlocked = createInventoryState().unlockedCells.filter(point => !(point.x === 1 && point.y === 1));
    const result = resolve(inventory([
      { instanceId: 'relay', definitionId: 'marker_source', x: 2, y: 0, rotation: 1 },
      { instanceId: 'marked-target', definitionId: 'target', x: 2, y: 1 },
      { instanceId: 'wrong-affinity', definitionId: 'fire_target', x: 2, y: 2 },
    ], unlocked), content);
    const markers = result.rules[0].markerCells;

    expect(result.rules[0].matches.map(match => match.instanceId)).toEqual(['marked-target']);
    expect(markers).toContainEqual({ cell: cell(2, 1), status: 'matched', targetInstanceId: 'marked-target' });
    expect(markers).toContainEqual({ cell: cell(1, 1), status: 'locked' });
    expect(markers).toContainEqual({ cell: cell(2, -1), status: 'outOfBounds' });
    expect(markers).toContainEqual({ cell: cell(2, 2), status: 'filtered', targetInstanceId: 'wrong-affinity' });
    expect(result.items.find(item => item.instanceId === 'relay')?.bonuses.damageBonusBps).toBe(1_000);
  });

  it('handles all four marker rotations with an asymmetric marker offset', () => {
    const markerSource = definition('rotator', { synergyMarkers: [cell(1, 0)] });
    const target = definition('target');
    const rule: BattleSynergyRule = {
      id: 'rotated_mark', selector: { geometry: 'marked' }, recipient: 'source',
      modifier: { stat: 'activationRateBps', operation: 'addPerMatch', amountBps: 1 },
    };
    const content = makeContent([markerSource, target], { rotator: [rule] });
    const targetOffset = [cell(1, 0), cell(0, 1), cell(-1, 0), cell(0, -1)];

    for (const rotation of [0, 1, 2, 3] as const) {
      const offset = targetOffset[rotation];
      const result = resolve(inventory([
        { instanceId: 'rotator-1', definitionId: 'rotator', x: 2, y: 2, rotation },
        { instanceId: 'target-1', definitionId: 'target', x: 2 + offset.x, y: 2 + offset.y },
      ]), content);
      expect(result.rules[0].matches.map(match => match.instanceId), `rotation ${rotation}`).toEqual(['target-1']);
    }
  });

  it('applies AND filters and source versus eachMatch contribution semantics', () => {
    const emitter = definition('emitter', { affinities: ['storm'] });
    const stormWeapon = definition('storm_weapon', { affinities: ['storm', 'fire'] });
    const stormCharm = definition('storm_charm', { kind: 'charm', affinities: ['storm'] });
    const earthWeapon = definition('earth_weapon', { affinities: ['earth'] });
    const sourceRule: BattleSynergyRule = {
      id: 'source_rate', selector: { geometry: 'global', affinity: 'storm' }, recipient: 'source',
      modifier: { stat: 'activationRateBps', operation: 'addPerMatch', amountBps: 100 },
    };
    const eachMatchRule: BattleSynergyRule = {
      id: 'weapon_damage', selector: { geometry: 'global', kind: 'weapon', affinity: 'storm' }, recipient: 'eachMatch',
      modifier: { stat: 'damageBonusBps', operation: 'addPerMatch', amountBps: 250 },
    };
    const content = makeContent([emitter, stormWeapon, stormCharm, earthWeapon], { emitter: [sourceRule, eachMatchRule] });
    const result = resolve(inventory([
      { instanceId: 'emitter-1', definitionId: 'emitter', x: 0, y: 0 },
      { instanceId: 'storm-a', definitionId: 'storm_weapon', x: 2, y: 0 },
      { instanceId: 'storm-b', definitionId: 'storm_weapon', x: 3, y: 0 },
      { instanceId: 'storm-c', definitionId: 'storm_charm', x: 4, y: 0 },
      { instanceId: 'earth-a', definitionId: 'earth_weapon', x: 5, y: 0 },
    ]), content);

    expect(result.items.find(item => item.instanceId === 'emitter-1')?.bonuses.activationRateBps).toBe(300);
    expect(result.items.find(item => item.instanceId === 'storm-a')?.bonuses.damageBonusBps).toBe(250);
    expect(result.items.find(item => item.instanceId === 'storm-b')?.bonuses.damageBonusBps).toBe(250);
    expect(result.items.find(item => item.instanceId === 'storm-c')?.bonuses.damageBonusBps).toBe(0);
    expect(result.items.find(item => item.instanceId === 'earth-a')?.bonuses.damageBonusBps).toBe(0);
    expect(result.contributions.filter(entry => entry.ruleId === 'source_rate' && entry.matchedInstanceId === 'storm-a')).toHaveLength(1);
    expect(result.rules.find(rule => rule.ruleId === 'weapon_damage')?.matches.map(match => match.instanceId)).toEqual(['storm-a', 'storm-b']);
  });

  it('does not count the source or staged items as matches', () => {
    const source = definition('source');
    const target = definition('target');
    const rule: BattleSynergyRule = {
      id: 'every_storm_item', selector: { geometry: 'global', affinity: 'storm' }, recipient: 'source',
      modifier: { stat: 'activationRateBps', operation: 'addPerMatch', amountBps: 500 },
    };
    const content = makeContent([source, target], { source: [rule] });
    const result = resolve(inventory([
      { instanceId: 'self', definitionId: 'source', x: 0, y: 0 },
      { instanceId: 'staged-target', definitionId: 'target', x: 0, y: 0, staged: true },
    ]), content);

    expect(result.rules[0]).toMatchObject({ status: 'inactive', reason: 'No other placed item matches the configured filters.', matches: [] });
    expect(result.items.find(item => item.instanceId === 'self')?.bonuses.activationRateBps).toBe(0);
    expect(result.contributions).toEqual([]);
  });

  it('returns byte-stable output when instance and placement arrays are permuted', () => {
    const source = definition('source');
    const target = definition('target');
    const rule: BattleSynergyRule = {
      id: 'global_storm', selector: { geometry: 'global', affinity: 'storm' }, recipient: 'source',
      modifier: { stat: 'activationRateBps', operation: 'addPerMatch', amountBps: 125 },
    };
    const content = makeContent([source, target], { source: [rule] });
    const items = [
      { instanceId: 'source-z', definitionId: 'source', x: 0, y: 0 },
      { instanceId: 'target-b', definitionId: 'target', x: 2, y: 0 },
      { instanceId: 'target-a', definitionId: 'target', x: 4, y: 0 },
    ];
    const first = resolve(inventory(items), content);
    const permuted = resolve(inventory(items, createInventoryState().unlockedCells, true), content);
    expect(JSON.stringify(first)).toBe(JSON.stringify(permuted));
  });

  it('reports invalid board state as a diagnostic rather than throwing', () => {
    const source = definition('source');
    const target = definition('target');
    const content = makeContent([source, target]);
    const invalid = inventory([{ instanceId: 'broken', definitionId: 'source', x: 99, y: 99 }]);
    expect(resolveSynergyLayout(invalid, content)).toMatchObject({ ok: false, code: 'INVALID_INVENTORY' });
  });

  it('reports safe-integer overflow without clamping a large but valid rule', () => {
    const source = definition('source');
    const target = definition('target');
    const rule: BattleSynergyRule = {
      id: 'extreme_global', selector: { geometry: 'global' }, recipient: 'source',
      modifier: { stat: 'damageBonusBps', operation: 'addPerMatch', amountBps: Number.MAX_SAFE_INTEGER },
    };
    const content = makeContent([source, target], { source: [rule] });
    const result = resolveSynergyLayout(inventory([
      { instanceId: 'source-1', definitionId: 'source', x: 0, y: 0 },
      { instanceId: 'target-a', definitionId: 'target', x: 2, y: 0 },
      { instanceId: 'target-b', definitionId: 'target', x: 4, y: 0 },
    ]), content);
    expect(result).toMatchObject({ ok: false, code: 'ARITHMETIC_OVERFLOW' });
  });

  it('rejects negative modifiers and unknown selector affinity or geometry in the content registry', () => {
    const source = definition('source');
    const target = definition('target');
    const validRule: BattleSynergyRule = {
      id: 'valid_rule', selector: { geometry: 'global' }, recipient: 'source',
      modifier: { stat: 'damageBonusBps', operation: 'addPerMatch', amountBps: 100 },
    };
    const validate = (rule: BattleSynergyRule) => ContentRegistry.create(makeInput([source, target], { source: [rule] }));

    const negativeAmount = {
      ...validRule,
      modifier: { ...validRule.modifier, amountBps: -1 },
    } as BattleSynergyRule;
    const unknownAffinity = {
      ...validRule,
      selector: { geometry: 'global', affinity: 'void' },
    } as unknown as BattleSynergyRule;
    const unknownGeometry = {
      ...validRule,
      selector: { geometry: 'proximity' },
    } as unknown as BattleSynergyRule;

    expect(validate(negativeAmount)).toMatchObject({ ok: false, code: 'INVALID_BATTLE_ITEM' });
    expect(validate(unknownAffinity)).toMatchObject({ ok: false, code: 'INVALID_BATTLE_ITEM' });
    expect(validate(unknownGeometry)).toMatchObject({ ok: false, code: 'INVALID_BATTLE_ITEM' });
  });
});
