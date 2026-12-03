import { describe, expect, it } from 'vitest';
import {
  ContentRegistry,
  R2A_FIXTURE_CONTENT,
  R2A_FIXTURE_CONTENT_INPUT,
  createBattleSpec,
  createDefaultBaseCombatantStats,
  resolveCombatantSnapshot,
  simulateBattle,
  type CombatantSnapshot,
  type ContentPackageInput,
} from '../autobattler';
import { applyCommand, createInventoryState, type InventoryState } from '../autobattler/inventory';

if (!R2A_FIXTURE_CONTENT.ok) throw new Error(R2A_FIXTURE_CONTENT.diagnostic);
const content = R2A_FIXTURE_CONTENT.value;

type ItemPlacement = Readonly<{ definitionId: string; instanceId: string; x: number; y: number; rotation?: 0 | 1 | 2 | 3 }>;
type NamedLayoutPair = Readonly<{ name: string; active: readonly ItemPlacement[]; separated: readonly ItemPlacement[] }>;

/** These fixed two-layout examples are test recipes, not production balance claims. */
const BUILD_PAIRS: readonly NamedLayoutPair[] = [
  {
    name: 'Storm speed',
    active: [
      { definitionId: 'thunderforged_xiphos', instanceId: 'stormblade', x: 0, y: 0 },
      { definitionId: 'aeolus_relay', instanceId: 'relay', x: 1, y: 0 },
    ],
    separated: [
      { definitionId: 'thunderforged_xiphos', instanceId: 'stormblade', x: 0, y: 0 },
      { definitionId: 'aeolus_relay', instanceId: 'relay', x: 4, y: 0 },
    ],
  },
  {
    name: 'Earth defense',
    active: [
      { definitionId: 'aegis_link', instanceId: 'aegis', x: 0, y: 0 },
      { definitionId: 'bronze_aspis', instanceId: 'shield', x: 2, y: 0 },
    ],
    separated: [
      { definitionId: 'aegis_link', instanceId: 'aegis', x: 0, y: 0 },
      { definitionId: 'bronze_aspis', instanceId: 'shield', x: 4, y: 0 },
    ],
  },
  {
    name: 'Light sustain',
    active: [
      { definitionId: 'laurel_of_apollo', instanceId: 'laurel', x: 0, y: 0 },
      { definitionId: 'healing_lyre', instanceId: 'lyre', x: 1, y: 0 },
    ],
    separated: [
      { definitionId: 'laurel_of_apollo', instanceId: 'laurel', x: 5, y: 0 },
      { definitionId: 'healing_lyre', instanceId: 'lyre', x: 0, y: 0 },
    ],
  },
];

const R2A_EXTREME_STRESS_BUILD: readonly ItemPlacement[] = [
  { definitionId: 'war_standard', instanceId: 'stress-standard', x: 0, y: 0 },
  { definitionId: 'bronze_kopis', instanceId: 'stress-kopis', x: 4, y: 0 },
];

function must<T>(result: { ok: true; value: T } | { ok: false; code: string; diagnostic: string }): T {
  if (!result.ok) throw new Error(`${result.code}: ${result.diagnostic}`);
  return result.value;
}

function makeInventory(items: readonly ItemPlacement[], registry = content): InventoryState {
  let state = createInventoryState();
  for (const item of items) {
    const result = applyCommand(state, {
      type: 'Place',
      instance: { instanceId: item.instanceId, definitionId: item.definitionId, tier: 1 },
      anchor: { x: item.x, y: item.y },
      rotation: item.rotation ?? 0,
    }, registry.inventoryRegistry, registry.inventoryRules);
    if (!result.ok) throw new Error(`${result.code}: ${result.diagnostic}`);
    state = result.state;
  }
  return state;
}

function makeSnapshot(id: string, items: readonly ItemPlacement[], registry = content): CombatantSnapshot {
  return must(resolveCombatantSnapshot({
    combatantId: id,
    baseStats: createDefaultBaseCombatantStats(registry.ruleset),
    inventory: makeInventory(items, registry),
  }, registry));
}

function action(item: CombatantSnapshot['activeItems'][number], effectId: string) {
  return item.effects.find(effect => effect.id === effectId)?.action;
}

describe('AB-R2A reproducible layout pairs', () => {
  it('uses the same items in active and separated Storm speed layouts', () => {
    const pair = BUILD_PAIRS.find(value => value.name === 'Storm speed')!;
    const active = makeSnapshot('storm-active', pair.active);
    const separated = makeSnapshot('storm-separated', pair.separated);
    expect(active.activeItems.map(item => item.definitionId).sort()).toEqual(separated.activeItems.map(item => item.definitionId).sort());
    expect(active.activeItems.find(item => item.instanceId === 'stormblade')?.synergyBonuses?.activationRateBps).toBe(800);
    expect(separated.activeItems.find(item => item.instanceId === 'stormblade')?.synergyBonuses?.activationRateBps).toBe(0);
  });

  it('uses the same items in active and separated Earth defense layouts', () => {
    const pair = BUILD_PAIRS.find(value => value.name === 'Earth defense')!;
    const active = makeSnapshot('earth-active', pair.active);
    const separated = makeSnapshot('earth-separated', pair.separated);
    expect(active.activeItems.find(item => item.instanceId === 'shield')?.synergyBonuses?.armorBonusBps).toBe(1_500);
    expect(separated.activeItems.find(item => item.instanceId === 'shield')?.synergyBonuses?.armorBonusBps).toBe(0);
    expect(action(active.activeItems.find(item => item.instanceId === 'shield')!, 'guard')).toMatchObject({ amountMilli: 9_200 });
    expect(action(separated.activeItems.find(item => item.instanceId === 'shield')!, 'guard')).toMatchObject({ amountMilli: 8_000 });
  });

  it('uses the same items in active and separated Light sustain layouts', () => {
    const pair = BUILD_PAIRS.find(value => value.name === 'Light sustain')!;
    const active = makeSnapshot('light-active', pair.active);
    const separated = makeSnapshot('light-separated', pair.separated);
    expect(active.activeItems.find(item => item.instanceId === 'lyre')?.synergyBonuses?.healingBonusBps).toBe(1_200);
    expect(separated.activeItems.find(item => item.instanceId === 'lyre')?.synergyBonuses?.healingBonusBps).toBe(0);
    expect(action(active.activeItems.find(item => item.instanceId === 'lyre')!, 'song')).toMatchObject({ amountMilli: 5_600 });
    expect(action(separated.activeItems.find(item => item.instanceId === 'lyre')!, 'song')).toMatchObject({ amountMilli: 5_000 });
  });

  it('runs a named extreme stress build without artificial balance caps or false technical errors', () => {
    const stressRule = {
      id: 'war_weapon_damage',
      selector: { geometry: 'global' as const, affinity: 'war' as const, kind: 'weapon' as const },
      recipient: 'eachMatch' as const,
      modifier: { stat: 'damageBonusBps' as const, operation: 'addPerMatch' as const, amountBps: 1_000_000 },
    };
    const stressInput: ContentPackageInput = {
      ...R2A_FIXTURE_CONTENT_INPUT,
      contentVersion: `${R2A_FIXTURE_CONTENT_INPUT.contentVersion}-extreme-stress-10000-percent`,
      battleItems: R2A_FIXTURE_CONTENT_INPUT.battleItems.map(itemDefinition => itemDefinition.definitionId === 'war_standard'
        ? { ...itemDefinition, tiers: itemDefinition.tiers.map(tier => tier.tier === 1 ? { ...tier, synergies: [stressRule] } : tier) }
        : itemDefinition),
    };
    const stressContent = must(ContentRegistry.create(stressInput));
    const hero = makeSnapshot('stress-hero', R2A_EXTREME_STRESS_BUILD, stressContent);
    const kopis = hero.activeItems.find(item => item.instanceId === 'stress-kopis')!;
    expect(kopis.synergyBonuses?.damageBonusBps).toBe(1_000_000);
    expect(action(kopis, 'slash')).toMatchObject({ type: 'damage', amountMilli: 808_000 });

    const opponent = makeSnapshot('stress-opponent', [] , stressContent);
    const spec = must(createBattleSpec(7, hero, opponent, stressContent));
    const result = must(simulateBattle(spec, stressContent));
    expect(result.outcome.type).not.toBe('simulationError');
    expect(result.events.find(event => event.type === 'damage' && event.source &&
      'itemInstanceId' in event.source && event.source.itemInstanceId === 'stress-kopis')?.data.rawAmountMilli).toBe(808_000);
  });
});

export const R2A_EXAMPLE_BUILD_PAIR_NAMES = BUILD_PAIRS.map(pair => pair.name);
export const R2A_EXTREME_STRESS_BUILD_NAME = '10,000% War Standard damage to each global War weapon';
