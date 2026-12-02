import { describe, expect, it } from 'vitest';
import {
  ContentRegistry, FIXTURE_CONTENT, FIXTURE_CONTENT_INPUT,
  createBattleSpec, resolveCombatantSnapshot, serializeBattleResult, simulateBattle, validateBattleSpec,
  type BattleItemDefinition, type BattleRuleset, type CombatantSnapshot, type ContentPackageInput,
} from '../autobattler';
import {
  applyCommand, createInventoryState, type InventoryState,
} from '../autobattler/inventory';

if (!FIXTURE_CONTENT.ok) throw new Error(FIXTURE_CONTENT.diagnostic);
const content = FIXTURE_CONTENT.value;

const baseStats = {
  maxHpMilli: 100_000,
  startingHpMilli: 100_000,
  maxStaminaMilli: 60_000,
  startingStaminaMilli: 60_000,
  staminaRegenerationPerSecondMilli: 6_000,
  startingArmorMilli: 0,
  activationRateBps: 0,
};

function unwrap<T>(result: { ok: true; value: T } | { ok: false; code: string; diagnostic: string }): T {
  if (!result.ok) throw new Error(result.code + ': ' + result.diagnostic);
  return result.value;
}

type PlacementSpec = Readonly<{ definitionId: string; instanceId?: string; tier?: number; x?: number; y?: number; stage?: boolean }>;

function makeSnapshot(
  combatantId: string,
  items: readonly PlacementSpec[] = [],
  overrides: Partial<typeof baseStats> = {},
  registry: typeof content = content,
): CombatantSnapshot {
  const inventoryRegistry = registry.inventoryRegistry;
  let state: InventoryState = createInventoryState();
  items.forEach((item, index) => {
    const instanceId = item.instanceId ?? 'item-' + String(index + 1).padStart(2, '0');
    const placed = applyCommand(state, {
      type: 'Place',
      instance: { instanceId, definitionId: item.definitionId, tier: item.tier ?? 1 },
      anchor: { x: item.x ?? index, y: item.y ?? 0 },
      rotation: 0,
    }, inventoryRegistry, registry.inventoryRules);
    if (!placed.ok) throw new Error(placed.code + ': ' + placed.diagnostic);
    state = placed.state;
    if (item.stage) {
      const staged = applyCommand(state, { type: 'Board-to-Staging', instanceId }, inventoryRegistry, registry.inventoryRules);
      if (!staged.ok) throw new Error(staged.code + ': ' + staged.diagnostic);
      state = staged.state;
    }
  });
  return unwrap(resolveCombatantSnapshot({ combatantId, baseStats: { ...baseStats, ...overrides }, inventory: state }, registry));
}

function makeContent(
  edits: Readonly<Record<string, (item: BattleItemDefinition) => BattleItemDefinition>> = {},
  ruleEdits: Partial<BattleRuleset> = {},
): typeof content {
  const source = FIXTURE_CONTENT_INPUT;
  const input: ContentPackageInput = {
    contentVersion: source.contentVersion + '-test',
    inventoryRules: source.inventoryRules,
    inventoryDefinitions: source.inventoryDefinitions,
    battleItems: source.battleItems.map(item => edits[item.definitionId]?.(item) ?? item),
    ruleset: { ...source.ruleset, ...ruleEdits, version: source.ruleset.version + '-test' },
  };
  return unwrap(ContentRegistry.create(input));
}

function editTier(
  edit: (tier: BattleItemDefinition['tiers'][number]) => BattleItemDefinition['tiers'][number],
): (item: BattleItemDefinition) => BattleItemDefinition {
  return item => ({ ...item, tiers: item.tiers.map(tier => tier.tier === 1 ? edit(tier) : tier) });
}

function battle(
  first: CombatantSnapshot,
  second: CombatantSnapshot,
  seed = 41,
  registry: typeof content = content,
) {
  const spec = unwrap(createBattleSpec(seed, first, second, registry));
  return unwrap(simulateBattle(spec, registry));
}

describe('AB-R1B content and build snapshots', () => {
  it('uses the R1A registry and only placed items; duplicates remain independent timers', () => {
    const snapshot = makeSnapshot('hero', [
      { definitionId: 'bronze_kopis', instanceId: 'kopis-b', x: 1 },
      { definitionId: 'bronze_kopis', instanceId: 'kopis-a', x: 0 },
      { definitionId: 'aeolus_token', instanceId: 'staged-token', x: 2, stage: true },
      { definitionId: 'bronze_kopis', instanceId: 'staged-kopis', x: 3, stage: true },
    ]);
    expect(snapshot.activeItems.map(item => item.instanceId)).toEqual(['kopis-a', 'kopis-b']);
    expect(snapshot.resolvedStats.activationRateBps).toBe(0);
    const enemy = makeSnapshot('enemy');
    const result = battle(snapshot, enemy);
    expect(result.events.filter(event => event.type === 'activation' && event.timeMs === 0 &&
      event.source && 'combatantId' in event.source && event.source.combatantId === 'hero')).toHaveLength(2);
    const activations = result.itemStats.filter(stat => stat.combatantId === 'hero').map(stat => stat.acceptedActivations);
    expect(activations[0]).toBeGreaterThan(0);
    expect(activations[0]).toBe(activations[1]);
    expect(result.events.some(event => event.type === 'itemTimerScheduled' && event.source &&
      'itemInstanceId' in event.source && ['staged-kopis', 'staged-token'].includes(event.source.itemInstanceId ?? ''))).toBe(false);
  });

  it('resolves passive bonuses and freezes copied inputs', () => {
    const inputState = createInventoryState();
    const placed = applyCommand(inputState, {
      type: 'Place', instance: { instanceId: 'token', definitionId: 'aeolus_token', tier: 3 },
      anchor: { x: 0, y: 0 }, rotation: 0,
    }, content.inventoryRegistry, content.inventoryRules);
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    const input = { combatantId: 'hero', baseStats: { ...baseStats }, inventory: placed.state };
    const snapshot = unwrap(resolveCombatantSnapshot(input, content));
    expect(snapshot.resolvedStats.activationRateBps).toBe(1_500);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.activeItems[0].effects)).toBe(true);
    const original = JSON.stringify(snapshot);
    (input.inventory.instances[0] as { tier: number }).tier = 5;
    expect(JSON.stringify(snapshot)).toBe(original);
  });

  it('rejects unknown tiers, forged resolved values, mismatched versions and duplicate combatant IDs', () => {
    const valid = makeSnapshot('hero', [{ definitionId: 'bronze_kopis' }]);
    const invalidTier = makeSnapshot;
    expect(() => invalidTier('bad-tier', [{ definitionId: 'bronze_kopis', tier: 6 }])).toThrow();
    const forged = JSON.parse(JSON.stringify(valid)) as CombatantSnapshot;
    (forged.activeItems[0] as { cooldownMs: number }).cooldownMs = 50;
    expect(validateBattleSpec({
      seed: 1, contentVersion: content.contentVersion, rulesetVersion: content.ruleset.version,
      combatants: [forged, makeSnapshot('enemy')],
    }, content)).toMatchObject({ ok: false, code: 'INVALID_SNAPSHOT' });
    expect(validateBattleSpec({
      seed: 1, contentVersion: 'old', rulesetVersion: content.ruleset.version,
      combatants: [valid, makeSnapshot('enemy')],
    }, content)).toMatchObject({ ok: false, code: 'INVALID_BATTLE_SPEC' });
    expect(createBattleSpec(1, valid, valid, content)).toMatchObject({ ok: false, code: 'INVALID_BATTLE_SPEC' });
    expect(createBattleSpec(-1, valid, makeSnapshot('enemy'), content)).toMatchObject({ ok: false, code: 'INVALID_BATTLE_SPEC' });
  });

  it('rejects unknown actions and broken content cross-references', () => {
    const invalidAction = ContentRegistry.create({
      ...FIXTURE_CONTENT_INPUT,
      battleItems: FIXTURE_CONTENT_INPUT.battleItems.map(item => item.definitionId !== 'bronze_kopis' ? item : ({
        ...item,
        tiers: item.tiers.map(tier => tier.tier !== 1 ? tier : ({
          ...tier,
          effects: [{ id: 'bad', trigger: 'onActivate', action: { type: 'warp', target: 'opponent' } }],
        })),
      })),
    });
    expect(invalidAction).toMatchObject({ ok: false, code: 'INVALID_EFFECT' });
    const missingGeometry = ContentRegistry.create({
      ...FIXTURE_CONTENT_INPUT,
      battleItems: FIXTURE_CONTENT_INPUT.battleItems.map(item => item.definitionId === 'bronze_kopis'
        ? { ...item, definitionId: 'missing' } : item),
    });
    expect(missingGeometry).toMatchObject({ ok: false, code: 'UNKNOWN_DEFINITION' });
    const missingCombat = ContentRegistry.create({
      ...FIXTURE_CONTENT_INPUT,
      battleItems: FIXTURE_CONTENT_INPUT.battleItems.slice(1),
    });
    expect(missingCombat).toMatchObject({ ok: false, code: 'MISSING_BATTLE_ITEM' });
  });

  it('resolves content and input order canonically', () => {
    const reversed = ContentRegistry.create({
      ...FIXTURE_CONTENT_INPUT,
      inventoryDefinitions: [...FIXTURE_CONTENT_INPUT.inventoryDefinitions].reverse(),
      battleItems: [...FIXTURE_CONTENT_INPUT.battleItems].reverse(),
    });
    const reordered = unwrap(reversed);
    const first = makeSnapshot('hero', [{ definitionId: 'bronze_kopis', instanceId: 'z', x: 1 }, { definitionId: 'bronze_kopis', instanceId: 'a', x: 0 }]);
    const second = makeSnapshot('enemy', [{ definitionId: 'bronze_kopis', instanceId: 'x' }]);
    const otherFirst = makeSnapshot('hero', [{ definitionId: 'bronze_kopis', instanceId: 'z', x: 1 }, { definitionId: 'bronze_kopis', instanceId: 'a', x: 0 }], {}, reordered);
    const otherSecond = makeSnapshot('enemy', [{ definitionId: 'bronze_kopis', instanceId: 'x' }], {}, reordered);
    expect(battle(first, second)).toEqual(battle(otherFirst, otherSecond, 41, reordered));
    const permutedInventory = {
      ...first.inventory,
      unlockedCells: [...first.inventory.unlockedCells].reverse(),
      placements: [...first.inventory.placements].reverse(),
      instances: [...first.inventory.instances].reverse(),
    };
    expect(unwrap(resolveCombatantSnapshot({
      combatantId: first.combatantId, baseStats: first.baseStats, inventory: permutedInventory,
    }, content))).toEqual(first);
  });
});

describe('AB-R1B deterministic scheduling and simultaneous resolution', () => {
  it('returns byte-equivalent canonical results for the same spec and seed', () => {
    const first = makeSnapshot('hero', [{ definitionId: 'bronze_xiphos', instanceId: 'sword' }]);
    const second = makeSnapshot('enemy');
    const result = battle(first, second, 0x1234abcd);
    const repeat = battle(first, second, 0x1234abcd);
    expect(serializeBattleResult(result)).toBe(serializeBattleResult(repeat));
    const firstDamage = result.events.find(event => event.type === 'damage' && event.source && 'itemInstanceId' in event.source)?.data.rawAmountMilli;
    const differentSeed = battle(first, second, 0x1234abce);
    const otherDamage = differentSeed.events.find(event => event.type === 'damage' && event.source && 'itemInstanceId' in event.source)?.data.rawAmountMilli;
    expect(firstDamage).not.toBe(otherDamage);
  });

  it('is slot independent and has no mirrored identical-build advantage across seeds', () => {
    for (let seed = 0; seed < 48; seed++) {
      const first = makeSnapshot('alpha', [{ definitionId: 'bronze_kopis', instanceId: 'weapon' }]);
      const second = makeSnapshot('beta', [{ definitionId: 'bronze_kopis', instanceId: 'weapon' }]);
      const normal = battle(first, second, seed);
      const swapped = battle(second, first, seed);
      expect(normal.outcome).toEqual({ type: 'draw' });
      expect(serializeBattleResult(normal)).toBe(serializeBattleResult(swapped));
    }
  });

  it('reserves same-time stamina costs in stable item order and retries without charging or procs', () => {
    const hero = makeSnapshot('hero', [
      { definitionId: 'bronze_kopis', instanceId: 'b' },
      { definitionId: 'bronze_kopis', instanceId: 'a', x: 1 },
    ], { startingStaminaMilli: 3_000 });
    const enemy = makeSnapshot('enemy');
    const result = battle(hero, enemy);
    const atZero = result.events.filter(event => event.timeMs === 0 && event.type === 'activation');
    expect(atZero).toHaveLength(1);
    expect(atZero[0].source).toMatchObject({ itemInstanceId: 'a' });
    expect(result.events.some(event => event.type === 'activationRejected' && event.source && 'itemInstanceId' in event.source && event.source.itemInstanceId === 'b')).toBe(true);
    expect(result.events.filter(event => event.timeMs === 0 && event.type === 'resourceChanged' && event.source &&
      'itemInstanceId' in event.source && event.source.itemInstanceId === 'b')).toHaveLength(0);
    expect(result.events.find(event => event.type === 'regeneration' && event.timeMs === 100 && event.targetCombatantId === 'hero')?.data.amountMilli).toBe(600);
    const bStats = result.itemStats.find(stat => stat.itemInstanceId === 'b')!;
    expect(bStats.acceptedActivations).toBeGreaterThan(0);
    expect(bStats.failedActivationAttempts).toBeGreaterThan(0);

    const regenContent = makeContent({
      bronze_kopis: editTier(tier => ({ ...tier, initialDelayMs: 100 })),
    });
    const regenerated = battle(
      makeSnapshot('hero', [{ definitionId: 'bronze_kopis', instanceId: 'blade' }], { startingStaminaMilli: 1_500 }, regenContent),
      makeSnapshot('enemy', [], {}, regenContent), 12, regenContent,
    );
    const regenIndex = regenerated.events.findIndex(event => event.type === 'regeneration' && event.timeMs === 100 && event.targetCombatantId === 'hero');
    const activationIndex = regenerated.events.findIndex(event => event.type === 'activation' && event.timeMs === 100 &&
      event.source && 'itemInstanceId' in event.source && event.source.itemInstanceId === 'blade');
    expect(regenIndex).toBeGreaterThanOrEqual(0);
    expect(activationIndex).toBeGreaterThan(regenIndex);
    expect(regenerated.events[activationIndex].data.staminaMilli).toBe(100);
  });

  it('applies new armor before physical damage and resolves simultaneous healing with damage', () => {
    const armorResult = battle(
      makeSnapshot('hero', [{ definitionId: 'bronze_aspis', instanceId: 'shield' }]),
      makeSnapshot('enemy', [{ definitionId: 'bronze_kopis', instanceId: 'blade' }]),
    );
    const hit = armorResult.events.find(event => event.type === 'damage' && event.source && 'itemInstanceId' in event.source && event.source.itemInstanceId === 'blade')!;
    expect(hit.data).toMatchObject({ rawAmountMilli: 8_000, armorAbsorbedMilli: 8_000, effectiveHpDamageMilli: 0 });
    expect(hit.data.hpAfterBatchMilli).toBe(100_000);

    const magicContent = makeContent({
      bronze_kopis: editTier(tier => ({ ...tier, effects: [
        { id: 'ember', trigger: 'onActivate', action: { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 8_000 } },
      ] })),
    });
    const magic = battle(
      makeSnapshot('hero', [{ definitionId: 'bronze_aspis', instanceId: 'shield' }], {}, magicContent),
      makeSnapshot('enemy', [{ definitionId: 'bronze_kopis', instanceId: 'wand' }], {}, magicContent),
      1, magicContent,
    );
    const magicHit = magic.events.find(event => event.type === 'damage' && event.source && 'itemInstanceId' in event.source && event.source.itemInstanceId === 'wand')!;
    expect(magicHit.data.armorAbsorbedMilli).toBe(0);
    expect(magicHit.data.hpAfterBatchMilli).toBe(92_000);

    const simultaneousContent = makeContent({
      ambrosia_flask: editTier(tier => ({ ...tier, initialDelayMs: 0, effects: [
        { id: 'heal', trigger: 'onActivate', action: { type: 'heal', target: 'self', amountMilli: 10_000 } },
      ] })),
    });
    const simultaneous = battle(
      makeSnapshot('hero', [{ definitionId: 'ambrosia_flask', instanceId: 'heal' }], { startingHpMilli: 10_000 }, simultaneousContent),
      makeSnapshot('enemy', [{ definitionId: 'bronze_kopis', instanceId: 'hit' }], {}, simultaneousContent),
      7, simultaneousContent,
    );
    expect(simultaneous.events.find(event => event.type === 'healing' && event.timeMs === 0)?.data.hpAfterBatchMilli).toBe(12_000);
    const healingStat = simultaneous.itemStats.find(stat => stat.itemInstanceId === 'heal')!;
    expect(healingStat).toMatchObject({ rawHealingMilli: 10_000, effectiveHealingMilli: 10_000, overhealMilli: 0 });

    const overhealContent = makeContent({
      ambrosia_flask: editTier(tier => ({ ...tier, initialDelayMs: 0, effects: [
        { id: 'heal', trigger: 'onActivate', action: { type: 'heal', target: 'self', amountMilli: 100_000 } },
      ] })),
    });
    const overheal = battle(
      makeSnapshot('hero', [{ definitionId: 'ambrosia_flask', instanceId: 'heal' }], { startingHpMilli: 90_000 }, overhealContent),
      makeSnapshot('enemy', [], {}, overhealContent), 5, overhealContent,
    );
    expect(overheal.events.find(event => event.type === 'healing' && event.timeMs === 0)?.data)
      .toMatchObject({ rawHealingMilli: 100_000, effectiveHealingMilli: 10_000, overhealMilli: 90_000 });
  });

  it('resolves mutual lethal hits as a draw and permits same-batch reaction healing', () => {
    const lethalContent = makeContent({
      bronze_kopis: editTier(tier => ({ ...tier, effects: [
        { id: 'lethal', trigger: 'onActivate', action: { type: 'damage', target: 'opponent', damageType: 'true', amountMilli: 120_000 } },
      ] })),
    });
    const mutual = battle(
      makeSnapshot('alpha', [{ definitionId: 'bronze_kopis', instanceId: 'blade' }], { startingArmorMilli: 15_000 }, lethalContent),
      makeSnapshot('beta', [{ definitionId: 'bronze_kopis', instanceId: 'blade' }], { startingArmorMilli: 15_000 }, lethalContent),
      1, lethalContent,
    );
    expect(mutual.outcome).toEqual({ type: 'draw' });
    expect(mutual.events.filter(event => event.type === 'damage').map(event => event.data)).toEqual([
      expect.objectContaining({ damageType: 'true', armorAbsorbedMilli: 0, effectiveHpDamageMilli: 100_000, overkillMilli: 20_000 }),
      expect.objectContaining({ damageType: 'true', armorAbsorbedMilli: 0, effectiveHpDamageMilli: 100_000, overkillMilli: 20_000 }),
    ]);
    const terminalIndex = mutual.events.findIndex(event => event.type === 'battleEnd');
    expect(mutual.events.slice(terminalIndex + 1).some(event => event.type === 'activation')).toBe(false);

    const rescueContent = makeContent({
      bronze_kopis: editTier(tier => ({ ...tier, effects: [
        { id: 'lethal', trigger: 'onActivate', action: { type: 'damage', target: 'opponent', damageType: 'true', amountMilli: 20_000 } },
      ] })),
      ambrosia_flask: editTier(tier => ({ ...tier, effects: [
        { id: 'last-breath', trigger: 'onDamageTaken', action: { type: 'heal', target: 'self', amountMilli: 15_000 } },
      ] })),
    });
    const rescued = battle(
      makeSnapshot('hero', [{ definitionId: 'ambrosia_flask', instanceId: 'potion' }], { maxHpMilli: 30_000, startingHpMilli: 10_000 }, rescueContent),
      makeSnapshot('enemy', [{ definitionId: 'bronze_kopis', instanceId: 'blade' }], {
        maxStaminaMilli: 2_000, startingStaminaMilli: 2_000, staminaRegenerationPerSecondMilli: 0,
      }, rescueContent),
      2, rescueContent,
    );
    expect(rescued.events.some(event => event.type === 'battleEnd' && event.timeMs === 0)).toBe(false);
    expect(rescued.events.find(event => event.type === 'healing' && event.timeMs === 0)?.data.hpAfterBatchMilli).toBe(15_000);
  });

  it('refreshes Burn by source, ticks sources separately and attributes status damage', () => {
    const result = battle(
      makeSnapshot('hero', [
        { definitionId: 'ember_wand', instanceId: 'fire-a' },
        { definitionId: 'ember_wand', instanceId: 'fire-b', x: 1 },
      ]),
      makeSnapshot('enemy'),
    );
    const burnSources = new Set(result.events.filter(event => event.type === 'statusApplied').map(event =>
      event.source && 'itemInstanceId' in event.source ? event.source.itemInstanceId : ''));
    expect(burnSources).toEqual(new Set(['fire-a', 'fire-b']));
    const burnTicks = result.events.filter(event => event.type === 'statusTick');
    expect(burnTicks.length).toBeGreaterThan(0);
    expect(result.itemStats.filter(stat => stat.statusTicks > 0).map(stat => stat.itemInstanceId).sort()).toEqual(['fire-a', 'fire-b']);

    const refreshContent = makeContent({
      cinder_charm: editTier(tier => ({ ...tier, cooldownMs: 1_000, initialDelayMs: 0, effects: [
        { id: 'cinder', trigger: 'onActivate', action: {
          type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 2,
          damagePerStackMilli: 1, tickIntervalMs: 1_000, durationMs: 2_000,
        } },
      ] })),
    });
    const refreshed = battle(
      makeSnapshot('hero', [{ definitionId: 'cinder_charm', instanceId: 'cinder' }], {}, refreshContent),
      makeSnapshot('enemy', [], { maxHpMilli: 10_000_000, startingHpMilli: 10_000_000 }, refreshContent),
      6, refreshContent,
    );
    expect(refreshed.events.find(event => event.type === 'statusApplied' && event.timeMs === 1_000)?.data)
      .toMatchObject({ refresh: true, stacksAdded: 2, stacksTotal: 3 });

    const stackedContent = makeContent({
      cinder_charm: editTier(tier => ({ ...tier, initialDelayMs: 0, effects: [
        { id: 'cinder', trigger: 'onActivate', action: {
          type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 100_000,
          damagePerStackMilli: 1, tickIntervalMs: 1_000, durationMs: 1_000,
        } },
      ] })),
    });
    const stacked = battle(
      makeSnapshot('hero', [{ definitionId: 'cinder_charm', instanceId: 'cinder' }], {}, stackedContent),
      makeSnapshot('enemy', [], { maxHpMilli: 10_000_000, startingHpMilli: 10_000_000 }, stackedContent),
      8, stackedContent,
    );
    expect(stacked.events.find(event => event.type === 'statusTick')?.data.damageMilli).toBe(100_000);
  });

  it('expires rate modifiers before same-time effects without rescaling a running timer', () => {
    const rateContent = makeContent({
      bronze_kopis: editTier(tier => ({ ...tier, initialDelayMs: 5_000 })),
    });
    const snapshot = makeSnapshot('hero', [
      { definitionId: 'aeolus_token', instanceId: 'token' },
      { definitionId: 'wind_bell', instanceId: 'bell', x: 1 },
      { definitionId: 'bronze_kopis', instanceId: 'kopis', x: 2 },
    ], {}, rateContent);
    const result = battle(snapshot, makeSnapshot('enemy', [], {}, rateContent), 41, rateContent);
    expect(result.events.find(event => event.type === 'modifierExpired' && event.source && 'itemInstanceId' in event.source))
      .toMatchObject({ timeMs: 5_000 });
    expect(result.events.find(event => event.type === 'itemTimerScheduled' && event.source && 'itemInstanceId' in event.source &&
      event.source.itemInstanceId === 'bell' && event.data.reason === 'activation'))
      .toMatchObject({ timeMs: 0, data: { cooldownMs: 6_667, dueAtMs: 6_667 } });
    expect(result.events.find(event => event.type === 'activation' && event.source && 'itemInstanceId' in event.source &&
      event.source.itemInstanceId === 'bell' && event.timeMs === 6_667)).toBeDefined();
    expect(result.events.find(event => event.type === 'itemTimerScheduled' && event.source && 'itemInstanceId' in event.source &&
      event.source.itemInstanceId === 'kopis' && event.data.reason === 'activation'))
      .toMatchObject({ timeMs: 5_000, data: { cooldownMs: 1_091, dueAtMs: 6_091 } });
  });

  it('accepts a due item alongside a lethal Burn tick in the same timestamp batch', () => {
    const simultaneousContent = makeContent({
      ember_wand: editTier(tier => ({ ...tier, initialDelayMs: 0, effects: [
        { id: 'burn', trigger: 'onActivate', action: { type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 1, damagePerStackMilli: 1_500, tickIntervalMs: 1_000, durationMs: 2_000 } },
      ] })),
      bronze_kopis: editTier(tier => ({ ...tier, initialDelayMs: 1_000 })),
    });
    const result = battle(
      makeSnapshot('hero', [{ definitionId: 'ember_wand', instanceId: 'fire' }], {}, simultaneousContent),
      makeSnapshot('enemy', [{ definitionId: 'bronze_kopis', instanceId: 'blade' }], { startingHpMilli: 1_000 }, simultaneousContent),
      9, simultaneousContent,
    );
    expect(result.events.some(event => event.type === 'statusTick' && event.timeMs === 1_000)).toBe(true);
    expect(result.events.some(event => event.type === 'activation' && event.timeMs === 1_000 &&
      event.source && 'itemInstanceId' in event.source && event.source.itemInstanceId === 'blade')).toBe(true);
  });
});

describe('AB-R1B budgets, extremes and replay contract', () => {
  it('supports more than 1000% activation rate and large armor/damage values without balance caps', () => {
    const extremeContent = makeContent({
      aeolus_token: editTier(tier => ({ ...tier, passiveBonuses: { activationRateBps: 100_000 }, effects: [] })),
      bronze_kopis: editTier(tier => ({ ...tier, effects: [
        { id: 'strike', trigger: 'onActivate', action: { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 10_000_000 } },
      ] })),
    });
    const rateItems = Array.from({ length: 11 }, (_, index) => ({
      definitionId: 'aeolus_token', instanceId: 'token-' + index, x: index % 6, y: Math.floor(index / 6),
    }));
    const hero = makeSnapshot('hero', [
      ...rateItems,
      { definitionId: 'bronze_kopis', instanceId: 'blade', x: 5, y: 2 },
    ], { maxHpMilli: 20_000_000, startingHpMilli: 20_000_000, startingArmorMilli: 15_000_000 }, extremeContent);
    const result = battle(hero, makeSnapshot('enemy', [], { maxHpMilli: 20_000_000, startingHpMilli: 20_000_000 }, extremeContent), 3, extremeContent);
    expect(hero.resolvedStats.activationRateBps).toBe(1_100_000);
    expect(result.events.find(event => event.type === 'itemTimerScheduled' && event.source && 'itemInstanceId' in event.source &&
      event.source.itemInstanceId === 'blade' && event.data.reason === 'activation')?.data.cooldownMs).toBe(50);
    expect(result.itemStats.find(stat => stat.itemInstanceId === 'blade')?.rawDamageMilli).toBeGreaterThan(10_000_000);
    expect(result.outcome.type).not.toBe('simulationError');
  });

  it('accepts a negative rate bonus while keeping its cooldown denominator positive', () => {
    const slowed = makeContent({
      aeolus_token: editTier(tier => ({ ...tier, passiveBonuses: { activationRateBps: -5_000 }, effects: [] })),
    });
    const hero = makeSnapshot('hero', [
      { definitionId: 'aeolus_token', instanceId: 'token' },
      { definitionId: 'bronze_kopis', instanceId: 'blade', x: 1 },
    ], {}, slowed);
    const result = battle(hero, makeSnapshot('enemy', [], {}, slowed), 11, slowed);
    expect(result.events.find(event => event.type === 'itemTimerScheduled' && event.source &&
      'itemInstanceId' in event.source && event.source.itemInstanceId === 'blade' && event.data.reason === 'activation'))
      .toMatchObject({ data: { cooldownMs: 2_400, dueAtMs: 2_400 } });
  });

  it('returns a representation error rather than overflowing large simultaneous damage', () => {
    const huge = makeContent({
      bronze_kopis: editTier(tier => ({ ...tier, effects: [
        { id: 'strike', trigger: 'onActivate', action: {
          type: 'damage', target: 'opponent', damageType: 'true', amountMilli: Number.MAX_SAFE_INTEGER,
        } },
      ] })),
    });
    const result = battle(
      makeSnapshot('hero', [
        { definitionId: 'bronze_kopis', instanceId: 'a', x: 0 },
        { definitionId: 'bronze_kopis', instanceId: 'b', x: 1 },
      ], {}, huge),
      makeSnapshot('enemy', [], {}, huge), 1, huge,
    );
    expect(result.outcome).toMatchObject({ type: 'simulationError', code: 'ARITHMETIC_OVERFLOW' });
    expect(result.outcome.type).not.toBe('victory');
  });

  it('reports deterministic event, reaction and scheduler budget errors without a winner', () => {
    const eventLimited = makeContent({}, { maxEventsPerBattle: 2 });
    const eventError = battle(makeSnapshot('hero', [{ definitionId: 'bronze_kopis' }], {}, eventLimited), makeSnapshot('enemy', [], {}, eventLimited), 1, eventLimited);
    expect(eventError.outcome).toMatchObject({ type: 'simulationError', code: 'EVENT_BUDGET_EXCEEDED' });

    const reactionLimited = makeContent({
      bronze_kopis: editTier(tier => ({ ...tier, effects: [
        { id: 'strike', trigger: 'onActivate', action: { type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 1_000 } },
        { id: 'follow', trigger: 'onOwnHit', action: { type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 1_000 } },
      ] })),
    }, { maxReactionsPerRoot: 1 });
    const reactionError = battle(
      makeSnapshot('hero', [{ definitionId: 'bronze_kopis', instanceId: 'blade' }], {}, reactionLimited),
      makeSnapshot('enemy', [{ definitionId: 'bronze_aspis', instanceId: 'shield' }], {}, reactionLimited), 1, reactionLimited,
    );
    expect(reactionError.outcome).toMatchObject({ type: 'simulationError', code: 'REACTION_BUDGET_EXCEEDED' });

    const schedulerLimited = makeContent({}, { maxSchedulerWork: 1 });
    const schedulerError = battle(makeSnapshot('hero', [], {}, schedulerLimited), makeSnapshot('enemy', [], {}, schedulerLimited), 1, schedulerLimited);
    expect(schedulerError.outcome).toMatchObject({ type: 'simulationError', code: 'SCHEDULER_BUDGET_EXCEEDED' });
  });

  it('suppresses repeat listeners only within the causal root and starts a fresh root later', () => {
    const reactionContent = makeContent({
      bronze_kopis: editTier(tier => ({ ...tier, effects: [
        { id: 'strike', trigger: 'onActivate', action: { type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 1_000 } },
        { id: 'follow', trigger: 'onOwnHit', action: { type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 1_000 } },
      ] })),
    });
    const result = battle(
      makeSnapshot('hero', [{ definitionId: 'bronze_kopis', instanceId: 'blade' }], {}, reactionContent),
      makeSnapshot('enemy', [], {}, reactionContent), 1, reactionContent,
    );
    expect(result.events.some(event => event.type === 'reactionSuppressed')).toBe(true);
    const stats = result.itemStats.find(stat => stat.itemInstanceId === 'blade')!;
    expect(stats.reactions).toBeGreaterThan(1);
    const roots = new Set(result.events.filter(event => event.type === 'activation' && event.source && 'itemInstanceId' in event.source)
      .map(event => event.eventId));
    expect(roots.size).toBe(stats.acceptedActivations);
  });

  it('runs Wrath through the inclusive timeout boundary, then returns timeout if both live', () => {
    const longLived = { ...baseStats, maxHpMilli: 100_000_000, startingHpMilli: 100_000_000 };
    const result = battle(
      makeSnapshot('hero', [{ definitionId: 'bronze_aspis', instanceId: 'shield' }], longLived),
      makeSnapshot('enemy', [{ definitionId: 'bronze_aspis', instanceId: 'shield' }], longLived),
    );
    expect(result.outcome).toEqual({ type: 'timeout' });
    expect(result.durationMs).toBe(120_000);
    expect(result.events.filter(event => event.type === 'wrathTick')).toHaveLength(61);
    const wrathTicks = result.events.filter(event => event.type === 'wrathTick');
    expect(wrathTicks[wrathTicks.length - 1]?.timeMs).toBe(120_000);
    expect(result.itemStats.every(stat => stat.reactions === 0)).toBe(true);
    expect(result.itemStats.every(stat => stat.rawDamageMilli === 0)).toBe(true);
  });

  it('handles a full 6-by-5 board of repeated passive items under the event-driven scheduler', () => {
    const fullBoard = Array.from({ length: 30 }, (_, index) => ({
      definitionId: 'aeolus_token', instanceId: 'token-' + String(index).padStart(2, '0'),
      x: index % 6, y: Math.floor(index / 6),
    }));
    const longLived = { maxHpMilli: 100_000_000, startingHpMilli: 100_000_000 };
    const result = battle(makeSnapshot('hero', fullBoard, longLived), makeSnapshot('enemy', fullBoard, longLived));
    expect(result.outcome).toEqual({ type: 'timeout' });
    expect(result.itemStats).toHaveLength(60);
    expect(result.finalStates.every(state => state.activationRateBps === 30_000)).toBe(true);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.events)).toBe(true);
  });

  it('keeps event IDs and causal references valid and statistics equal to emitted events', () => {
    const result = battle(
      makeSnapshot('hero', [{ definitionId: 'bronze_xiphos', instanceId: 'sword' }]),
      makeSnapshot('enemy', [{ definitionId: 'bronze_aspis', instanceId: 'shield' }]),
      30,
    );
    const seen = new Set<string>();
    for (const event of result.events) {
      expect(seen.has(event.eventId)).toBe(false);
      expect(seen.has(event.rootEventId) || event.eventId === event.rootEventId).toBe(true);
      if (event.parentEventId) expect(seen.has(event.parentEventId)).toBe(true);
      seen.add(event.eventId);
    }
    const sword = result.itemStats.find(stat => stat.itemInstanceId === 'sword')!;
    const damage = result.events.filter(event => event.type === 'damage' && event.source && 'itemInstanceId' in event.source && event.source.itemInstanceId === 'sword');
    expect(sword.rawDamageMilli).toBe(damage.reduce((total, event) => total + Number(event.data.rawAmountMilli), 0));
    expect(sword.armorAbsorbedMilli).toBe(damage.reduce((total, event) => total + Number(event.data.armorAbsorbedMilli), 0));
    expect(sword.overkillMilli).toBe(damage.reduce((total, event) => total + Number(event.data.overkillMilli), 0));
  });
});
