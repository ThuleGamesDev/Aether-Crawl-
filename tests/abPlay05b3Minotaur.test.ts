import { describe, expect, it } from 'vitest';
import {
  ContentRegistry,
  R2B_FIXTURE_CONTENT_INPUT,
  createBattleSpec,
  createDefaultBaseCombatantStats,
  resolveCombatantSnapshot,
  simulateBattle,
  type BattleEffect,
  type BattleRuleset,
  type CombatantSnapshot,
  type ContentPackageInput,
  type MinotaurInterventionRules,
} from '../autobattler';
import { applyCommand, createInventoryState, type InventoryState } from '../autobattler/inventory';
import { EXPEDITION_RESOURCE_RULES, floorContent, floorEncounters, initialFloorBoard, simulateFloorEncounter } from '../autobattler/run/play04';
import { deriveCombatVfx } from '../presentation/autobattler/play/combatVfx';
import { deriveMinotaurHudCue } from '../presentation/autobattler/play/minotaurCue';

function must<T>(result: { ok: true; value: T } | { ok: false; code?: string; diagnostic: string }): T {
  if (!result.ok) throw new Error(`${result.code ?? 'invalid'}: ${result.diagnostic}`);
  return result.value;
}

const shortIntervention: MinotaurInterventionRules = {
  warningLeadMs: 200,
  interventionStartMs: 400,
  pulseIntervalMs: 200,
  basePulseDamageMilli: 500,
  pulseDamageIncreaseMilli: 500,
  hardStopMs: 1_000,
};

function makeContent(
  suffix: string,
  intervention: MinotaurInterventionRules | undefined,
  rulesPatch: Partial<BattleRuleset> = {},
  itemPatch?: (item: ContentPackageInput['battleItems'][number]) => ContentPackageInput['battleItems'][number],
) {
  const ruleset: BattleRuleset = {
    ...R2B_FIXTURE_CONTENT_INPUT.ruleset,
    ...rulesPatch,
    ...(intervention ? { minotaurIntervention: intervention } : { minotaurIntervention: undefined }),
  };
  return must(ContentRegistry.create({
    ...R2B_FIXTURE_CONTENT_INPUT,
    contentVersion: `${R2B_FIXTURE_CONTENT_INPUT.contentVersion}-play05b3-${suffix}`,
    ruleset,
    ...(itemPatch && { battleItems: R2B_FIXTURE_CONTENT_INPUT.battleItems.map(itemPatch) }),
  }));
}

function snapshot(
  content: ReturnType<typeof makeContent> | typeof floorContent,
  combatantId: string,
  options: { hp?: number; maxHp?: number; armor?: number; mana?: number; inventory?: InventoryState; meleeDamageBonusMilli?: number } = {},
): CombatantSnapshot {
  const stats = createDefaultBaseCombatantStats(content.ruleset);
  return must(resolveCombatantSnapshot({
    combatantId,
    inventory: options.inventory ?? createInventoryState(),
    baseStats: {
      ...stats,
      maxHpMilli: options.maxHp ?? stats.maxHpMilli,
      startingHpMilli: options.hp ?? options.maxHp ?? stats.maxHpMilli,
      startingArmorMilli: options.armor ?? 0,
      ...(options.mana !== undefined && { maxManaMilli: options.mana, startingManaMilli: options.mana }),
      ...(options.meleeDamageBonusMilli !== undefined && { meleeDamageBonusMilli: options.meleeDamageBonusMilli }),
    },
  }, content));
}

function place(content: ReturnType<typeof makeContent>, definitionId: string, instanceId: string): InventoryState {
  const result = applyCommand(createInventoryState(), {
    type: 'Place', instance: { instanceId, definitionId, tier: 1 }, anchor: { x: 0, y: 0 }, rotation: 0,
  }, content.inventoryRegistry, content.inventoryRules);
  if (!result.ok) throw new Error(result.diagnostic);
  return result.state;
}

function battle(
  content: ReturnType<typeof makeContent>,
  seed: number,
  first: CombatantSnapshot,
  second: CombatantSnapshot,
  reverse = false,
) {
  const ordered: [CombatantSnapshot, CombatantSnapshot] = reverse ? [second, first] : [first, second];
  return must(simulateBattle(must(createBattleSpec(seed, ordered[0], ordered[1], content)), content));
}

function withFirstTierEffects(itemId: string, effects: readonly BattleEffect[], cooldownMs: number, initialDelayMs: number) {
  return (item: ContentPackageInput['battleItems'][number]) => item.definitionId !== itemId ? item : ({
    ...item,
    tiers: item.tiers.map(tier => tier.tier === 1 ? {
      ...tier, cooldownMs, initialDelayMs, staminaCostMilli: 0, effects,
    } : tier),
  });
}

describe('AB-PLAY05B3 Minotaur intervention', () => {
  it('leaves a normal fast Expedition fight byte-for-byte unchanged before the warning window', () => {
    const north = floorEncounters.find(encounter => encounter.id === 'north-raider')!;
    const seed = 0x504c0000;
    const actual = simulateFloorEncounter(initialFloorBoard, 64_000, north.id);
    const baselineInput = {
      ...R2B_FIXTURE_CONTENT_INPUT,
      contentVersion: `${R2B_FIXTURE_CONTENT_INPUT.contentVersion}-play05b3-unconfigured-baseline`,
      inventoryDefinitions:[...R2B_FIXTURE_CONTENT_INPUT.inventoryDefinitions,floorContent.getInventoryDefinition('labyrinth_bow')!],
      battleItems:[...R2B_FIXTURE_CONTENT_INPUT.battleItems.map(item=>floorContent.getBattleItem(item.definitionId)!),floorContent.getBattleItem('labyrinth_bow')!],
      ruleset:{...R2B_FIXTURE_CONTENT_INPUT.ruleset,...EXPEDITION_RESOURCE_RULES},
    };
    const baselineContent = must(ContentRegistry.create(baselineInput));
    const buildSpec = must(createBattleSpec(seed,
      snapshot(baselineContent, 'hoplite', { hp: 64_000, maxHp: 64_000, mana:15_000, inventory: initialFloorBoard, meleeDamageBonusMilli: 1_000 }),
      snapshot(baselineContent, north.id, { hp: north.hp, maxHp: north.hp, mana:12_000, inventory: north.inventory }), baselineContent));
    const baseline = must(simulateBattle(buildSpec, baselineContent));

    expect(actual.durationMs).toBeLessThan(floorContent.ruleset.minotaurIntervention!.interventionStartMs);
    expect(actual.outcome).toEqual(baseline.outcome);
    expect(actual.durationMs).toBe(baseline.durationMs);
    const stripContentVersion = (events: readonly import('../autobattler').BattleEvent[]) => events.map(event => event.type === 'battleStart'
      ? { ...event, data: { ...event.data, contentVersion: '<ruleset-specific>' } }
      : event);
    expect(stripContentVersion(actual.events)).toEqual(stripContentVersion(baseline.events));
    expect(actual.events.some(event => event.type.startsWith('minotaur'))).toBe(false);
  });

  it('warns, replaces Wrath, bypasses armor and reactions, keeps repeated healing, and hard-stops at capped HP', () => {
    const effects: readonly BattleEffect[] = [
      { id: 'repeated-heal', trigger: 'onActivate', action: { type: 'heal', target: 'self', amountMilli: 500 } },
      { id: 'ordinary-item-hit', trigger: 'onActivate', action: { type: 'damage', target: 'opponent', damageType: 'true', amountMilli: 10 } },
      { id: 'ordinary-heal-proc', trigger: 'onHeal', action: { type: 'grantArmor', target: 'self', amountMilli: 750 },
        conditions: [{ type: 'eventAmountAtLeast', measure: 'effectiveHealingMilli', threshold: 1 }] },
      { id: 'forbidden-hazard-heal', trigger: 'onDamageTaken', action: { type: 'heal', target: 'self', amountMilli: 50_000 } },
      { id: 'forbidden-hazard-reflect', trigger: 'onDamageTaken', action: { type: 'damage', target: 'opponent', damageType: 'true', amountMilli: 50_000 } },
    ];
    const healerContent = makeContent('repeat-heal-hardstop', shortIntervention, {
      maxBattleDurationMs: 2_000,
      wrathStartMs: 200,
      wrathIntervalMs: 100,
    }, withFirstTierEffects('apollos_vessel', effects, 200, 100));
    const result = battle(healerContent, 51,
      snapshot(healerContent, 'theseus', { hp: 2_000, maxHp: 4_000, inventory: place(healerContent, 'apollos_vessel', 'vessel') }),
      snapshot(healerContent, 'gateward', { hp: 4_000, maxHp: 4_000, armor: 5_000 }));
    const pulses = result.events.filter(event => event.type === 'minotaurPulse');
    const hazardDamage = result.events.filter(event => event.type === 'damage' && event.source &&
      'systemId' in event.source && event.source.systemId === 'minotaur-intervention');
    const heals = result.events.filter(event => event.type === 'healing');

    expect(result.events.find(event => event.type === 'minotaurWarning')?.timeMs).toBe(200);
    expect(result.events.find(event => event.type === 'minotaurAppears')?.timeMs).toBe(400);
    expect(result.events.some(event => event.type === 'wrathTick')).toBe(false);
    expect(pulses.map(event => [event.timeMs, event.data.pulse])).toEqual([[400, 1], [600, 2], [800, 3], [1_000, 4]]);
    expect(pulses[pulses.length - 1]?.data).toMatchObject({ hardStop: true, damageMilli: 100_000 });
    expect(heals.some(event => event.timeMs > shortIntervention.interventionStartMs)).toBe(true);
    expect(result.events.some(event => event.type === 'damage' && event.source && 'effectId' in event.source &&
      event.source.effectId === 'ordinary-item-hit' && event.timeMs > shortIntervention.interventionStartMs)).toBe(true);
    expect(result.events.some(event => event.type === 'reactionTriggered' && event.source &&
      'effectId' in event.source && event.source.effectId === 'ordinary-heal-proc')).toBe(true);
    expect(result.events.some(event => event.type === 'reactionTriggered' && event.source &&
      'effectId' in event.source && event.source.effectId?.startsWith('forbidden-hazard'))).toBe(false);
    expect(hazardDamage).toHaveLength(pulses.length * 2);
    expect(hazardDamage.every(event => event.data.damageType === 'true' && event.data.armorAbsorbedMilli === 0 &&
      Number(event.data.effectiveHpDamageMilli) > 0)).toBe(true);
    for (const pulse of pulses) {
      const pulseDamage = hazardDamage.filter(event => event.parentEventId === pulse.eventId);
      expect(pulseDamage).toHaveLength(2);
      expect(pulseDamage.map(event => event.data.rawAmountMilli)).toEqual([pulse.data.damageMilli, pulse.data.damageMilli]);
    }
    expect(result.finalStates.find(state => state.combatantId === 'gateward')?.armorMilli).toBe(5_000);
    expect(result.finalStates.map(state => state.hpMilli)).toEqual([0, 0]);
    expect(result.outcome).toMatchObject({ type: 'victory', reason: 'minotaur-relative-hp' });
  });

  it('uses relative pre-batch HP for simultaneous environmental knockouts without inventing survivor HP', () => {
    const rules = { ...shortIntervention, basePulseDamageMilli: 3_000, pulseDamageIncreaseMilli: 1_000, hardStopMs: 600 };
    const content = makeContent('relative-hp', rules, { maxBattleDurationMs: 2_000, wrathStartMs: 200 });
    const result = battle(content, 7,
      snapshot(content, 'theseus', { hp: 3_000, maxHp: 4_000 }),
      snapshot(content, 'gateward', { hp: 2_500, maxHp: 4_000 }));

    expect(result.events.find(event => event.type === 'minotaurPulse')?.timeMs).toBe(400);
    expect(result.finalStates.map(state => state.hpMilli)).toEqual([0, 0]);
    expect(result.outcome).toEqual({ type: 'victory', winnerId: 'theseus', reason: 'minotaur-relative-hp' });
    expect(result.events[result.events.length - 1]).toMatchObject({ type: 'battleEnd', data: { outcome: 'victory', winnerId: 'theseus', reason: 'minotaur-relative-hp' } });
  });

  it('breaks an exact early exchange tie by seed and stable identities, independent of input side order', () => {
    const knockout = withFirstTierEffects('bronze_kopis', [
      { id: 'same-time-knockout', trigger: 'onActivate', action: { type: 'damage', target: 'opponent', damageType: 'true', amountMilli: 5_000 } },
    ], 500, 100);
    const content = makeContent('early-exchange-tie', shortIntervention, { maxBattleDurationMs: 2_000, wrathStartMs: 200 }, knockout);
    const theseus = snapshot(content, 'theseus', { hp: 4_000, maxHp: 4_000, inventory: place(content, 'bronze_kopis', 'theseus-kopis') });
    const gateward = snapshot(content, 'gateward', { hp: 4_000, maxHp: 4_000, inventory: place(content, 'bronze_kopis', 'gateward-kopis') });
    const unconfigured = makeContent('early-exchange-baseline', undefined, { maxBattleDurationMs: 2_000, wrathStartMs: 200 }, knockout);
    const unconfiguredTheseus = snapshot(unconfigured, 'theseus', { hp: 4_000, maxHp: 4_000, inventory: place(unconfigured, 'bronze_kopis', 'theseus-kopis') });
    const unconfiguredGateward = snapshot(unconfigured, 'gateward', { hp: 4_000, maxHp: 4_000, inventory: place(unconfigured, 'bronze_kopis', 'gateward-kopis') });
    expect(battle(unconfigured, 0, unconfiguredTheseus, unconfiguredGateward).outcome).toEqual({ type: 'draw' });
    const outcomes = new Set<string>();

    for (let seed = 0; seed < 40; seed++) {
      const forward = battle(content, seed, theseus, gateward);
      const reversed = battle(content, seed, theseus, gateward, true);
      expect(forward.durationMs).toBe(100);
      expect(forward.events.some(event => event.type.startsWith('minotaur'))).toBe(false);
      expect(forward.finalStates.map(state => state.hpMilli)).toEqual([0, 0]);
      expect(forward.outcome).toMatchObject({ type: 'victory', reason: 'minotaur-seed-tiebreak' });
      expect(reversed.outcome).toEqual(forward.outcome);
      outcomes.add(forward.outcome.type === 'victory' ? forward.outcome.winnerId : '');
    }
    expect(outcomes).toEqual(new Set(['theseus', 'gateward']));
  });

  it('keeps bounded event-budget failures retryable instead of manufacturing a terminal winner', () => {
    const content = makeContent('event-limit-error', { ...shortIntervention, hardStopMs: 600 }, {
      maxBattleDurationMs: 2_000,
      wrathStartMs: 200,
      maxEventsPerBattle: 8,
    });
    const result = battle(content, 99,
      snapshot(content, 'theseus', { hp: 4_000, maxHp: 4_000 }),
      snapshot(content, 'gateward', { hp: 4_000, maxHp: 4_000 }));

    expect(result.outcome.type).toBe('simulationError');
    expect(result.events.some(event => event.type === 'battleEnd' && event.data.winnerId !== undefined)).toBe(false);
    expect(result.outcome).toMatchObject({ type: 'simulationError', code: 'EVENT_BUDGET_EXCEEDED' });
    expect(result.events.length).toBe(8);
  });

  it('rejects interventions that cannot pulse before timeout or exceed deterministic budgets', () => {
    const tooLate = ContentRegistry.create({
      ...R2B_FIXTURE_CONTENT_INPUT,
      contentVersion: `${R2B_FIXTURE_CONTENT_INPUT.contentVersion}-play05b3-too-late`,
      ruleset: {
        ...R2B_FIXTURE_CONTENT_INPUT.ruleset,
        minotaurIntervention: { ...shortIntervention, interventionStartMs: 119_000, warningLeadMs: 1_000,
          pulseIntervalMs: 1_000, hardStopMs: 120_000 },
      },
    });
    const overBudget = ContentRegistry.create({
      ...R2B_FIXTURE_CONTENT_INPUT,
      contentVersion: `${R2B_FIXTURE_CONTENT_INPUT.contentVersion}-play05b3-over-budget`,
      ruleset: {
        ...R2B_FIXTURE_CONTENT_INPUT.ruleset,
        maxSchedulerWork: 10,
        minotaurIntervention: { ...shortIntervention, hardStopMs: 1_000 },
      },
    });
    expect(tooLate).toMatchObject({ ok: false, code: 'INVALID_RULESET' });
    expect(overBudget).toMatchObject({ ok: false, code: 'INVALID_RULESET' });
  });

  it('keeps the Minotaur cue on the simulation timeline and separates environmental damage from hit VFX', () => {
    const minotaurDamage = {
      eventId: 'mino-hit', timeMs: 400, phase: 'primary', type: 'damage', source: { systemId: 'minotaur-intervention' },
      targetCombatantId: 'theseus', rootEventId: 'mino-pulse', parentEventId: 'mino-pulse', tags: ['environmental'],
      data: { damageType: 'true', rawAmountMilli: 500, effectiveHpDamageMilli: 500, armorAbsorbedMilli: 0, hpAfterBatchMilli: 3_500 },
    } as const;
    const warning = { ...minotaurDamage, eventId: 'warning', timeMs: 200, type: 'minotaurWarning', data: { appearsAtMs: 400 } } as const;
    const appearance = { ...minotaurDamage, eventId: 'appearance', timeMs: 400, type: 'minotaurAppears', data: { firstPulseMs: 400 } } as const;
    const pulse = { ...minotaurDamage, eventId: 'pulse', timeMs: 400, type: 'minotaurPulse', data: { pulse: 1, damageMilli: 500, hardStop: false } } as const;
    const battleEnd = { ...minotaurDamage, eventId: 'ended', timeMs: 500, type: 'battleEnd', phase: 'terminal', data: { outcome: 'victory' } } as const;

    expect(deriveMinotaurHudCue([])).toBeUndefined();
    expect(deriveMinotaurHudCue([warning])).toEqual({ phase: 'warning', eventId: 'warning', eventTimeMs: 200, appearsAtMs: 400 });
    expect(deriveMinotaurHudCue([warning, appearance])).toEqual({ phase: 'appears', eventId: 'appearance', eventTimeMs: 400 });
    expect(deriveMinotaurHudCue([warning, appearance, pulse])).toEqual({ phase: 'active', eventId: 'pulse', eventTimeMs: 400, pulse: 1, damageMilli: 500 });
    expect(deriveMinotaurHudCue([warning, pulse, battleEnd])).toBeUndefined();
    expect(deriveCombatVfx([minotaurDamage])).toEqual([]);
  });
});
