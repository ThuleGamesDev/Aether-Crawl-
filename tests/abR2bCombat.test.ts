import { describe, expect, it } from 'vitest';
import {
  ContentRegistry,
  R2B_FIXTURE_CONTENT,
  R2B_FIXTURE_CONTENT_INPUT,
  R2B_STATUS_DEFINITIONS,
  R2B_STUDIO_SCENARIOS,
  createBattleSpec,
  createDefaultBaseCombatantStats,
  resolveCombatantSnapshot,
  simulateBattle,
  type BattleEffect,
  type BattleItemTier,
  type BattleRuleset,
  type CombatantSnapshot,
  type ContentPackageInput,
  type R2BFixtureCombatant,
} from '../autobattler';
import { resolveEffectiveCooldownWithSlowMs } from '../autobattler/combat/cooldown';
import { applyCommand, createInventoryState, type InventoryState } from '../autobattler/inventory';

if (!R2B_FIXTURE_CONTENT.ok) throw new Error(R2B_FIXTURE_CONTENT.diagnostic);
const baseContent = R2B_FIXTURE_CONTENT.value;
type TierPatch = Partial<BattleItemTier>;

function must<T>(result: { ok: true; value: T } | { ok: false; code: string; diagnostic: string }): T {
  if (!result.ok) throw new Error(`${result.code}: ${result.diagnostic}`);
  return result.value;
}

function testContent(
  suffix: string,
  patches: Readonly<Record<string, TierPatch>> = {},
  statusDefinitions: BattleRuleset['statusDefinitions'] = R2B_STATUS_DEFINITIONS,
  rulesPatch: Partial<BattleRuleset> = {},
) {
  const input: ContentPackageInput = {
    ...R2B_FIXTURE_CONTENT_INPUT,
    contentVersion: `${R2B_FIXTURE_CONTENT_INPUT.contentVersion}-${suffix}`,
    ruleset: {
      ...R2B_FIXTURE_CONTENT_INPUT.ruleset,
      maxBattleDurationMs: 2_000,
      wrathStartMs: 2_000,
      ...rulesPatch,
      statusDefinitions,
    },
    battleItems: R2B_FIXTURE_CONTENT_INPUT.battleItems.map(item => {
      const patch = patches[item.definitionId];
      return patch
        ? { ...item, tiers: item.tiers.map(tier => tier.tier === 1 ? { ...tier, ...patch } : tier) }
        : item;
    }),
  };
  return must(ContentRegistry.create(input));
}

function buildSnapshot(combatant: R2BFixtureCombatant, content = baseContent): CombatantSnapshot {
  let inventory: InventoryState = createInventoryState();
  for (const item of combatant.items) {
    const placed = applyCommand(inventory, {
      type: 'Place',
      instance: { instanceId: item.instanceId, definitionId: item.definitionId, tier: item.tier },
      anchor: item.anchor,
      rotation: item.rotation,
    }, content.inventoryRegistry, content.inventoryRules);
    if (!placed.ok) throw new Error(`${placed.code}: ${placed.diagnostic}`);
    inventory = placed.state;
  }
  return must(resolveCombatantSnapshot({
    combatantId: combatant.combatantId,
    baseStats: { ...createDefaultBaseCombatantStats(content.ruleset), ...combatant.baseStats },
    inventory,
  }, content));
}

function simulateBuilds(
  seed: number,
  theseus: R2BFixtureCombatant,
  gateward: R2BFixtureCombatant,
  content: typeof baseContent,
) {
  return must(simulateBattle(must(createBattleSpec(
    seed, buildSnapshot(theseus, content), buildSnapshot(gateward, content), content,
  )), content));
}

function smallBuilds(
  theseusItems: R2BFixtureCombatant['items'],
  gatewardItems: R2BFixtureCombatant['items'] = [],
  theseusBaseStats: R2BFixtureCombatant['baseStats'] = {},
) {
  return {
    theseus: { combatantId: 'theseus', baseStats: theseusBaseStats, items: theseusItems },
    gateward: { combatantId: 'gateward', items: gatewardItems },
  } satisfies { theseus: R2BFixtureCombatant; gateward: R2BFixtureCombatant };
}

function placement(definitionId: string, instanceId: string, x: number, y = 0): R2BFixtureCombatant['items'][number] {
  return { definitionId, instanceId, tier: 1, anchor: { x, y }, rotation: 0 };
}

function scenario(id: string) {
  const found = R2B_STUDIO_SCENARIOS.find(entry => entry.id === id);
  if (!found) throw new Error(`Unknown R2B scenario: ${id}`);
  return found;
}

const statusEventEffect: BattleEffect = {
  id: 'apply-test-burn',
  trigger: 'onActivate',
  action: { type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 2 },
};

describe('AB-R2B Chill cooldown', () => {
  it('applies Chill to the raw rate-adjusted duration before the minimum clamp', () => {
    expect(resolveEffectiveCooldownWithSlowMs(1_000, 100_000, 0, 5_000n, 100))
      .toEqual({ ok: true, value: 137 });
  });

  it('uses BigInt for large stack-derived slow and reports an unsafe scheduled duration', () => {
    expect(resolveEffectiveCooldownWithSlowMs(1, 0, 0, BigInt(Number.MAX_SAFE_INTEGER) * 10_000n, 1))
      .toMatchObject({ ok: false, code: 'ARITHMETIC_OVERFLOW' });
  });

  it('rejects a nonpositive rate denominator', () => {
    expect(resolveEffectiveCooldownWithSlowMs(1_000, -10_000, 0, 0n, 50))
      .toMatchObject({ ok: false, code: 'INVALID_RATE' });
  });
});

describe('AB-R2B simulator status ledger', () => {
  const shortBurn = R2B_STATUS_DEFINITIONS.map(status => status.status === 'burn'
    ? { ...status, durationMs: 1_000, tickIntervalMs: 1_000 }
    : status);
  const copier = {
    cooldownMs: 5_000,
    initialDelayMs: 100,
    staminaCostMilli: 0,
    effects: [statusEventEffect],
  } satisfies TierPatch;

  it('ticks, decays, removes and observes a status at its exact expiry timestamp', () => {
    const content = testContent('same-time-status-removal', {
      bronze_kopis: copier,
      purifying_laurel: {
        cooldownMs: 5_000,
        initialDelayMs: 1_100,
        staminaCostMilli: 0,
        effects: [{
          id: 'cleanse-at-expiry', trigger: 'onActivate',
          action: { type: 'removeStatus', target: 'self', status: 'burn', stacks: 'all' },
          conditions: [{ type: 'statusStacksAtLeast', subject: 'owner', status: 'burn', stacks: 1 }],
        }],
      },
    }, shortBurn);
    const builds = smallBuilds(
      [placement('purifying_laurel', 'cleanser', 0)],
      [placement('bronze_kopis', 'burn-source', 0)],
    );
    const result = simulateBuilds(91, builds.theseus, builds.gateward, content);
    const tick = result.events.find(event => event.type === 'statusTick' && event.timeMs === 1_100);
    const removal = result.events.find(event => event.type === 'statusRemoved' && event.timeMs === 1_100);

    expect(result.outcome.type).not.toBe('simulationError');
    expect(result.events.find(event => event.type === 'statusApplied')?.timeMs).toBe(100);
    expect(tick?.data).toMatchObject({ status: 'burn', stacksBefore: 2, stacksRemoved: 1, stacksAfter: 1 });
    expect(removal?.data).toMatchObject({ status: 'burn', stacksBefore: 1, stacksRemoved: 1, stacksAfter: 0 });
    expect(result.events.some(event => event.type === 'statusExpired' && event.timeMs === 1_100)).toBe(false);
  });

  it('expires a surviving status after its equal-time tick has resolved', () => {
    const content = testContent('same-time-status-expiry', { bronze_kopis: copier }, shortBurn);
    const builds = smallBuilds([], [placement('bronze_kopis', 'burn-source', 0)]);
    const result = simulateBuilds(92, builds.theseus, builds.gateward, content);
    const tickIndex = result.events.findIndex(event => event.type === 'statusTick' && event.timeMs === 1_100);
    const expiryIndex = result.events.findIndex(event => event.type === 'statusExpired' && event.timeMs === 1_100);

    expect(tickIndex).toBeGreaterThan(-1);
    expect(expiryIndex).toBeGreaterThan(tickIndex);
    expect(result.events[expiryIndex]?.data.reason).toBe('durationEnded');
    expect(result.finalStates.find(state => state.combatantId === 'theseus')?.statuses).toHaveLength(0);
  });

  it('keeps already scheduled timers unchanged and applies Chill to the next timer', () => {
    const content = testContent('chill-timer-boundary', {
      poseidons_pearl: {
        cooldownMs: 5_000,
        initialDelayMs: 100,
        staminaCostMilli: 0,
        effects: [{ id: 'self-chill', trigger: 'onActivate', action: { type: 'applyStatus', target: 'self', status: 'chill', stacks: 1 } }],
      },
      bronze_kopis: {
        cooldownMs: 1_000,
        initialDelayMs: 500,
        staminaCostMilli: 0,
        effects: [{ id: 'timer-check', trigger: 'onActivate', action: { type: 'gainResource', target: 'self', resource: 'stamina', amountMilli: 1 } }],
      },
    });
    const builds = smallBuilds([
      placement('poseidons_pearl', 'chill-source', 0),
      placement('bronze_kopis', 'timer-check', 2),
    ]);
    const result = simulateBuilds(97, builds.theseus, builds.gateward, content);
    const timerActivation = result.events.find(event => event.type === 'activation' && event.source &&
      'itemInstanceId' in event.source && event.source.itemInstanceId === 'timer-check');
    const initialTimer = result.events.find(event => event.type === 'itemTimerScheduled' && event.source &&
      'itemInstanceId' in event.source && event.source.itemInstanceId === 'timer-check' && event.data.reason === 'initial');
    const nextTimer = result.events.find(event => event.type === 'itemTimerScheduled' && event.parentEventId === timerActivation?.eventId);

    expect(result.outcome.type).not.toBe('simulationError');
    expect(initialTimer?.data.dueAtMs).toBe(500);
    expect(timerActivation?.timeMs).toBe(500);
    expect(nextTimer?.data).toMatchObject({ dueAtMs: 1_550, cooldownMs: 1_050, reason: 'activation' });
  });
});

describe('AB-R2B conversions and extra activations', () => {
  it('charges full selector expansion against the deterministic scheduler budget', () => {
    const content = testContent('selector-work-budget', {
      zeus_conduit: {
        cooldownMs: 10_000,
        initialDelayMs: 10_000,
        staminaCostMilli: 0,
        effects: [{
          id: 'budgeted-global-selector',
          trigger: 'onDamageDealt',
          action: { type: 'triggerItem', selector: { geometry: 'global' }, select: 'firstMatch' },
        }],
      },
      thunderstone: { initialDelayMs: 100 },
    }, R2B_STATUS_DEFINITIONS, { maxSchedulerWork: 100 });
    const builds = smallBuilds([
      placement('zeus_conduit', 'budget-listener', 0),
      placement('thunderstone', 'budget-source', 2),
    ]);
    const result = simulateBuilds(900, builds.theseus, builds.gateward, content);
    const error = result.events.find(event => event.type === 'simulationError');

    expect(result.outcome).toMatchObject({ type: 'simulationError', code: 'SCHEDULER_BUDGET_EXCEEDED' });
    expect(error?.source).toMatchObject({ itemInstanceId: 'budget-listener', effectId: 'budgeted-global-selector' });
  });

  it('charges status-ledger view and key work against the deterministic scheduler budget', () => {
    const content = testContent('status-ledger-work-budget', {
      zeus_conduit: {
        cooldownMs: 10_000,
        initialDelayMs: 10_000,
        staminaCostMilli: 0,
        effects: [{
          id: 'apply-starting-shock', trigger: 'battleStart',
          action: { type: 'applyStatus', target: 'self', status: 'shock', stacks: 1 },
        }],
      },
    }, R2B_STATUS_DEFINITIONS, { maxSchedulerWork: 1_000 });
    const builds = smallBuilds(Array.from({ length: 20 }, (_, index) =>
      placement('zeus_conduit', `status-ledger-${String(index).padStart(2, '0')}`, index % 6, Math.floor(index / 6))));
    const result = simulateBuilds(899, builds.theseus, builds.gateward, content);

    expect(result.outcome).toMatchObject({ type: 'simulationError', code: 'SCHEDULER_BUDGET_EXCEEDED' });
    expect(result.events[result.events.length - 1]?.type).toBe('battleEnd');
    expect(result.events[result.events.length - 2]?.type).toBe('simulationError');
  });

  it('charges final status projection before battleEnd and omits partial statuses on budget failure', () => {
    const fixture = scenario('poison-bleed');
    const runWithBudget = (maxSchedulerWork: number) => {
      const content = testContent(`final-status-budget-${maxSchedulerWork}`, {}, R2B_STATUS_DEFINITIONS, { maxSchedulerWork });
      return simulateBuilds(fixture.seed, fixture.theseus, fixture.gateward, content);
    };

    let failingBudget = 0;
    let passingBudget = 500_000;
    expect(runWithBudget(passingBudget).outcome.type).not.toBe('simulationError');
    while (failingBudget + 1 < passingBudget) {
      const candidate = Math.floor((failingBudget + passingBudget) / 2);
      if (runWithBudget(candidate).outcome.type === 'simulationError') failingBudget = candidate;
      else passingBudget = candidate;
    }

    const complete = runWithBudget(passingBudget);
    expect(complete.finalStates.some(state => state.statuses.length > 0)).toBe(true);
    const budgetError = runWithBudget(passingBudget - 1);
    expect(budgetError.outcome).toMatchObject({ type: 'simulationError', code: 'SCHEDULER_BUDGET_EXCEEDED' });
    expect(budgetError.finalStates.every(state => state.statuses.length === 0)).toBe(true);
    expect(budgetError.events[budgetError.events.length - 2]?.type).toBe('simulationError');
    expect(budgetError.events[budgetError.events.length - 1]?.type).toBe('battleEnd');
  });

  it('resolves an accepted extra activation before checking a lethal reaction wave', () => {
    const content = testContent('lethal-wave-extra-activation', {
      titans_hammer: { cooldownMs: 2_000, initialDelayMs: 100, staminaCostMilli: 0 },
      bronze_kopis: {
        cooldownMs: 2_000,
        initialDelayMs: 10_000,
        staminaCostMilli: 0,
        effects: [{
          id: 'lethal-counter', trigger: 'onDamageTaken',
          action: { type: 'damage', target: 'opponent', damageType: 'true', amountMilli: 200_000 },
        }],
      },
      zeus_conduit: {
        cooldownMs: 2_000,
        initialDelayMs: 10_000,
        staminaCostMilli: 0,
        effects: [{
          id: 'request-extra-in-lethal-wave', trigger: 'onDamageTaken',
          action: { type: 'triggerItem', selector: { geometry: 'global', affinity: 'storm', kind: 'weapon' }, select: 'firstMatch' },
        }],
      },
      thunderstone: {
        cooldownMs: 2_000,
        initialDelayMs: 10_000,
        staminaCostMilli: 0,
        effects: [{
          id: 'extra-activation-grants-armor', trigger: 'onActivate',
          action: { type: 'grantArmor', target: 'self', amountMilli: 1_234 },
        }],
      },
    });
    const builds = smallBuilds(
      [placement('titans_hammer', 'opening-hammer', 0)],
      [
        placement('bronze_kopis', 'lethal-counter', 0),
        placement('zeus_conduit', 'extra-listener', 2),
        placement('thunderstone', 'reactive-thunderstone', 3),
      ],
    );
    const result = simulateBuilds(901, builds.theseus, builds.gateward, content);
    const lethal = result.events.find(event => event.type === 'damage' && event.data.rawAmountMilli === 200_000);
    const extraActivation = result.events.find(event => event.type === 'activation' && event.data.activationKind === 'extra');
    const extraEffect = result.events.find(event => event.type === 'reactionTriggered' && event.source &&
      'itemInstanceId' in event.source && event.source.itemInstanceId === 'reactive-thunderstone' &&
      event.source.effectId === 'extra-activation-grants-armor');
    const armor = result.events.find(event => event.type === 'armorGained' && event.source &&
      'itemInstanceId' in event.source && event.source.itemInstanceId === 'reactive-thunderstone');
    const battleEnd = result.events.find(event => event.type === 'battleEnd');

    expect(result.outcome).toMatchObject({ type: 'victory', winnerId: 'gateward' });
    expect(extraActivation).toBeDefined();
    expect(extraEffect).toBeDefined();
    expect(armor?.data.amountMilli).toBe(1_234);
    expect(lethal).toBeDefined();
    expect(result.events.indexOf(lethal!)).toBeLessThan(result.events.indexOf(armor!));
    expect(result.events.indexOf(armor!)).toBeLessThan(result.events.indexOf(battleEnd!));
    expect(battleEnd?.eventId).toBe(result.events[result.events.length - 1]?.eventId);
  });

  it('captures conversion input from the immutable pre-wave view', () => {
    const content = testContent('conversion-wave-snapshot', {
      titans_hammer: {
        cooldownMs: 5_000,
        initialDelayMs: 100,
        staminaCostMilli: 0,
        effects: [
          { id: 'gain-armor', trigger: 'onActivate', action: { type: 'grantArmor', target: 'self', amountMilli: 5_000 } },
          {
            id: 'convert-armor', trigger: 'onActivate',
            action: {
              type: 'convertStat', source: { type: 'ownerArmor' },
              output: { type: 'damage', target: 'opponent', damageType: 'physical' },
              numerator: 1, denominator: 1,
            },
          },
        ],
      },
    });
    const builds = smallBuilds([placement('titans_hammer', 'hammer', 0)], [], { startingArmorMilli: 1_000 });
    const result = simulateBuilds(93, builds.theseus, builds.gateward, content);
    const conversion = result.events.find(event => event.type === 'conversionResolved');
    const output = result.events.find(event => event.type === 'damage' && event.parentEventId === conversion?.eventId);

    expect(result.outcome.type).not.toBe('simulationError');
    expect(conversion?.data).toMatchObject({ conversionSource: 'ownerArmor', inputValue: 1_000, outputMilli: 1_000 });
    expect(output?.data.rawAmountMilli).toBe(1_000);
    expect(result.finalStates.find(state => state.combatantId === 'theseus')?.armorMilli).toBe(6_000);
  });

  it('reports conversion arithmetic overflow as simulationError', () => {
    const content = testContent('conversion-overflow', {
      titans_hammer: {
        cooldownMs: 5_000,
        initialDelayMs: 100,
        staminaCostMilli: 0,
        effects: [{
          id: 'overflow-conversion', trigger: 'onActivate',
          action: {
            type: 'convertStat', source: { type: 'ownerArmor' },
            output: { type: 'damage', target: 'opponent', damageType: 'physical' },
            numerator: Number.MAX_SAFE_INTEGER, denominator: 1,
          },
        }],
      },
    });
    const builds = smallBuilds([placement('titans_hammer', 'hammer', 0)], [], { startingArmorMilli: 2 });
    const result = simulateBuilds(94, builds.theseus, builds.gateward, content);

    expect(result.outcome).toMatchObject({ type: 'simulationError', code: 'ARITHMETIC_OVERFLOW' });
    expect(result.events.filter(event => event.type === 'simulationError')).toHaveLength(1);
    const errorIndex = result.events.findIndex(event => event.type === 'simulationError');
    const endIndex = result.events.findIndex(event => event.type === 'battleEnd');
    expect(errorIndex).toBeGreaterThan(-1);
    expect(endIndex).toBe(errorIndex + 1);
    expect(endIndex).toBe(result.events.length - 1);
  });

  it('reserves extra cost after the completed reaction wave and leaves the regular item timer alone', () => {
    const content = testContent('extra-wave-stamina-order', {
      zeus_conduit: {
        cooldownMs: 5_000,
        initialDelayMs: 10_000,
        staminaCostMilli: 0,
        effects: [{
          id: 'request-extra', trigger: 'onStatusApplied',
          action: { type: 'triggerItem', selector: { geometry: 'global', affinity: 'storm', kind: 'weapon' }, select: 'firstMatch' },
          conditions: [{ type: 'eventStatus', status: 'shock' }],
        }],
      },
      thunderstone: {
        cooldownMs: 5_000,
        initialDelayMs: 700,
        staminaCostMilli: 3_000,
        effects: [{ id: 'self-shock', trigger: 'onActivate', action: { type: 'applyStatus', target: 'self', status: 'shock', stacks: 1 } }],
      },
      bronze_kopis: {
        cooldownMs: 5_000,
        initialDelayMs: 10_000,
        staminaCostMilli: 0,
        effects: [{ id: 'wave-stamina', trigger: 'onStatusApplied', action: { type: 'gainResource', target: 'self', resource: 'stamina', amountMilli: 2_000 } }],
      },
    });
    const builds = smallBuilds([
      placement('zeus_conduit', 'conduit', 0),
      placement('thunderstone', 'thunderstone', 2),
      placement('bronze_kopis', 'stamina-source', 4),
    ], [], { startingStaminaMilli: 0 });
    const result = simulateBuilds(95, builds.theseus, builds.gateward, content);
    const request = result.events.find(event => event.type === 'extraActivationRequested');
    const extra = result.events.find(event => event.type === 'activation' && event.data.activationKind === 'extra');
    const regular = result.events.find(event => event.type === 'activation' && event.data.activationKind === 'regular' &&
      event.source && 'itemInstanceId' in event.source && event.source.itemInstanceId === 'thunderstone');

    expect(result.outcome.type).not.toBe('simulationError');
    expect(request?.data).toMatchObject({ result: 'accepted', staminaCostMilli: 3_000, staminaBeforeMilli: 3_200 });
    expect(extra).toBeDefined();
    expect(regular).toBeDefined();
    expect(result.events.some(event => event.type === 'itemTimerScheduled' && event.parentEventId === extra?.eventId)).toBe(false);
    expect(result.events.some(event => event.type === 'itemTimerScheduled' && event.parentEventId === regular?.eventId)).toBe(true);
  });

  it('records duplicate per-root target guards as rejected extra activations', () => {
    const content = testContent('extra-root-target-guard', {
      zeus_conduit: {
        cooldownMs: 5_000,
        initialDelayMs: 10_000,
        staminaCostMilli: 0,
        effects: [{
          id: 'request-extra', trigger: 'onStatusApplied',
          action: { type: 'triggerItem', selector: { geometry: 'global', affinity: 'storm', kind: 'weapon' }, select: 'firstMatch' },
          conditions: [{ type: 'eventStatus', status: 'shock' }],
        }],
      },
      thunderstone: {
        cooldownMs: 5_000,
        initialDelayMs: 700,
        staminaCostMilli: 3_000,
        effects: [{ id: 'self-shock', trigger: 'onActivate', action: { type: 'applyStatus', target: 'self', status: 'shock', stacks: 1 } }],
      },
      bronze_kopis: {
        cooldownMs: 5_000,
        initialDelayMs: 10_000,
        staminaCostMilli: 0,
        effects: [{ id: 'wave-stamina', trigger: 'onStatusApplied', action: { type: 'gainResource', target: 'self', resource: 'stamina', amountMilli: 2_000 } }],
      },
    });
    const builds = smallBuilds([
      placement('zeus_conduit', 'conduit-a', 0),
      placement('zeus_conduit', 'conduit-b', 1),
      placement('thunderstone', 'thunderstone', 2),
      placement('bronze_kopis', 'stamina-source', 4),
    ], [], { startingStaminaMilli: 0 });
    const result = simulateBuilds(96, builds.theseus, builds.gateward, content);
    const guardedRequest = result.events.find(event => event.type === 'extraActivationRequested' &&
      event.data.reason === 'targetAlreadyActivatedForRoot');
    const rejected = result.events.find(event => event.type === 'activationRejected' &&
      event.data.reason === 'targetAlreadyActivatedForRoot');
    const targetStats = result.itemStats.find(row => row.combatantId === 'theseus' && row.itemInstanceId === 'thunderstone');

    expect(result.outcome.type).not.toBe('simulationError');
    expect(guardedRequest?.data.result).toBe('rejected');
    expect(rejected?.data.activationKind).toBe('extra');
    expect(targetStats?.rejectedExtraActivations).toBeGreaterThan(0);
    expect(targetStats?.failedActivationAttempts).toBeGreaterThan(0);
  });

  it('makes chance and internal-cooldown outcomes deterministic and visible', () => {
    const linked = scenario('storm-chain-linked');
    const conduitEffects = R2B_FIXTURE_CONTENT_INPUT.battleItems.find(item => item.definitionId === 'zeus_conduit')!
      .tiers.find(tier => tier.tier === 1)!.effects;
    const effectWith = (patch: Partial<BattleEffect>) => conduitEffects.map(effect => effect.id === 'marked-storm-relay'
      ? { ...effect, ...patch }
      : effect);
    const chanceContent = testContent('chance-always-fails', {
      zeus_conduit: {
        effects: effectWith({ chanceBps: 0 }),
      },
    });
    const chanceFirst = simulateBuilds(linked.seed, linked.theseus, linked.gateward, chanceContent);
    const chanceAgain = simulateBuilds(linked.seed, linked.theseus, linked.gateward, chanceContent);
    const failedProc = chanceFirst.events.find(event => event.type === 'reactionSuppressed' && event.data.reason === 'chanceFailed');
    expect(failedProc?.data).toMatchObject({ conditionsPassed: true, chanceBps: 0 });
    expect(chanceFirst.events.filter(event => event.type === 'extraActivationRequested')).toHaveLength(0);
    expect(chanceFirst.events).toEqual(chanceAgain.events);

    const guaranteedContent = testContent('chance-always-passes', {
      zeus_conduit: { effects: effectWith({ chanceBps: 10_000 }) },
    });
    const guaranteed = simulateBuilds(linked.seed, linked.theseus, linked.gateward, guaranteedContent);
    expect(guaranteed.events.some(event => event.type === 'reactionTriggered' &&
      event.source && 'effectId' in event.source && event.source.effectId === 'marked-storm-relay' &&
      event.data.chanceBps === 10_000)).toBe(true);

    const intermediateContent = testContent('chance-seeded-intermediate', {
      zeus_conduit: { effects: effectWith({ chanceBps: 5_000 }) },
      thunderstone: { cooldownMs: 500, initialDelayMs: 100, staminaCostMilli: 0 },
    });
    const intermediateFirst = simulateBuilds(linked.seed, linked.theseus, linked.gateward, intermediateContent);
    const intermediateAgain = simulateBuilds(linked.seed, linked.theseus, linked.gateward, intermediateContent);
    const procOutcome = (result: typeof intermediateFirst) => result.events.find(event =>
      (event.type === 'reactionTriggered' || event.type === 'reactionSuppressed') && event.source &&
      'effectId' in event.source && event.source.effectId === 'marked-storm-relay' &&
      typeof event.data.chanceRollBps === 'number');
    const seededOutcome = procOutcome(intermediateFirst);
    expect(seededOutcome?.data.chanceRollBps).toBeGreaterThanOrEqual(0);
    expect(seededOutcome?.data.chanceRollBps).toBeLessThan(10_000);
    expect(procOutcome(intermediateAgain)?.data.chanceRollBps).toBe(seededOutcome?.data.chanceRollBps);
    expect(intermediateFirst.events).toEqual(intermediateAgain.events);

    const cooldownContent = testContent('long-internal-cooldown', {
      zeus_conduit: {
        effects: effectWith({ internalCooldownMs: 10_000 }),
      },
      thunderstone: { cooldownMs: 500, initialDelayMs: 100, staminaCostMilli: 0 },
    });
    const cooldownResult = simulateBuilds(linked.seed, linked.theseus, linked.gateward, cooldownContent);
    expect(cooldownResult.events.some(event => event.type === 'reactionSuppressed' && event.data.reason === 'internalCooldown')).toBe(true);
  });
});
