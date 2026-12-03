import { describe, expect, it } from 'vitest';
import {
  ContentRegistry,
  FIXTURE_CONTENT_INPUT,
  R2A_FIXTURE_CONTENT_INPUT,
  R2B_FIXTURE_CONTENT,
  R2B_FIXTURE_CONTENT_INPUT,
  R2B_STUDIO_SCENARIOS,
  R2B_RULESET_VERSION,
  R2B_STATUS_DEFINITIONS,
  createBattleSpec,
  createDefaultBaseCombatantStats,
  resolveCombatantSnapshot,
  type BattleEffect,
  type ContentPackageInput,
} from '../autobattler';
import { applyCommand, createInventoryState, type InventoryState } from '../autobattler/inventory';

if (!R2B_FIXTURE_CONTENT.ok) throw new Error(R2B_FIXTURE_CONTENT.diagnostic);
const r2bContent = R2B_FIXTURE_CONTENT.value;

function replaceKopisEffect(input: ContentPackageInput, effect: BattleEffect): ContentPackageInput {
  return {
    ...input,
    battleItems: input.battleItems.map(item => item.definitionId !== 'bronze_kopis' ? item : ({
      ...item,
      tiers: item.tiers.map(tier => tier.tier === 1 ? { ...tier, effects: [effect] } : tier),
    })),
  };
}

describe('AB-R2B versioned content', () => {
  it('creates a new dynamic package with complete tier data and six central status definitions', () => {
    expect(R2B_FIXTURE_CONTENT.ok).toBe(true);
    if (!R2B_FIXTURE_CONTENT.ok) return;
    expect(R2B_FIXTURE_CONTENT.value.contentVersion).toBe('ab-r2b-dynamic-fixtures-v1');
    expect(R2B_FIXTURE_CONTENT.value.ruleset.version).toBe(R2B_RULESET_VERSION);
    expect(R2B_FIXTURE_CONTENT.value.ruleset.statusDefinitions?.map(status => status.status).sort()).toEqual([
      'bleed', 'burn', 'chill', 'poison', 'regeneration', 'shock',
    ]);
    expect(R2B_STATUS_DEFINITIONS).toHaveLength(6);
    for (const id of [
      'thunderstone', 'zeus_conduit', 'titans_hammer', 'shield_of_retribution', 'venom_fang',
      'bloodletting_kopis', 'poseidons_pearl', 'demeters_seed', 'apollos_vessel', 'purifying_laurel',
    ]) {
      expect(R2B_FIXTURE_CONTENT.value.getBattleItem(id)?.tiers.map(tier => tier.tier)).toEqual([1, 2, 3, 4, 5]);
    }
  });

  it('normalizes inherited R2A Burn effects into the R2B centrally defined status action', () => {
    const item = r2bContent.getBattleItem('hephaestus_ember');
    expect(item?.tiers[0].effects.find(effect => effect.id === 'burn')?.action).toEqual({
      type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 1,
    });
  });

  it('resolves every named Studio scenario through the public inventory and battle build APIs', () => {
    const build = (combatant: (typeof R2B_STUDIO_SCENARIOS)[number]['theseus']) => {
      let inventory: InventoryState = createInventoryState();
      for (const item of combatant.items) {
        const placed = applyCommand(inventory, {
          type: 'Place',
          instance: { instanceId: item.instanceId, definitionId: item.definitionId, tier: item.tier },
          anchor: item.anchor,
          rotation: item.rotation,
        }, r2bContent.inventoryRegistry, r2bContent.inventoryRules);
        if (!placed.ok) throw new Error(`${placed.code}: ${placed.diagnostic}`);
        inventory = placed.state;
      }
      const baseStats = {
        ...createDefaultBaseCombatantStats(r2bContent.ruleset),
        ...combatant.baseStats,
      };
      const snapshot = resolveCombatantSnapshot({ combatantId: combatant.combatantId, baseStats, inventory }, r2bContent);
      if (!snapshot.ok) throw new Error(`${snapshot.code}: ${snapshot.diagnostic}`);
      return snapshot.value;
    };

    for (const scenario of R2B_STUDIO_SCENARIOS) {
      const spec = createBattleSpec(scenario.seed, build(scenario.theseus), build(scenario.gateward), r2bContent);
      expect(spec.ok, scenario.id).toBe(true);
    }
  });

  it('rejects new triggers, effect fields, actions and status rules under legacy versions', () => {
    const invalidEffects: readonly BattleEffect[] = [
      { id: 'new-trigger', trigger: 'battleStart', action: { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 1 } },
      { id: 'new-condition', trigger: 'onOwnHit', action: { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 1 }, conditions: [{ type: 'eventAmountAtLeast', measure: 'effectiveHpDamageMilli', threshold: 1 }] },
      { id: 'new-chance', trigger: 'onOwnHit', action: { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 1 }, chanceBps: 10_000 },
      { id: 'new-icd', trigger: 'onOwnHit', action: { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 1 }, internalCooldownMs: 100 },
      { id: 'new-remove-status', trigger: 'onActivate', action: { type: 'removeStatus', target: 'self', status: 'poison', stacks: 'all' } },
      { id: 'new-convert', trigger: 'onActivate', action: { type: 'convertStat', source: { type: 'ownerArmor' }, output: { type: 'damage', target: 'opponent', damageType: 'physical' }, numerator: 1, denominator: 1 } },
      { id: 'new-item-trigger', trigger: 'onActivate', action: { type: 'triggerItem', selector: { geometry: 'global' }, select: 'firstMatch' } },
      { id: 'new-status-shape', trigger: 'onActivate', action: { type: 'applyStatus', target: 'opponent', status: 'poison', stacks: 1 } },
    ];
    for (const effect of invalidEffects) {
      const r1b = ContentRegistry.create(replaceKopisEffect(FIXTURE_CONTENT_INPUT, effect));
      const r2a = ContentRegistry.create(replaceKopisEffect(R2A_FIXTURE_CONTENT_INPUT, effect));
      expect(r1b.ok).toBe(false);
      expect(r2a.ok).toBe(false);
    }
    const oldRulesWithNewStatusData = ContentRegistry.create({
      ...R2A_FIXTURE_CONTENT_INPUT,
      ruleset: { ...R2A_FIXTURE_CONTENT_INPUT.ruleset, statusDefinitions: R2B_STATUS_DEFINITIONS },
    });
    expect(oldRulesWithNewStatusData.ok).toBe(false);
  });

  it('rejects incompatible condition/trigger combinations and unknown dynamic targets', () => {
    const invalid = ContentRegistry.create(replaceKopisEffect(R2B_FIXTURE_CONTENT_INPUT, {
      id: 'bad-boundary', trigger: 'onHeal',
      action: { type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 1 },
      conditions: [{ type: 'eventAmountAtLeast', measure: 'armorAbsorbedMilli', threshold: 1 }],
    }));
    expect(invalid).toMatchObject({ ok: false, code: 'INVALID_CONDITION' });

    const unknownTarget = ContentRegistry.create({
      ...R2B_FIXTURE_CONTENT_INPUT,
      contentVersion: 'ab-r2b-dynamic-fixtures-v1-unknown-selector',
      battleItems: R2B_FIXTURE_CONTENT_INPUT.battleItems.map(item => item.definitionId !== 'zeus_conduit' ? item : ({
        ...item,
        tiers: item.tiers.map(tier => tier.tier !== 1 ? tier : ({
          ...tier,
          effects: tier.effects.map(effect => effect.id !== 'marked-storm-relay' ? effect : ({
            ...effect,
            action: { type: 'triggerItem', selector: { geometry: 'global', definitionId: 'missing-item' }, select: 'firstMatch' },
          })),
        })),
      })),
    });
    expect(unknownTarget).toMatchObject({ ok: false, code: 'UNKNOWN_DEFINITION' });
  });

  it('does not allow R2B content to raise the established simulator work budgets', () => {
    const expanded = ContentRegistry.create({
      ...R2B_FIXTURE_CONTENT_INPUT,
      ruleset: { ...R2B_FIXTURE_CONTENT_INPUT.ruleset, maxSchedulerWork: R2B_FIXTURE_CONTENT_INPUT.ruleset.maxSchedulerWork + 1 },
    });
    expect(expanded).toMatchObject({ ok: false, code: 'INVALID_RULESET' });
  });
});
