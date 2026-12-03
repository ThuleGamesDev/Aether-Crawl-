import { describe, expect, it } from 'vitest';
import {
  ContentRegistry,
  R2A_FIXTURE_CONTENT,
  R2A_FIXTURE_CONTENT_INPUT,
  FIXTURE_CONTENT,
  createBattleSpec,
  createDefaultBaseCombatantStats,
  resolveCombatantSnapshot,
  resolveEffectiveCooldownMs,
  serializeBattleResult,
  simulateBattle,
  validateCombatantSnapshot,
  type BattleItemDefinition,
  type BattleEffect,
  type BattleSynergyRule,
  type CombatantSnapshot,
  type ContentPackageInput,
} from '../autobattler';
import { applyCommand, createInventoryState, type InventoryState } from '../autobattler/inventory';

if (!R2A_FIXTURE_CONTENT.ok) throw new Error(R2A_FIXTURE_CONTENT.diagnostic);
if (!FIXTURE_CONTENT.ok) throw new Error(FIXTURE_CONTENT.diagnostic);
const content = R2A_FIXTURE_CONTENT.value;
const legacyContent = unwrap(FIXTURE_CONTENT);

type PlacementSpec = Readonly<{
  definitionId: string;
  instanceId: string;
  x: number;
  y: number;
  rotation?: 0 | 1 | 2 | 3;
  stage?: boolean;
}>;

function unwrap<T>(result: { ok: true; value: T } | { ok: false; code: string; diagnostic: string }): T {
  if (!result.ok) throw new Error(result.code + ': ' + result.diagnostic);
  return result.value;
}

function inventory(specs: readonly PlacementSpec[], registry = content): InventoryState {
  let state = createInventoryState();
  for (const spec of specs) {
    const placed = applyCommand(state, {
      type: 'Place',
      instance: { instanceId: spec.instanceId, definitionId: spec.definitionId, tier: 1 },
      anchor: { x: spec.x, y: spec.y },
      rotation: spec.rotation ?? 0,
    }, registry.inventoryRegistry, registry.inventoryRules);
    if (!placed.ok) throw new Error(placed.code + ': ' + placed.diagnostic);
    state = placed.state;
    if (spec.stage) {
      const staged = applyCommand(state, { type: 'Board-to-Staging', instanceId: spec.instanceId }, registry.inventoryRegistry, registry.inventoryRules);
      if (!staged.ok) throw new Error(staged.code + ': ' + staged.diagnostic);
      state = staged.state;
    }
  }
  return state;
}

function snapshot(
  combatantId: string,
  specs: readonly PlacementSpec[],
  overrides: Partial<ReturnType<typeof createDefaultBaseCombatantStats>> = {},
  registry = content,
): CombatantSnapshot {
  return unwrap(resolveCombatantSnapshot({
    combatantId,
    baseStats: { ...createDefaultBaseCombatantStats(registry.ruleset), ...overrides },
    inventory: inventory(specs, registry),
  }, registry));
}

function runBattle(hero: CombatantSnapshot, opponent: CombatantSnapshot, seed = 41, registry = content) {
  const spec = unwrap(createBattleSpec(seed, hero, opponent, registry));
  return unwrap(simulateBattle(spec, registry));
}

function item(snapshotValue: CombatantSnapshot, instanceId: string) {
  const resolved = snapshotValue.activeItems.find(candidate => candidate.instanceId === instanceId);
  if (!resolved) throw new Error('Missing active item ' + instanceId + '.');
  return resolved;
}

describe('AB-R2A snapshot and battle integration', () => {
  it('resolves global weapon damage once and the emitted event uses that exact value', () => {
    const hero = snapshot('hero', [
      { definitionId: 'war_standard', instanceId: 'standard', x: 0, y: 0 },
      { definitionId: 'bronze_kopis', instanceId: 'kopis', x: 4, y: 0 },
    ]);
    const resolvedKopis = item(hero, 'kopis');
    expect(resolvedKopis.synergyBonuses?.damageBonusBps).toBe(500);
    expect(resolvedKopis.effects.find(effect => effect.id === 'slash')?.action).toMatchObject({
      type: 'damage', amountMilli: 8_400,
    });
    expect(resolvedKopis.synergyContributions).toEqual([expect.objectContaining({
      sourceInstanceId: 'standard', ruleId: 'war_weapon_damage', matchedInstanceId: 'kopis',
      recipientInstanceId: 'kopis', amountBps: 500,
    })]);

    const result = runBattle(hero, snapshot('enemy', []));
    const directHit = result.events.find(event => event.type === 'damage' && event.source &&
      'itemInstanceId' in event.source && event.source.itemInstanceId === 'kopis' && event.source.effectId === 'slash');
    expect(directHit?.data.rawAmountMilli).toBe(8_400);
    expect(result.outcome.type).toBe('victory');
  });

  it('applies matched local rate alongside global rate without changing initial delay or global HUD stats', () => {
    const hero = snapshot('hero', [
      { definitionId: 'thunderforged_xiphos', instanceId: 'stormblade', x: 0, y: 0 },
      { definitionId: 'aeolus_token', instanceId: 'wind-token', x: 1, y: 1 },
    ], { activationRateBps: 1_500 });
    expect(item(hero, 'stormblade').synergyBonuses?.activationRateBps).toBe(800);
    // The global rate contains the base stat and passive token only; the local 8% belongs to this timer.
    expect(hero.resolvedStats.activationRateBps).toBe(2_500);

    const result = runBattle(hero, snapshot('enemy', []));
    const initial = result.events.find(event => event.type === 'itemTimerScheduled' && event.source &&
      'itemInstanceId' in event.source && event.source.itemInstanceId === 'stormblade' && event.data.reason === 'initial');
    expect(initial?.data).toMatchObject({ dueAtMs: 1_800 });
    const next = result.events.find(event => event.type === 'itemTimerScheduled' && event.source &&
      'itemInstanceId' in event.source && event.source.itemInstanceId === 'stormblade' && event.data.reason === 'activation');
    // ceil(2500ms * 10000 / (10000 + 1500 base + 1000 passive + 800 local)).
    expect(next?.data.cooldownMs).toBe(1_880);
  });

  it('combines temporary global modifiers with local rate at the next scheduling point', () => {
    const source = R2A_FIXTURE_CONTENT_INPUT;
    const haste: BattleEffect = {
      id: 'temporary-haste',
      trigger: 'onActivate',
      action: { type: 'modifyStat', target: 'self', stat: 'activationRateBps', amountBps: 1_000, durationMs: 5_000, stacking: 'refresh' },
    };
    const input: ContentPackageInput = {
      ...source,
      contentVersion: source.contentVersion + '-temporary-rate-test',
      battleItems: source.battleItems.map(itemDefinition => itemDefinition.definitionId === 'thunderforged_xiphos'
        ? { ...itemDefinition, tiers: itemDefinition.tiers.map(tier => tier.tier === 1
          ? { ...tier, effects: [...tier.effects, haste] }
          : tier) }
        : itemDefinition),
    };
    const hasteContent = unwrap(ContentRegistry.create(input));
    const hero = snapshot('hero', [
      { definitionId: 'thunderforged_xiphos', instanceId: 'stormblade', x: 0, y: 0 },
      { definitionId: 'aeolus_token', instanceId: 'wind-token', x: 1, y: 1 },
    ], { activationRateBps: 1_500 }, hasteContent);
    const result = runBattle(hero, snapshot('enemy', [], {}, hasteContent), 43, hasteContent);
    const next = result.events.find(event => event.type === 'itemTimerScheduled' && event.source &&
      'itemInstanceId' in event.source && event.source.itemInstanceId === 'stormblade' && event.data.reason === 'activation');
    // 2500 global + 1000 temporary + 800 item-local; ceil(2500ms * 10000 / 14300).
    expect(next?.data.cooldownMs).toBe(1_749);
    expect(result.events.find(event => event.type === 'modifierApplied' && event.source &&
      'itemInstanceId' in event.source && event.source.itemInstanceId === 'stormblade')?.data.totalRateBps).toBe(3_500);
  });

  it('allows an R2A global rate below -100% when every timed item has a positive combined denominator', () => {
    const source = R2A_FIXTURE_CONTENT_INPUT;
    const localRateRule: BattleSynergyRule = {
      id: 'relay_timed_item_rate',
      selector: { geometry: 'global' },
      recipient: 'eachMatch',
      modifier: { stat: 'activationRateBps', operation: 'addPerMatch', amountBps: 3_000 },
    };
    const slowdown = (id: string): BattleEffect => ({
      id,
      trigger: 'onActivate',
      action: { type: 'modifyStat', target: 'self', stat: 'activationRateBps', amountBps: -6_000, durationMs: 5_000, stacking: 'refresh' },
    });
    const input: ContentPackageInput = {
      ...source,
      contentVersion: source.contentVersion + '-negative-global-rate-test',
      battleItems: source.battleItems.map(itemDefinition => {
        if (itemDefinition.definitionId === 'war_standard') {
          return { ...itemDefinition, tiers: itemDefinition.tiers.map(tier => tier.tier === 1 ? { ...tier, synergies: [localRateRule] } : tier) };
        }
        if (itemDefinition.definitionId === 'wind_bell') {
          return { ...itemDefinition, tiers: itemDefinition.tiers.map(tier => tier.tier === 1 ? { ...tier, effects: [slowdown('wind_slow')] } : tier) };
        }
        if (itemDefinition.definitionId === 'bronze_kopis') {
          return { ...itemDefinition, tiers: itemDefinition.tiers.map(tier => tier.tier === 1
            ? { ...tier, effects: [...tier.effects, slowdown('kopis_slow')] }
            : tier) };
        }
        return itemDefinition;
      }),
    };
    const negativeRateContent = unwrap(ContentRegistry.create(input));
    const hero = snapshot('hero', [
      { definitionId: 'war_standard', instanceId: 'standard', x: 0, y: 0 },
      { definitionId: 'bronze_kopis', instanceId: 'kopis', x: 3, y: 0 },
      { definitionId: 'wind_bell', instanceId: 'bell', x: 4, y: 0 },
    ], {}, negativeRateContent);
    expect(item(hero, 'kopis').synergyBonuses?.activationRateBps).toBe(3_000);
    expect(item(hero, 'bell').synergyBonuses?.activationRateBps).toBe(3_000);

    const result = runBattle(hero, snapshot('enemy', [], {}, negativeRateContent), 45, negativeRateContent);
    expect(result.outcome.type).not.toBe('simulationError');
    expect(result.events.find(event => event.type === 'modifierApplied' && event.data.totalRateBps === -12_000)).toBeDefined();
    const kopisTimer = result.events.find(event => event.type === 'itemTimerScheduled' && event.source &&
      'itemInstanceId' in event.source && event.source.itemInstanceId === 'kopis' && event.data.reason === 'activation');
    const windBellTimer = result.events.find(event => event.type === 'itemTimerScheduled' && event.source &&
      'itemInstanceId' in event.source && event.source.itemInstanceId === 'bell' && event.data.reason === 'activation');
    expect(kopisTimer?.data.cooldownMs).toBe(12_000);
    expect(windBellTimer?.data.cooldownMs).toBe(90_000);
  });

  it('applies armor and healing bonuses only to their matching action types', () => {
    const defense = snapshot('hero', [
      { definitionId: 'aegis_link', instanceId: 'link', x: 0, y: 0 },
      { definitionId: 'bronze_aspis', instanceId: 'shield', x: 2, y: 0 },
    ]);
    expect(item(defense, 'shield').synergyBonuses?.armorBonusBps).toBe(1_500);
    expect(item(defense, 'shield').effects.find(effect => effect.id === 'guard')?.action).toEqual({
      type: 'grantArmor', target: 'self', amountMilli: 9_200,
    });
    expect(item(defense, 'shield').effects.find(effect => effect.id === 'brace')?.action).toEqual({
      type: 'grantArmor', target: 'self', amountMilli: 1_150,
    });
    const defenseResult = runBattle(defense, snapshot('enemy', []));
    expect(defenseResult.events.find(event => event.type === 'armorGained' && event.source &&
      'itemInstanceId' in event.source && event.source.itemInstanceId === 'shield')?.data.amountMilli).toBe(9_200);

    const sustain = snapshot('sustain', [
      { definitionId: 'laurel_of_apollo', instanceId: 'laurel', x: 0, y: 0 },
      { definitionId: 'healing_lyre', instanceId: 'lyre', x: 1, y: 0 },
    ]);
    expect(item(sustain, 'lyre').synergyBonuses?.healingBonusBps).toBe(1_200);
    expect(item(sustain, 'lyre').effects.find(effect => effect.id === 'song')?.action).toMatchObject({
      type: 'heal', amountMilli: 5_600,
    });
  });

  it('leaves burn ticks unchanged when direct damage receives a synergy bonus', () => {
    const hero = snapshot('hero', [
      { definitionId: 'hephaestus_ember', instanceId: 'ember', x: 0, y: 0 },
      { definitionId: 'cinder_charm', instanceId: 'cinder', x: 1, y: 1 },
    ]);
    expect(item(hero, 'ember').synergyBonuses?.damageBonusBps).toBe(1_000);
    expect(item(hero, 'ember').effects.find(effect => effect.id === 'ember')?.action).toMatchObject({
      type: 'damage', amountMilli: 7_700,
    });
    expect(item(hero, 'ember').effects.find(effect => effect.id === 'burn')?.action).toMatchObject({
      type: 'applyStatus', damagePerStackMilli: 1_500,
    });
    const result = runBattle(hero, snapshot('enemy', []));
    expect(result.events.find(event => event.type === 'damage' && event.source &&
      'itemInstanceId' in event.source && event.source.itemInstanceId === 'ember' && event.source.effectId === 'ember')?.data.rawAmountMilli)
      .toBe(7_700);
    expect(result.events.find(event => event.type === 'statusTick')?.data.damageMilli).toBe(1_500);
  });

  it('uses identical results across 48 fixed seeds and reversed combatant order', () => {
    const hero = snapshot('hero', [
      { definitionId: 'war_standard', instanceId: 'standard', x: 0, y: 0 },
      { definitionId: 'bronze_kopis', instanceId: 'kopis', x: 4, y: 0 },
    ]);
    const enemy = snapshot('enemy', []);
    for (let seed = 0; seed < 48; seed++) {
      const forward = runBattle(hero, enemy, seed);
      const reversed = runBattle(enemy, hero, seed);
      expect(serializeBattleResult(forward)).toBe(serializeBattleResult(reversed));
    }
  });

  it('produces a measurable replay delta for the same items in adjacent and separated layouts', () => {
    const adjacent = snapshot('hero', [
      { definitionId: 'hephaestus_ember', instanceId: 'ember', x: 0, y: 0 },
      { definitionId: 'cinder_charm', instanceId: 'cinder', x: 1, y: 1 },
    ]);
    const separated = snapshot('hero', [
      { definitionId: 'hephaestus_ember', instanceId: 'ember', x: 0, y: 0 },
      { definitionId: 'cinder_charm', instanceId: 'cinder', x: 5, y: 4 },
    ]);
    const lowHpOpponent = (combatantId: string) => snapshot(combatantId, [], {
      maxHpMilli: 7_500,
      startingHpMilli: 7_500,
    });
    const adjacentResult = runBattle(adjacent, lowHpOpponent('adjacent-enemy'));
    const separatedResult = runBattle(separated, lowHpOpponent('separated-enemy'));
    const firstDirectHit = (result: ReturnType<typeof runBattle>) => result.events.find(event => event.type === 'damage' &&
      event.source && 'itemInstanceId' in event.source && event.source.itemInstanceId === 'ember' && event.source.effectId === 'ember');

    expect(firstDirectHit(adjacentResult)?.data.rawAmountMilli).toBe(7_700);
    expect(firstDirectHit(separatedResult)?.data.rawAmountMilli).toBe(7_000);
    expect(adjacentResult.outcome.type).toBe('victory');
    expect(separatedResult.outcome.type).toBe('victory');
    expect(adjacentResult.durationMs).toBe(1_000);
    expect(separatedResult.durationMs).toBe(2_000);
  });

  it('resolves extreme random damage ranges without changing legacy one-word draws', () => {
    const source = R2A_FIXTURE_CONTENT_INPUT;
    const hugeRule: BattleSynergyRule = {
      id: 'war_weapon_damage', selector: { geometry: 'global', affinity: 'war', kind: 'weapon' },
      recipient: 'eachMatch', modifier: { stat: 'damageBonusBps', operation: 'addPerMatch', amountBps: 20_000_000_000 },
    };
    const input: ContentPackageInput = {
      ...source,
      contentVersion: source.contentVersion + '-wide-range-test',
      battleItems: source.battleItems.map(itemDefinition => itemDefinition.definitionId === 'war_standard'
        ? { ...itemDefinition, tiers: itemDefinition.tiers.map(tier => tier.tier === 1 ? { ...tier, synergies: [hugeRule] } : tier) }
        : itemDefinition),
    };
    const wideRangeContent = unwrap(ContentRegistry.create(input));
    const attacker = snapshot('hero', [
      { definitionId: 'war_standard', instanceId: 'standard', x: 0, y: 0 },
      { definitionId: 'thunderforged_xiphos', instanceId: 'xiphos', x: 4, y: 0 },
    ], {}, wideRangeContent);
    const expectedBounds = item(attacker, 'xiphos').effects.find(effect => effect.id === 'strike')?.action;
    expect(expectedBounds).toMatchObject({ minAmountMilli: 24_000_012_000, maxAmountMilli: 32_000_016_000 });
    const first = runBattle(attacker, snapshot('enemy', [], {}, wideRangeContent), 77, wideRangeContent);
    const repeat = runBattle(attacker, snapshot('enemy', [], {}, wideRangeContent), 77, wideRangeContent);
    const hit = first.events.find(event => event.type === 'damage' && event.source &&
      'itemInstanceId' in event.source && event.source.itemInstanceId === 'xiphos' && event.source.effectId === 'strike');
    expect(hit?.data.rawAmountMilli).toBeGreaterThanOrEqual(24_000_012_000);
    expect(hit?.data.rawAmountMilli).toBeLessThanOrEqual(32_000_016_000);
    expect(serializeBattleResult(first)).toBe(serializeBattleResult(repeat));
    expect(resolveEffectiveCooldownMs(1_000, -10_000, 0, 50)).toMatchObject({ ok: false, code: 'INVALID_RATE' });
    expect(resolveEffectiveCooldownMs(1_000, Number.MAX_SAFE_INTEGER, 1, 50)).toMatchObject({ ok: false, code: 'ARITHMETIC_OVERFLOW' });
    expect(resolveEffectiveCooldownMs(1_000, 1_000_000, 0, 50)).toEqual({ ok: true, value: 50 });
  });

  it('excludes staged matches and rejects tampered resolved contributions and action values', () => {
    const hero = snapshot('hero', [
      { definitionId: 'war_standard', instanceId: 'standard', x: 0, y: 0 },
      { definitionId: 'bronze_kopis', instanceId: 'kopis', x: 4, y: 0, stage: true },
    ]);
    expect(hero.activeItems.map(candidate => candidate.instanceId)).toEqual(['standard']);
    expect(item(hero, 'standard').synergyContributions).toEqual([]);

    const valid = snapshot('hero2', [
      { definitionId: 'war_standard', instanceId: 'standard2', x: 0, y: 0 },
      { definitionId: 'bronze_kopis', instanceId: 'kopis2', x: 4, y: 0 },
    ]);
    const forgedBonus = structuredClone(valid) as unknown as {
      activeItems: Array<{ instanceId: string; synergyBonuses?: { damageBonusBps: number } }>;
    };
    forgedBonus.activeItems.find(candidate => candidate.instanceId === 'kopis2')!.synergyBonuses!.damageBonusBps = 0;
    expect(validateCombatantSnapshot(forgedBonus, content)).toMatchObject({ ok: false, code: 'INVALID_SNAPSHOT' });

    const forgedAction = structuredClone(valid) as unknown as {
      activeItems: Array<{ instanceId: string; effects: Array<{ id: string; action: { amountMilli: number } }> }>;
    };
    forgedAction.activeItems.find(candidate => candidate.instanceId === 'kopis2')!.effects[0].action.amountMilli = 12_000;
    expect(validateCombatantSnapshot(forgedAction, content)).toMatchObject({ ok: false, code: 'INVALID_SNAPSHOT' });
  });

  it('allows extreme but safe bonuses and reports scaled action overflow as an invalid build', () => {
    const source = R2A_FIXTURE_CONTENT_INPUT;
    const extremeRule: BattleSynergyRule = {
      id: 'war_weapon_damage', selector: { geometry: 'global', affinity: 'war', kind: 'weapon' },
      recipient: 'eachMatch', modifier: { stat: 'damageBonusBps', operation: 'addPerMatch', amountBps: 1_000_000 },
    };
    const extremeInput: ContentPackageInput = {
      ...source,
      contentVersion: source.contentVersion + '-extreme-test',
      battleItems: source.battleItems.map(itemDefinition => itemDefinition.definitionId === 'war_standard'
        ? { ...itemDefinition, tiers: itemDefinition.tiers.map(tier => tier.tier === 1 ? { ...tier, synergies: [extremeRule] } : tier) }
        : itemDefinition),
    };
    const extremeContent = unwrap(ContentRegistry.create(extremeInput));
    const extreme = snapshot('extreme', [
      { definitionId: 'war_standard', instanceId: 'standard', x: 0, y: 0 },
      { definitionId: 'bronze_kopis', instanceId: 'kopis', x: 4, y: 0 },
    ], {}, extremeContent);
    expect(item(extreme, 'kopis').effects[0].action).toMatchObject({ amountMilli: 808_000 });

    const overflowInput: ContentPackageInput = {
      ...extremeInput,
      contentVersion: source.contentVersion + '-overflow-test',
      battleItems: extremeInput.battleItems.map(itemDefinition => itemDefinition.definitionId === 'bronze_kopis'
        ? { ...itemDefinition, tiers: itemDefinition.tiers.map(tier => tier.tier === 1
          ? { ...tier, effects: tier.effects.map(effect => effect.id === 'slash'
            ? { ...effect, action: { ...effect.action, amountMilli: Number.MAX_SAFE_INTEGER } as typeof effect.action }
            : effect) }
          : tier) }
        : itemDefinition),
    };
    const overflowContent = unwrap(ContentRegistry.create(overflowInput));
    const overflowState = inventory([
      { definitionId: 'war_standard', instanceId: 'standard', x: 0, y: 0 },
      { definitionId: 'bronze_kopis', instanceId: 'kopis', x: 4, y: 0 },
    ], overflowContent);
    const failed = resolveCombatantSnapshot({
      combatantId: 'overflow', baseStats: createDefaultBaseCombatantStats(overflowContent.ruleset), inventory: overflowState,
    }, overflowContent);
    expect(failed).toMatchObject({ ok: false, code: 'INVALID_SNAPSHOT' });
  });

  it('keeps the existing R1B package versioned and synergy-free', () => {
    expect(legacyContent.ruleset.version).not.toBe(content.ruleset.version);
    expect(legacyContent.getBattleItem('bronze_kopis')?.tiers[0].synergies).toBeUndefined();
    const legacyHero = unwrap(resolveCombatantSnapshot({
      combatantId: 'legacy-hero',
      baseStats: createDefaultBaseCombatantStats(legacyContent.ruleset),
      inventory: inventory([{ definitionId: 'bronze_kopis', instanceId: 'legacy-kopis', x: 0, y: 0 }], legacyContent),
    }, legacyContent));
    const currentEnemy = snapshot('current-enemy', []);
    expect(createBattleSpec(41, legacyHero, currentEnemy, content)).toMatchObject({ ok: false });
  });
});
