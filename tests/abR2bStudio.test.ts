import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  ContentRegistry,
  R2B_CONTENT_VERSION,
  R2A_RULESET_VERSION,
  R2B_RULESET_VERSION,
  R2B_FIXTURE_CONTENT,
  R2B_FIXTURE_CONTENT_INPUT,
  R2B_STUDIO_SCENARIOS,
  createBattleSpec,
  createDefaultBaseCombatantStats,
  resolveCombatantSnapshot,
  resolveSynergyTargets,
  simulateBattle,
  type ContentPackageInput,
} from '../autobattler';
import { applyCommand, createInventoryState, type InventoryState } from '../autobattler/inventory';
import { makeItemTooltipData } from '../presentation/autobattler/itemTooltipData';
import { ABStudio, createStudioInitialState, resolveStudioFixturePackage } from '../presentation/autobattler/studio/ABStudio';
import { R2BChainInspector } from '../presentation/autobattler/studio/battle/BattleSandbox';
import { R2BSpatialSelectorPanel, resolveR2BSpatialSelectorPreviews } from '../presentation/autobattler/studio/inventory/InventoryEditor';
import {
  addItemStatsToSeedSweepTotals,
  R2B_SEED_SWEEP_SCHEMA_VERSION,
  type SeedSweepAggregateRow,
} from '../presentation/autobattler/studio/battle/seedSweep';
import { ContentEditor } from '../presentation/autobattler/studio/content/ContentEditor';
import { copyPackage, findTier, replaceStatusDefinition, replaceTier } from '../presentation/autobattler/studio/content/contentModel';

if (!R2B_FIXTURE_CONTENT.ok) throw new Error(R2B_FIXTURE_CONTENT.diagnostic);
const content = R2B_FIXTURE_CONTENT.value;

function must<T>(result: { ok: true; value: T } | { ok: false; code: string; diagnostic: string }): T {
  if (!result.ok) throw new Error(`${result.code}: ${result.diagnostic}`);
  return result.value;
}

function inventoryFor(placements: (typeof R2B_STUDIO_SCENARIOS)[number]['theseus']['items']): InventoryState {
  let state = createInventoryState();
  for (const item of placements) {
    const placed = applyCommand(state, {
      type: 'Place',
      instance: { instanceId: item.instanceId, definitionId: item.definitionId, tier: item.tier },
      anchor: item.anchor,
      rotation: item.rotation,
    }, content.inventoryRegistry, content.inventoryRules);
    if (!placed.ok) throw new Error(`${placed.code}: ${placed.diagnostic}`);
    state = placed.state;
  }
  return state;
}

function runStormFixture() {
  const fixture = R2B_STUDIO_SCENARIOS.find(scenario => scenario.id === 'storm-chain-linked')!;
  const heroInventory = inventoryFor(fixture.theseus.items);
  const opponentInventory = inventoryFor(fixture.gateward.items);
  const hero = must(resolveCombatantSnapshot({
    combatantId: fixture.theseus.combatantId,
    baseStats: { ...createDefaultBaseCombatantStats(content.ruleset), ...fixture.theseus.baseStats },
    inventory: heroInventory,
  }, content));
  const opponent = must(resolveCombatantSnapshot({
    combatantId: fixture.gateward.combatantId,
    baseStats: { ...createDefaultBaseCombatantStats(content.ruleset), ...fixture.gateward.baseStats },
    inventory: opponentInventory,
  }, content));
  const spec = must(createBattleSpec(fixture.seed, hero, opponent, content));
  const result = must(simulateBattle(spec, content));
  return { fixture, hero, opponent, result };
}

function makeRotatedMarkedInventory(stageTarget = false): InventoryState {
  let state = createInventoryState();
  const place = (instanceId: string, definitionId: string, anchor: { x: number; y: number }, rotation: 0 | 1 | 2 | 3) => {
    const result = applyCommand(state, {
      type: 'Place',
      instance: { instanceId, definitionId, tier: 1 },
      anchor,
      rotation,
    }, content.inventoryRegistry, content.inventoryRules);
    if (!result.ok) throw new Error(`${result.code}: ${result.diagnostic}`);
    state = result.state;
  };
  place('rotated-conduit', 'zeus_conduit', { x: 2, y: 0 }, 1);
  place('rotated-thunderstone', 'thunderstone', { x: 1, y: 2 }, 0);
  place('z-storm-target', 'thunderstone', { x: 4, y: 3 }, 0);
  place('aaa-passive', 'war_standard', { x: 3, y: 0 }, 0);
  if (stageTarget) {
    const staged = applyCommand(state, { type: 'Board-to-Staging', instanceId: 'rotated-thunderstone' }, content.inventoryRegistry, content.inventoryRules);
    if (!staged.ok) throw new Error(`${staged.code}: ${staged.diagnostic}`);
    state = staged.state;
  }
  return state;
}

describe('AB-R2B Studio data and presentation', () => {
  it('keeps R2B as the default Studio package and selects explicit legacy fixture packages', () => {
    expect(resolveStudioFixturePackage('?mode=ab-studio')).toBe('r2b');
    expect(resolveStudioFixturePackage('?mode=ab-studio&package=r1b')).toBe('r1b');
    expect(resolveStudioFixturePackage('?package=r2a&mode=ab-studio')).toBe('r2a');
    expect(resolveStudioFixturePackage('?mode=ab-studio&package=unknown')).toBe('r2b');

    const r1b = createStudioInitialState('r1b');
    const r2a = createStudioInitialState('r2a');
    const r2b = createStudioInitialState('r2b');
    expect(r1b.content.ruleset.version).not.toBe(R2A_RULESET_VERSION);
    expect(r1b.opponentInventory.instances.some(item => item.instanceId === 'gateward-aspis')).toBe(true);
    expect(r2a.content.ruleset.version).toBe(R2A_RULESET_VERSION);
    expect(r2a.heroInventory.instances.some(item => item.instanceId === 'storm-xiphos')).toBe(true);
    expect(r2b.content.ruleset.version).toBe(R2B_RULESET_VERSION);
    expect(r2b.content.contentVersion).toBe(R2B_CONTENT_VERSION);
  });

  it('deep-copies, edits, serializes and revalidates nested R2B action and condition data', () => {
    const frozenBefore = JSON.stringify(R2B_FIXTURE_CONTENT_INPUT);
    const draft = copyPackage(R2B_FIXTURE_CONTENT_INPUT);
    const originalTier = findTier(draft, 'zeus_conduit', 1)!;
    const withEditedStatus = replaceStatusDefinition(draft, 'burn', definition => definition.behavior === 'periodicDamage'
      ? { ...definition, amountPerStackMilli: 1_750 }
      : definition);
    const edited = replaceTier(withEditedStatus, 'zeus_conduit', 1, tier => ({
      ...tier,
      effects: tier.effects.map(effect => effect.id !== 'marked-storm-relay' ? effect : ({
        ...effect,
        chanceBps: 7_500,
        internalCooldownMs: 1_500,
        conditions: effect.conditions?.map(condition => ({ ...condition })),
        action: effect.action.type === 'triggerItem' ? {
          ...effect.action,
          select: 'eachMatch',
          selector: { ...effect.action.selector, affinity: 'storm', definitionId: 'thunderstone' },
        } : effect.action,
      })),
    }));
    const editedEffect = findTier(edited, 'zeus_conduit', 1)!.effects.find(effect => effect.id === 'marked-storm-relay')!;
    expect(edited.contentVersion).toBe(R2B_CONTENT_VERSION);
    expect(edited.ruleset.statusDefinitions).toHaveLength(6);
    expect(edited.ruleset.statusDefinitions?.find(definition => definition.status === 'burn')).toMatchObject({ amountPerStackMilli: 1_750 });
    expect(editedEffect.action).toMatchObject({ type: 'triggerItem', select: 'eachMatch', selector: { affinity: 'storm', definitionId: 'thunderstone' } });
    expect(editedEffect.conditions).toEqual(originalTier.effects.find(effect => effect.id === 'marked-storm-relay')?.conditions);

    const roundTrip = JSON.parse(JSON.stringify(edited)) as ContentPackageInput;
    const validated = ContentRegistry.create(roundTrip);
    expect(validated.ok).toBe(true);
    expect(JSON.stringify(R2B_FIXTURE_CONTENT_INPUT)).toBe(frozenBefore);
  });

  it('presents the R2B action and condition controls and keeps them locked during replay', () => {
    const copied = copyPackage(R2B_FIXTURE_CONTENT_INPUT);
    const firstR2b = copied.inventoryDefinitions.find(item => item.id === 'thunderstone')!;
    const draft = { ...copied, inventoryDefinitions: [firstR2b, ...copied.inventoryDefinitions.filter(item => item !== firstR2b)] };
    const validation = ContentRegistry.create(draft);
    const markup = renderToStaticMarkup(React.createElement(ContentEditor, {
      draft,
      appliedVersion: draft.contentVersion,
      readOnly: true,
      validation,
      applyDiagnostics: [],
      onDraftChange: () => undefined,
      onApply: () => undefined,
      onReset: () => undefined,
      onImport: () => undefined,
      onExport: () => undefined,
    }));
    expect(markup).toContain('onStatusApplied');
    expect(markup).toContain('triggerItem');
    expect(markup).toContain('data-r2b-effect=');
    expect(markup).toContain('Condition type');
    expect(markup).toContain('disabled="" aria-label="Item effect editor"');
    expect(markup).toContain('R2B status profiles');
    expect(markup).toContain('data-r2b-status-profile="burn"');
    expect(markup).toContain('Preview-only R2B test illustration; not final game art.');
  });

  it('builds tooltips from R2B status/action data with human-readable chance and cooldown units', () => {
    const draft = copyPackage(R2B_FIXTURE_CONTENT_INPUT);
    const edited = replaceTier(draft, 'zeus_conduit', 1, tier => ({
      ...tier,
      effects: tier.effects.map(effect => effect.id === 'marked-storm-relay'
        ? { ...effect, chanceBps: 1_250, internalCooldownMs: 1_500 }
        : effect),
    }));
    const definition = edited.inventoryDefinitions.find(item => item.id === 'zeus_conduit')!;
    const tier = findTier(edited, 'zeus_conduit', 1)!;
    const tooltip = makeItemTooltipData(definition, tier, 0, { statusDefinitions: edited.ruleset.statusDefinitions });
    expect(tooltip.effects.some(effect => effect.includes('Extra-activate the first matching marked item'))).toBe(true);
    expect(tooltip.triggerConditions.some(condition => condition.includes('12.5% proc chance'))).toBe(true);
    expect(tooltip.triggerConditions.some(condition => condition.includes('1.5s internal cooldown'))).toBe(true);
  });

  it('opens the separate Studio on an R2B fixture and exposes a causal inspector over real simulator events', () => {
    const studioMarkup = renderToStaticMarkup(React.createElement(ABStudio));
    expect(studioMarkup).toContain('data-testid="ab-r2b-selected-fixture"');
    expect(studioMarkup).toContain('data-testid="ab-r2b-fixture-picker"');
    expect(studioMarkup).toContain('data-fixture-id="storm-chain-linked"');

    const { fixture, hero, opponent, result } = runStormFixture();
    expect(result.events.some(event => event.type === 'reactionTriggered')).toBe(true);
    const markup = renderToStaticMarkup(React.createElement(R2BChainInspector, {
      result,
      timeMs: result.durationMs,
      content,
      hero: {
        combatantId: hero.combatantId, label: 'Theseus', inventory: hero.inventory,
        baseStats: { ...createDefaultBaseCombatantStats(content.ruleset), ...fixture.theseus.baseStats },
      },
      opponent: {
        combatantId: opponent.combatantId, label: 'Gateward', inventory: opponent.inventory,
        baseStats: { ...createDefaultBaseCombatantStats(content.ruleset), ...fixture.gateward.baseStats },
      },
      onSeek: () => undefined,
    }));
    expect(markup).toContain('data-testid="ab-r2b-chain-inspector"');
    expect(markup).toContain('data-testid="ab-r2b-chain-step"');
    expect(markup).toContain('data-root-event-id=');
    expect(markup).toContain('data-parent-event-id=');
    expect(markup).toContain('Condition evaluation');
  });

  it('keeps worker first-seed aggregation equal to direct R2B simulator counters and preserves legacy v1 keys', () => {
    const { result } = runStormFixture();
    const aggregates = new Map<string, SeedSweepAggregateRow>();
    addItemStatsToSeedSweepTotals(aggregates, result.itemStats, true);
    const expected = result.itemStats.map(row => ({
      combatantId: row.combatantId,
      itemInstanceId: row.itemInstanceId,
      definitionId: row.definitionId,
      acceptedActivations: row.acceptedActivations,
      rejectedActivations: row.failedActivationAttempts,
      rawDamageMilli: row.rawDamageMilli,
      effectiveHpDamageMilli: row.effectiveHpDamageMilli,
      armorAbsorbedMilli: row.armorAbsorbedMilli,
      effectiveHealingMilli: row.effectiveHealingMilli,
      armorGeneratedMilli: row.armorGeneratedMilli,
      overkillMilli: row.overkillMilli,
      overhealMilli: row.overhealMilli,
      statusTicks: row.statusTicks,
      reactions: row.reactions,
      regularActivations: row.regularActivations,
      extraActivations: row.extraActivations,
      rejectedExtraActivations: row.rejectedExtraActivations,
      acceptedReactions: row.acceptedReactions,
      suppressedReactions: row.suppressedReactions,
      statusStacksAdded: row.statusStacksAdded,
      statusStacksRemoved: row.statusStacksRemoved,
      conversionCount: row.conversionCount,
      conversionInputArmorMilli: row.conversionInputArmorMilli,
      conversionInputHealingMilli: row.conversionInputHealingMilli,
      conversionInputStatusStacks: row.conversionInputStatusStacks,
      conversionOutputMilli: row.conversionOutputMilli,
    }));
    expect([...aggregates.values()]).toEqual(expected);
    expect(R2B_SEED_SWEEP_SCHEMA_VERSION).toBe('ab-r2b-seed-sweep-v2');

    const legacyShape = new Map<string, SeedSweepAggregateRow>();
    addItemStatsToSeedSweepTotals(legacyShape, result.itemStats, false);
    for (const row of legacyShape.values()) {
      expect(Object.keys(row)).not.toContain('extraActivations');
      expect(Object.keys(row)).not.toContain('conversionOutputMilli');
    }
  });

  it('uses the shared resolver for rotated marked previews and never highlights staged targets', () => {
    const effect = content.getBattleItem('zeus_conduit')?.tiers[0].effects.find(item => item.id === 'marked-storm-relay');
    if (!effect || effect.action.type !== 'triggerItem') throw new Error('R2B marked selector fixture is missing.');

    const placedState = makeRotatedMarkedInventory();
    const direct = resolveSynergyTargets(placedState, content, 'rotated-conduit', effect.action.selector);
    expect(direct.ok).toBe(true);
    if (!direct.ok) throw new Error(direct.diagnostic);
    expect(direct.value).toEqual(['rotated-thunderstone']);
    const snapshot = must(resolveCombatantSnapshot({
      combatantId: 'theseus', baseStats: createDefaultBaseCombatantStats(content.ruleset), inventory: placedState,
    }, content));
    const previews = resolveR2BSpatialSelectorPreviews(placedState, content, 'rotated-conduit', snapshot.activeItems);
    const targetPreview = previews.find(preview => preview.kind === 'triggerTarget' && preview.effectId === effect.id);
    expect(targetPreview?.geometry).toBe('marked');
    expect(targetPreview?.matchIds).toEqual(direct.value);
    const placedMarkup = renderToStaticMarkup(React.createElement(R2BSpatialSelectorPanel, {
      previews, state: placedState, content,
    }));
    expect(placedMarkup).toContain('data-testid="ab-r2b-spatial-selector-preview"');
    expect(placedMarkup).toContain('data-r2b-selector-kind="triggerTarget"');
    expect(placedMarkup).toContain('data-r2b-spatial-match="triggerTarget" data-item-id="rotated-thunderstone"');

    const stagedState = makeRotatedMarkedInventory(true);
    const stagedDirect = resolveSynergyTargets(stagedState, content, 'rotated-conduit', effect.action.selector);
    expect(stagedDirect).toEqual({ ok: true, value: [] });
    const stagedSnapshot = must(resolveCombatantSnapshot({
      combatantId: 'theseus', baseStats: createDefaultBaseCombatantStats(content.ruleset), inventory: stagedState,
    }, content));
    const stagedPreviews = resolveR2BSpatialSelectorPreviews(stagedState, content, 'rotated-conduit', stagedSnapshot.activeItems);
    expect(stagedPreviews.find(preview => preview.kind === 'triggerTarget' && preview.effectId === effect.id)?.matchIds).toEqual([]);
    const stagedMarkup = renderToStaticMarkup(React.createElement(R2BSpatialSelectorPanel, {
      previews: stagedPreviews, state: stagedState, content,
    }));
    expect(stagedMarkup).toContain('No active placed items match these filters.');
    expect(stagedMarkup).not.toContain('data-item-id="rotated-thunderstone"');
  });

  it('previews only eligible firstMatch targets using the same runtime resolver', () => {
    const broadSelectorContent = ContentRegistry.create({
      ...R2B_FIXTURE_CONTENT_INPUT,
      contentVersion: `${R2B_CONTENT_VERSION}-preview-eligibility`,
      battleItems: R2B_FIXTURE_CONTENT_INPUT.battleItems.map(item => item.definitionId !== 'zeus_conduit' ? item : ({
        ...item,
        tiers: item.tiers.map(tier => tier.tier !== 1 ? tier : ({
          ...tier,
          effects: tier.effects.map(effect => effect.id !== 'marked-storm-relay' ? effect : ({
            ...effect,
            action: effect.action.type === 'triggerItem' ? {
              ...effect.action, selector: { geometry: 'global' as const }, select: 'firstMatch' as const,
            } : effect.action,
          })),
        })),
      })),
    });
    const previewContent = must(broadSelectorContent);
    const state = makeRotatedMarkedInventory();
    const snapshot = must(resolveCombatantSnapshot({
      combatantId: 'theseus', baseStats: createDefaultBaseCombatantStats(previewContent.ruleset), inventory: state,
    }, previewContent));
    const previews = resolveR2BSpatialSelectorPreviews(state, previewContent, 'rotated-conduit', snapshot.activeItems);
    const triggerPreview = previews.find(preview => preview.kind === 'triggerTarget');

    expect(triggerPreview?.matchIds).toEqual(['rotated-thunderstone']);
    const markup = renderToStaticMarkup(React.createElement(R2BSpatialSelectorPanel, {
      previews, state, content: previewContent,
    }));
    expect(markup).toContain('data-item-id="rotated-thunderstone"');
    expect(markup).not.toContain('data-item-id="aaa-passive"');
    expect(markup).not.toContain('data-item-id="z-storm-target"');
  });
});
