import { describe, expect, it } from 'vitest';
import {
  ContentRegistry,
  FIXTURE_CONTENT_INPUT,
  R2A_FIXTURE_CONTENT_INPUT,
  R2B_FIXTURE_CONTENT,
  R2B_FIXTURE_CONTENT_INPUT,
  R2B_STUDIO_SCENARIOS,
  createBattleSpec,
  createDefaultBaseCombatantStats,
  resolveCombatantSnapshot,
  serializeBattleResult,
  simulateBattle,
  type BattleEffect,
  type CombatantSnapshot,
  type ContentPackageInput,
  type R2BFixtureCombatant,
} from '../autobattler';
import { applyCommand, createInventoryState, type InventoryState } from '../autobattler/inventory';

if (!R2B_FIXTURE_CONTENT.ok) throw new Error(R2B_FIXTURE_CONTENT.diagnostic);
const content = R2B_FIXTURE_CONTENT.value;

function must<T>(result: { ok: true; value: T } | { ok: false; code: string; diagnostic: string }): T {
  if (!result.ok) throw new Error(`${result.code}: ${result.diagnostic}`);
  return result.value;
}

function makeSnapshot(
  input: R2BFixtureCombatant,
  registry: typeof content = content,
  stagedInstanceIds: ReadonlySet<string> = new Set(),
): CombatantSnapshot {
  let inventory: InventoryState = createInventoryState();
  for (const item of input.items) {
    const placed = applyCommand(inventory, {
      type: 'Place',
      instance: { instanceId: item.instanceId, definitionId: item.definitionId, tier: item.tier },
      anchor: item.anchor,
      rotation: item.rotation,
    }, registry.inventoryRegistry, registry.inventoryRules);
    if (!placed.ok) throw new Error(`${placed.code}: ${placed.diagnostic}`);
    inventory = placed.state;
    if (stagedInstanceIds.has(item.instanceId)) {
      const staged = applyCommand(inventory, { type: 'Board-to-Staging', instanceId: item.instanceId }, registry.inventoryRegistry, registry.inventoryRules);
      if (!staged.ok) throw new Error(`${staged.code}: ${staged.diagnostic}`);
      inventory = staged.state;
    }
  }
  return must(resolveCombatantSnapshot({
    combatantId: input.combatantId,
    baseStats: { ...createDefaultBaseCombatantStats(registry.ruleset), ...input.baseStats },
    inventory,
  }, registry));
}

function scenario(id: string) {
  const found = R2B_STUDIO_SCENARIOS.find(entry => entry.id === id);
  if (!found) throw new Error(`Unknown R2B Studio scenario: ${id}`);
  return found;
}

function simulateScenario(id: string, registry: typeof content = content) {
  const fixture = scenario(id);
  const spec = must(createBattleSpec(
    fixture.seed,
    makeSnapshot(fixture.theseus, registry),
    makeSnapshot(fixture.gateward, registry),
    registry,
  ));
  return must(simulateBattle(spec, registry));
}

function withKopisEffect(input: ContentPackageInput, effect: BattleEffect): ContentPackageInput {
  return {
    ...input,
    battleItems: input.battleItems.map(item => item.definitionId !== 'bronze_kopis' ? item : ({
      ...item,
      tiers: item.tiers.map(tier => tier.tier === 1 ? { ...tier, effects: [effect] } : tier),
    })),
  };
}

function eventCount(result: ReturnType<typeof simulateScenario>, type: string): number {
  return result.events.filter(event => String(event.type) === type).length;
}

function extraActivations(result: ReturnType<typeof simulateScenario>) {
  return result.events.filter(event => event.type === 'activation' && event.data.activationKind === 'extra');
}

describe('AB-R2B end-to-end simulator integration', () => {
  it('creates a real marked Storm chain; an unlinked layout cannot request an extra activation', () => {
    const linked = simulateScenario('storm-chain-linked');
    const unlinked = simulateScenario('storm-chain-unlinked');
    const requests = linked.events.filter(event => String(event.type) === 'extraActivationRequested');
    const linkedExtras = extraActivations(linked);

    expect(linked.outcome.type).not.toBe('simulationError');
    expect(unlinked.outcome.type).not.toBe('simulationError');
    expect(requests.length).toBeGreaterThan(0);
    expect(linkedExtras.length).toBeGreaterThan(0);
    expect(eventCount(unlinked, 'extraActivationRequested')).toBe(0);
    expect(extraActivations(unlinked)).toHaveLength(0);

    const extrasByRoot = new Map<string, number>();
    for (const activation of linkedExtras) {
      const source = activation.source && 'combatantId' in activation.source ? activation.source : undefined;
      const key = `${activation.rootEventId}\u0000${source?.combatantId ?? ''}\u0000${source?.itemInstanceId ?? ''}`;
      extrasByRoot.set(key, (extrasByRoot.get(key) ?? 0) + 1);
    }
    expect([...extrasByRoot.values()].every(count => count === 1)).toBe(true);
    for (const activation of linkedExtras) {
      expect(requests.some(request => request.rootEventId === activation.rootEventId)).toBe(true);
    }
  });

  it('does not resolve staged Storm targets for an otherwise valid trigger chain', () => {
    const linked = scenario('storm-chain-linked');
    const theseus = makeSnapshot(linked.theseus, content, new Set(['fixture-thunderstone']));
    const gateward = makeSnapshot(linked.gateward);
    const spec = must(createBattleSpec(linked.seed, theseus, gateward, content));
    const result = must(simulateBattle(spec, content));

    expect(theseus.activeItems.map(item => item.definitionId)).not.toContain('thunderstone');
    expect(result.events.filter(event => String(event.type) === 'extraActivationRequested')).toHaveLength(0);
    expect(extraActivations(result)).toHaveLength(0);
  });

  it('replays canonical results across repeated runs, combatant order and content-array order', () => {
    const fixture = scenario('storm-chain-linked');
    const theseus = makeSnapshot(fixture.theseus);
    const gateward = makeSnapshot(fixture.gateward);
    const spec = must(createBattleSpec(fixture.seed, theseus, gateward, content));
    const first = must(simulateBattle(spec, content));
    const repeated = must(simulateBattle(spec, content));
    const reverse = must(simulateBattle(must(createBattleSpec(fixture.seed, gateward, theseus, content)), content));
    const reorderedContent = must(ContentRegistry.create({
      ...R2B_FIXTURE_CONTENT_INPUT,
      inventoryDefinitions: [...R2B_FIXTURE_CONTENT_INPUT.inventoryDefinitions].reverse(),
      battleItems: [...R2B_FIXTURE_CONTENT_INPUT.battleItems].reverse(),
    }));
    const reordered = must(simulateBattle(must(createBattleSpec(
      fixture.seed,
      makeSnapshot(fixture.theseus, reorderedContent),
      makeSnapshot(fixture.gateward, reorderedContent),
      reorderedContent,
    )), reorderedContent));

    expect(serializeBattleResult(first)).toBe(serializeBattleResult(repeated));
    expect(serializeBattleResult(first)).toBe(serializeBattleResult(reverse));
    expect(serializeBattleResult(first)).toBe(serializeBattleResult(reordered));
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.events)).toBe(true);
  });

  it('executes every named Studio scenario through the real simulator without fixture-only special cases', () => {
    const results = new Map(R2B_STUDIO_SCENARIOS.map(fixture => [fixture.id, simulateScenario(fixture.id)]));
    for (const [id, result] of results) {
      expect(result.outcome.type, id).not.toBe('simulationError');
      expect(result.durationMs, id).toBeGreaterThan(0);
      expect(result.events[result.events.length - 1]?.type, id).toBe('battleEnd');
    }
    expect(extraActivations(results.get('root-cycle')!)).not.toHaveLength(0);
    expect(eventCount(results.get('poison-bleed')!, 'statusTick')).toBeGreaterThan(0);
    expect(eventCount(results.get('healing-to-armor')!, 'conversionResolved')).toBeGreaterThan(0);
  });

  it('keeps mirrored dynamic builds symmetric across fixed seeds', () => {
    const fixture = scenario('storm-chain-linked');
    const firstBuild = { ...fixture.theseus, combatantId: 'alpha' };
    const secondBuild = { ...fixture.theseus, combatantId: 'beta' };

    for (const seedOffset of Array.from({ length: 12 }, (_, index) => index)) {
      const seed = (fixture.seed + seedOffset) >>> 0;
      const alpha = makeSnapshot(firstBuild);
      const beta = makeSnapshot(secondBuild);
      const result = must(simulateBattle(must(createBattleSpec(seed, alpha, beta, content)), content));
      const alphaStats = result.itemStats.filter(row => row.combatantId === 'alpha').map(({ combatantId: _id, ...row }) => row);
      const betaStats = result.itemStats.filter(row => row.combatantId === 'beta').map(({ combatantId: _id, ...row }) => row);

      expect(result.outcome.type).not.toBe('simulationError');
      expect(result.finalStates[0].hpMilli).toBe(result.finalStates[1].hpMilli);
      expect(alphaStats).toEqual(betaStats);
    }
  });

  it('rejects R2B-only effect fields, triggers, and actions in the R1B and R2A registries', () => {
    const dynamicEffect: BattleEffect = {
      id: 'legacy-must-reject-r2b',
      trigger: 'onStatusApplied',
      action: { type: 'applyStatus', target: 'opponent', status: 'poison', stacks: 1 },
      conditions: [{ type: 'eventStatus', status: 'shock' }],
      chanceBps: 5_000,
      internalCooldownMs: 1_000,
    };

    expect(ContentRegistry.create(withKopisEffect(FIXTURE_CONTENT_INPUT, dynamicEffect))).toMatchObject({
      ok: false,
      code: 'INVALID_EFFECT',
    });
    expect(ContentRegistry.create(withKopisEffect(R2A_FIXTURE_CONTENT_INPUT, dynamicEffect))).toMatchObject({
      ok: false,
      code: 'INVALID_EFFECT',
    });
  });

  it('allows the uncapped extreme fixture but reports intentionally exceeded reaction budgets as errors', () => {
    const stress = scenario('extreme-stack');
    const stressSnapshot = makeSnapshot(stress.theseus);
    expect(stressSnapshot.resolvedStats.startingArmorMilli).toBeGreaterThanOrEqual(15_000_000);
    expect(stressSnapshot.resolvedStats.activationRateBps).toBeGreaterThanOrEqual(100_000);
    expect(simulateScenario('extreme-stack').outcome.type).not.toBe('simulationError');

    const limitedContent = must(ContentRegistry.create({
      ...R2B_FIXTURE_CONTENT_INPUT,
      contentVersion: `${R2B_FIXTURE_CONTENT_INPUT.contentVersion}-reaction-budget-test`,
      ruleset: { ...R2B_FIXTURE_CONTENT_INPUT.ruleset, maxReactionsPerRoot: 1 },
    }));
    const failure = simulateScenario('storm-chain-linked', limitedContent);

    expect(failure.outcome).toMatchObject({ type: 'simulationError', code: 'REACTION_BUDGET_EXCEEDED' });
    expect(failure.outcome.type).not.toBe('victory');
    expect(failure.outcome.type).not.toBe('draw');
    expect(failure.outcome.type).not.toBe('timeout');
    expect(eventCount(failure, 'simulationError')).toBe(1);
  });
});
