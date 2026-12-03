import { describe, expect, it } from 'vitest';
import {
  ContentRegistry,
  DEFAULT_BATTLE_RULESET,
  R2A_CONTENT_VERSION,
  R2A_RULESET_VERSION,
  type BattleCondition,
  type ContentPackageInput,
} from '../autobattler/content';
import { createInventoryState, type InventoryItemDefinition, type InventoryState } from '../autobattler/inventory';
import {
  effectIdentity,
  evaluateConditions,
  matchesTrigger,
  type TriggerCombatantView,
  type TriggerContext,
  type TriggerFact,
  type TriggerListenerIdentity,
} from '../autobattler/combat/r2bTriggers';
import { resolveSynergyTargets } from '../autobattler/synergy/selector';

const cell = (x: number, y: number) => ({ x, y });

function definition(id: string, options: Partial<InventoryItemDefinition> = {}): InventoryItemDefinition {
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

function makeContent(definitions: readonly InventoryItemDefinition[]) {
  const input: ContentPackageInput = {
    contentVersion: R2A_CONTENT_VERSION,
    inventoryDefinitions: definitions,
    battleItems: definitions.map(item => ({
      definitionId: item.id,
      tiers: [{ tier: 1, cooldownMs: 1_000, effects: [] }],
    })),
    ruleset: { ...DEFAULT_BATTLE_RULESET, version: R2A_RULESET_VERSION },
  };
  const result = ContentRegistry.create(input);
  if (!result.ok) throw new Error(result.diagnostic);
  return result.value;
}

function inventory(
  items: readonly Readonly<{
    instanceId: string; definitionId: string; x: number; y: number; rotation?: 0 | 1 | 2 | 3; staged?: boolean;
  }>[],
): InventoryState {
  return {
    schemaVersion: 1,
    unlockedCells: createInventoryState().unlockedCells,
    instances: items.map(item => ({ instanceId: item.instanceId, definitionId: item.definitionId, tier: 1 })),
    placements: items.filter(item => !item.staged).map(item => ({
      instanceId: item.instanceId,
      anchor: cell(item.x, item.y),
      rotation: item.rotation ?? 0,
    })),
    stagingIds: items.filter(item => item.staged).map(item => item.instanceId),
  };
}

function combatantView(
  combatantId: string,
  state: InventoryState,
  values: Partial<Pick<TriggerCombatantView, 'hpMilli' | 'maxHpMilli' | 'staminaMilli' | 'armorMilli' | 'statuses'>> = {},
): TriggerCombatantView {
  return {
    combatantId,
    hpMilli: values.hpMilli ?? 100_000,
    maxHpMilli: values.maxHpMilli ?? 100_000,
    staminaMilli: values.staminaMilli ?? 60_000,
    armorMilli: values.armorMilli ?? 0,
    statuses: values.statuses ?? [],
    inventory: state,
  };
}

const baseFact = {
  eventId: 'event-1',
  timeMs: 1_000,
  rootEventId: 'root-1',
  parentEventId: 'event-parent',
  tags: Object.freeze([]) as readonly string[],
};

const listener: TriggerListenerIdentity = { combatantId: 'hero', itemInstanceId: 'listener', effectId: 'reaction' };

describe('AB-R2B trigger facts and condition evaluation', () => {
  it('matches trigger kinds and the documented owner/source scopes', () => {
    const damage: TriggerFact = {
      ...baseFact,
      kind: 'damage',
      source: { combatantId: 'hero', itemInstanceId: 'source', definitionId: 'source', effectId: 'strike' },
      targetCombatantId: 'foe',
      damageType: 'physical',
      rawDamageMilli: 10_000,
      effectiveHpDamageMilli: 7_000,
      armorAbsorbedMilli: 3_000,
      overkillMilli: 0,
      allowReactions: true,
    };
    expect(matchesTrigger('onDamageDealt', damage, listener)).toBe(true);
    expect(matchesTrigger('onDamageTaken', damage, listener)).toBe(false);
    expect(matchesTrigger('onOwnHit', damage, listener)).toBe(false);
    expect(matchesTrigger('onDamageTaken', damage, { ...listener, combatantId: 'foe' })).toBe(true);
    expect(matchesTrigger('onOwnHit', damage, { ...listener, itemInstanceId: 'source' })).toBe(true);

    expect(matchesTrigger('onDamageDealt', { ...damage, rawDamageMilli: 0 }, listener)).toBe(false);
    expect(matchesTrigger('onDamageDealt', { ...damage, allowReactions: false }, listener)).toBe(false);
    expect(matchesTrigger('onDamageDealt', { ...damage, source: { systemId: 'wrath-of-the-maze' } }, listener)).toBe(false);
    expect(matchesTrigger('battleStart', { ...baseFact, kind: 'battleStart' }, listener)).toBe(true);
  });

  it('uses credited armor, effective healing, and attributed status events for triggers', () => {
    const source = { combatantId: 'hero', itemInstanceId: 'source', definitionId: 'source', effectId: 'effect' };
    const armor: TriggerFact = { ...baseFact, kind: 'armor', source, targetCombatantId: 'foe', armorGainedMilli: 10 };
    const heal: TriggerFact = { ...baseFact, kind: 'heal', source, targetCombatantId: 'foe', effectiveHealingMilli: 10, overhealMilli: 5 };
    const statusApply: TriggerFact = {
      ...baseFact, kind: 'statusApply', source, targetCombatantId: 'foe', status: 'shock',
      statusStacksAdded: 1, statusStacksTotal: 2,
    };
    const statusTick: TriggerFact = {
      ...baseFact, kind: 'statusTick', source, targetCombatantId: 'foe', status: 'poison',
      statusStacksAtTick: 2, tickAmountMilli: 2_000, damageType: 'magic', healing: false,
    };
    expect(matchesTrigger('onArmorGained', armor, { ...listener, combatantId: 'foe' })).toBe(true);
    expect(matchesTrigger('onArmorGained', { ...armor, armorGainedMilli: 0 }, { ...listener, combatantId: 'foe' })).toBe(false);
    expect(matchesTrigger('onHeal', heal, listener)).toBe(true);
    expect(matchesTrigger('onHeal', { ...heal, effectiveHealingMilli: 0 }, listener)).toBe(false);
    expect(matchesTrigger('onHeal', heal, { ...listener, combatantId: 'foe' })).toBe(false);
    expect(matchesTrigger('onStatusApplied', statusApply, listener)).toBe(true);
    expect(matchesTrigger('onStatusTick', statusTick, listener)).toBe(true);
    expect(matchesTrigger('onStatusApplied', { ...statusApply, statusStacksAdded: 0 }, listener)).toBe(false);
  });

  it('evaluates HP thresholds exactly at and around the inclusive boundary', () => {
    const empty = inventory([]);
    const owner = combatantView('hero', empty, { hpMilli: 50_000 });
    const opponent = combatantView('foe', empty);
    const context: TriggerContext = {
      listener,
      fact: { ...baseFact, kind: 'battleStart' },
      owner,
      opponent,
      content: makeContent([definition('listener')]),
    };
    const below: BattleCondition = { type: 'hpThreshold', subject: 'owner', comparison: 'below', thresholdBps: 5_000 };
    const atOrAbove: BattleCondition = { type: 'hpThreshold', subject: 'owner', comparison: 'atOrAbove', thresholdBps: 5_000 };

    expect(evaluateConditions([below], context)).toMatchObject({ passed: false, evaluations: [{ reason: 'thresholdNotMet' }] });
    expect(evaluateConditions([atOrAbove], context).passed).toBe(true);
    expect(evaluateConditions([below], { ...context, owner: { ...owner, hpMilli: 49_999 } }).passed).toBe(true);
    expect(evaluateConditions([below], { ...context, owner: { ...owner, hpMilli: 50_001 } }).passed).toBe(false);
  });

  it('reports all AND condition results and sums source-separated status stacks', () => {
    const empty = inventory([]);
    const owner = combatantView('hero', empty, {
      armorMilli: 2_500,
      statuses: [{ status: 'shock', stacks: 2 }, { status: 'shock', stacks: 3 }, { status: 'burn', stacks: 1 }],
    });
    const opponent = combatantView('foe', empty, { staminaMilli: 4_000 });
    const context: TriggerContext = {
      listener,
      fact: { ...baseFact, kind: 'battleStart' },
      owner,
      opponent,
      content: makeContent([definition('listener')]),
    };
    const conditions: readonly BattleCondition[] = [
      { type: 'resourceAtLeast', subject: 'owner', resource: 'armor', amountMilli: 2_500 },
      { type: 'resourceAtLeast', subject: 'opponent', resource: 'stamina', amountMilli: 4_000 },
      { type: 'statusStacksAtLeast', subject: 'owner', status: 'shock', stacks: 5 },
      { type: 'statusStacksAtLeast', subject: 'owner', status: 'shock', stacks: 6 },
    ];
    const report = evaluateConditions(conditions, context);
    expect(report.passed).toBe(false);
    expect(report.evaluations.map(item => item.passed)).toEqual([true, true, true, false]);
  });

  it('uses event payload units, rejects incompatible measures, and fails source filters without an item source', () => {
    const markerDefinition = definition('listener', { synergyMarkers: [cell(2, 0)] });
    const sourceDefinition = definition('source');
    const board = inventory([
      { instanceId: 'listener', definitionId: 'listener', x: 2, y: 1, rotation: 1 },
      { instanceId: 'source', definitionId: 'source', x: 2, y: 3 },
      { instanceId: 'staged', definitionId: 'source', x: 0, y: 0, staged: true },
    ]);
    const content = makeContent([markerDefinition, sourceDefinition]);
    const context: TriggerContext = {
      listener,
      fact: {
        ...baseFact,
        kind: 'damage',
        source: { combatantId: 'hero', itemInstanceId: 'source', definitionId: 'source', effectId: 'strike' },
        targetCombatantId: 'foe',
        damageType: 'physical',
        rawDamageMilli: 10_000,
        effectiveHpDamageMilli: 7_000,
        armorAbsorbedMilli: 3_000,
        overkillMilli: 0,
        allowReactions: true,
      },
      owner: combatantView('hero', board),
      opponent: combatantView('foe', inventory([])),
      content,
    };
    const raw: BattleCondition = { type: 'eventAmountAtLeast', measure: 'rawDamageMilli', threshold: 10_000 };
    const effective: BattleCondition = { type: 'eventAmountAtLeast', measure: 'effectiveHpDamageMilli', threshold: 7_001 };
    const markerSource: BattleCondition = { type: 'sourceItem', relation: 'marked', affinity: 'storm' };
    const wrongSource: BattleCondition = { type: 'sourceItem', relation: 'adjacent' };

    expect(evaluateConditions([raw], context).passed).toBe(true);
    expect(evaluateConditions([effective], context).evaluations[0].reason).toBe('thresholdNotMet');
    expect(evaluateConditions([markerSource], context).passed).toBe(true);
    expect(evaluateConditions([wrongSource], context).passed).toBe(false);
    const missingSource = { ...context, fact: { ...baseFact, kind: 'battleStart' as const } };
    expect(evaluateConditions([markerSource], missingSource).evaluations[0].reason).toBe('sourceUnavailable');
  });

  it('builds collision-safe stable effect identity from identifier tuples', () => {
    expect(effectIdentity('a|b', 'c', 'd')).toBe(JSON.stringify(['a|b', 'c', 'd']));
    expect(effectIdentity('a|b', 'c', 'd')).not.toBe(effectIdentity('a', 'b|c', 'd'));
    expect(effectIdentity('hero', 'blade', 'strike')).toBe(effectIdentity('hero', 'blade', 'strike'));
  });
});

describe('AB-R2B shared spatial selector', () => {
  it('uses listener marker rotation and remains directional', () => {
    const listener = definition('listener', { synergyMarkers: [cell(1, 0)] });
    const target = definition('target');
    const content = makeContent([listener, target]);
    const board = inventory([
      { instanceId: 'listener-1', definitionId: 'listener', x: 2, y: 1, rotation: 1 },
      { instanceId: 'target-1', definitionId: 'target', x: 2, y: 2 },
    ]);

    expect(resolveSynergyTargets(board, content, 'listener-1', { geometry: 'marked' }))
      .toEqual({ ok: true, value: ['target-1'] });
    expect(resolveSynergyTargets(board, content, 'target-1', { geometry: 'marked' }))
      .toEqual({ ok: true, value: [] });
  });

  it('combines filters with AND, returns stable placed IDs, and excludes self and staging', () => {
    const listener = definition('listener');
    const matchingWeapon = definition('matching_weapon', { kind: 'weapon', affinities: ['storm', 'fire'] });
    const matchingCharm = definition('matching_charm', { kind: 'charm', affinities: ['storm'] });
    const wrongAffinity = definition('wrong_affinity', { kind: 'weapon', affinities: ['earth'] });
    const content = makeContent([listener, matchingWeapon, matchingCharm, wrongAffinity]);
    const board = inventory([
      { instanceId: 'listener', definitionId: 'listener', x: 0, y: 0 },
      { instanceId: 'z-match', definitionId: 'matching_weapon', x: 2, y: 0 },
      { instanceId: 'a-match', definitionId: 'matching_weapon', x: 4, y: 0 },
      { instanceId: 'charm', definitionId: 'matching_charm', x: 1, y: 2 },
      { instanceId: 'earth', definitionId: 'wrong_affinity', x: 3, y: 2 },
      { instanceId: 'staged', definitionId: 'matching_weapon', x: 0, y: 0, staged: true },
    ]);

    expect(resolveSynergyTargets(board, content, 'listener', {
      geometry: 'global', affinity: 'storm', kind: 'weapon', definitionId: 'matching_weapon',
    })).toEqual({ ok: true, value: ['a-match', 'z-match'] });
    expect(resolveSynergyTargets(board, content, 'listener', { geometry: 'global' }))
      .toEqual({ ok: true, value: ['a-match', 'charm', 'earth', 'z-match'] });
  });

  it('returns no matches for a staged listener and diagnoses an absent listener', () => {
    const listener = definition('listener');
    const target = definition('target');
    const content = makeContent([listener, target]);
    const board = inventory([
      { instanceId: 'staged-listener', definitionId: 'listener', x: 0, y: 0, staged: true },
      { instanceId: 'target', definitionId: 'target', x: 1, y: 0 },
    ]);

    expect(resolveSynergyTargets(board, content, 'staged-listener', { geometry: 'global' }))
      .toEqual({ ok: true, value: [] });
    expect(resolveSynergyTargets(board, content, 'missing', { geometry: 'global' }))
      .toMatchObject({ ok: false, code: 'INVALID_INVENTORY' });
  });

  it('charges deterministic work for board validation and selector expansion', () => {
    const listener = definition('listener', { synergyMarkers: [cell(1, 0)] });
    const target = definition('target');
    const content = makeContent([listener, target]);
    const board = inventory([
      { instanceId: 'listener', definitionId: 'listener', x: 0, y: 0 },
      { instanceId: 'target', definitionId: 'target', x: 1, y: 0 },
    ]);
    let charged = 0;
    const result = resolveSynergyTargets(board, content, 'listener', { geometry: 'marked' }, units => {
      charged += units;
      return true;
    });

    expect(result).toEqual({ ok: true, value: ['target'] });
    expect(charged).toBeGreaterThan(board.unlockedCells.length + board.instances.length);
    expect(resolveSynergyTargets(board, content, 'listener', { geometry: 'marked' }, () => false))
      .toMatchObject({ ok: false, code: 'WORK_BUDGET_EXCEEDED' });
  });

  it('charges selector validation and comparisons in proportion to identifier length', () => {
    const shortListener = definition('listener');
    const shortTarget = definition('target');
    const shortContent = makeContent([shortListener, shortTarget]);
    const shortBoard = inventory([
      { instanceId: 'listener', definitionId: 'listener', x: 0, y: 0 },
      { instanceId: 'target', definitionId: 'target', x: 1, y: 0 },
    ]);
    let shortWork = 0;
    expect(resolveSynergyTargets(shortBoard, shortContent, 'listener', { geometry: 'global' }, units => {
      shortWork += units;
      return true;
    }).ok).toBe(true);

    const longListenerId = 'listener-'.repeat(128);
    const longDefinitionId = 'large-definition-'.repeat(128);
    const longTargetId = 'target-'.repeat(128);
    const longContent = makeContent([definition(longDefinitionId), definition('target')]);
    const longBoard = inventory([
      { instanceId: longListenerId, definitionId: longDefinitionId, x: 0, y: 0 },
      { instanceId: longTargetId, definitionId: 'target', x: 1, y: 0 },
    ]);
    let longWork = 0;
    expect(resolveSynergyTargets(longBoard, longContent, longListenerId, { geometry: 'global' }, units => {
      longWork += units;
      return true;
    }).ok).toBe(true);

    expect(longWork).toBeGreaterThan(shortWork);
  });

  it('charges repeated status-ledger validation and status-stack reductions', () => {
    const state = inventory([]);
    const statusCondition: BattleCondition = { type: 'statusStacksAtLeast', subject: 'owner', status: 'poison', stacks: 1 };
    const ownerStatuses = Array.from({ length: 64 }, () => ({ status: 'poison' as const, stacks: 1 }));
    const context: TriggerContext = {
      listener,
      fact: { ...baseFact, kind: 'battleStart' },
      owner: combatantView('hero', state, { statuses: ownerStatuses }),
      opponent: combatantView('foe', state),
      content: makeContent([definition('listener')]),
    };
    let charged = 0;
    const report = evaluateConditions([statusCondition], { ...context, consumeWork: units => {
      charged += units;
      return true;
    } });

    expect(report.passed).toBe(true);
    expect(charged).toBeGreaterThanOrEqual(ownerStatuses.length * 2);
    const stopped = evaluateConditions([statusCondition], { ...context, consumeWork: () => false });
    expect(stopped).toMatchObject({ passed: false, evaluations: [{ reason: 'workBudgetExceeded' }] });
  });
});
