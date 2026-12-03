import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  ContentRegistry,
  R2A_FIXTURE_CONTENT_INPUT,
} from '../autobattler/content';
import { createDefaultBaseCombatantStats, resolveCombatantSnapshot } from '../autobattler/build';
import { resolveEffectiveCooldownMs } from '../autobattler/combat';
import { resolveSynergyLayout } from '../autobattler/synergy';
import { applyCommand } from '../autobattler/inventory';
import { createR2aStudioInventories } from '../presentation/autobattler/fixtureReplay';
import { makeItemTooltipData } from '../presentation/autobattler/itemTooltipData';
import { copyPackage } from '../presentation/autobattler/studio/content/contentModel';
import { ContentEditor } from '../presentation/autobattler/studio/content/ContentEditor';
import { BattleSandbox } from '../presentation/autobattler/studio/battle/BattleSandbox';

const unwrap = <T,>(result: { ok: true; value: T } | { ok: false; code: string; diagnostic: string }): T => {
  if (!result.ok) throw new Error(`${result.code}: ${result.diagnostic}`);
  return result.value;
};

describe('AB-R2A Studio presentation integration', () => {
  it('fills all four staging slots while retaining the Ambrosia compatibility fixture', () => {
    const builds = createR2aStudioInventories();
    expect(builds.heroInventory.stagingIds).toHaveLength(builds.content.inventoryRules.stagingCapacity);
    expect(builds.heroInventory.stagingIds).toContain('ambrosia');
    expect(builds.heroInventory.instances.find(item => item.instanceId === 'ambrosia')?.definitionId).toBe('ambrosia_flask');
  });

  it('deep-copies, edits, and JSON-round-trips declarative synergy rules', () => {
    const source = R2A_FIXTURE_CONTENT_INPUT.battleItems.find(item => item.definitionId === 'thunderforged_xiphos')!;
    const originalRule = source.tiers[0].synergies![0];
    const draft = copyPackage(R2A_FIXTURE_CONTENT_INPUT);
    const copiedItem = draft.battleItems.find(item => item.definitionId === 'thunderforged_xiphos')!;
    const copiedRule = copiedItem.tiers[0].synergies![0];

    expect(copiedRule).toEqual(originalRule);
    expect(copiedRule).not.toBe(originalRule);
    expect(copiedRule.selector).not.toBe(originalRule.selector);
    expect(copiedRule.modifier).not.toBe(originalRule.modifier);
    const changedRule = { ...copiedRule, selector: { ...copiedRule.selector, affinity: 'fire' as const } };
    const editedDraft = {
      ...draft,
      battleItems: draft.battleItems.map(item => item.definitionId !== 'thunderforged_xiphos' ? item : {
        ...item,
        tiers: item.tiers.map(tier => tier.tier !== 1 ? tier : {
          ...tier,
          synergies: tier.synergies?.map(rule => rule.id === changedRule.id ? changedRule : rule),
        }),
      }),
    };
    expect(originalRule.selector.affinity).toBe('storm');

    const encoded = JSON.stringify(editedDraft);
    const decoded = ContentRegistry.create(JSON.parse(encoded));
    expect(decoded.ok).toBe(true);
    expect(decoded.ok && decoded.value.getBattleItem('thunderforged_xiphos')?.tiers[0].synergies?.[0].selector.affinity).toBe('fire');
  });

  it('uses the true resolver and immutable build snapshot for rule totals, action values, and timer display', () => {
    const builds = createR2aStudioInventories();
    const content = builds.content;
    const spatial = unwrap(resolveSynergyLayout(builds.heroInventory, content));
    const resolvedRule = spatial.rules.find(rule => rule.sourceInstanceId === 'storm-xiphos' && rule.ruleId === 'storm_neighbor_rate')!;
    expect(resolvedRule).toMatchObject({ status: 'active', matches: [{ instanceId: 'relay-center' }, { instanceId: 'relay-north' }] });

    const baseStats = createDefaultBaseCombatantStats(content.ruleset);
    const snapshot = unwrap(resolveCombatantSnapshot({ combatantId: 'studio-hero', baseStats, inventory: builds.heroInventory }, content));
    const xiphos = snapshot.activeItems.find(item => item.instanceId === 'storm-xiphos')!;
    expect(xiphos.synergyBonuses?.activationRateBps).toBe(1_600);
    const cooldown = unwrap(resolveEffectiveCooldownMs(xiphos.cooldownMs!, snapshot.resolvedStats.activationRateBps, xiphos.synergyBonuses!.activationRateBps, content.ruleset.minCooldownMs));
    const tier = content.getBattleItem(xiphos.definitionId)!.tiers.find(record => record.tier === xiphos.tier)!;
    const tooltip = makeItemTooltipData(content.getInventoryDefinition(xiphos.definitionId)!, tier, xiphos.placement.rotation, {
      rules: [resolvedRule],
      contributions: xiphos.synergyContributions,
      bonuses: xiphos.synergyBonuses,
      resolvedItem: xiphos,
      globalActivationRateBps: snapshot.resolvedStats.activationRateBps,
      effectiveCooldownMs: cooldown,
    });
    expect(tooltip.synergyRules[0]).toContain('2 matches');
    expect(tooltip.synergyRules[0]).toContain('+16%');
    expect(tooltip.activationRate).toContain('item-local +0% → +16%');
    expect(tooltip.effectiveCooldown).toBe('2.5s → 2.2s');
  });

  it('renders the R2A rule editor with readable selector and modifier fields', () => {
    const draft = copyPackage(R2A_FIXTURE_CONTENT_INPUT);
    const orderedDraft = {
      ...draft,
      inventoryDefinitions: [
        draft.inventoryDefinitions.find(definition => definition.id === 'thunderforged_xiphos')!,
        ...draft.inventoryDefinitions.filter(definition => definition.id !== 'thunderforged_xiphos'),
      ],
    };
    const validation = ContentRegistry.create(orderedDraft);
    const markup = renderToStaticMarkup(<ContentEditor
      draft={orderedDraft}
      appliedVersion={orderedDraft.contentVersion}
      readOnly={false}
      validation={validation}
      applyDiagnostics={[]}
      onDraftChange={vi.fn()}
      onApply={vi.fn()}
      onReset={vi.fn()}
      onImport={vi.fn()}
      onExport={vi.fn()}
    />);

    expect(markup).toContain('data-synergy-rule-id="storm_neighbor_rate"');
    expect(markup).toContain('Adjacent');
    expect(markup).toContain('Source · per match');
    expect(markup).toContain('Item activation rate');
    expect(markup).toContain('Bonus per match');
    expect(markup).toContain('Filters combine with AND');
    expect(markup).toContain('R2B trigger chains are not exposed here');
    expect(validation.ok).toBe(true);
  });

  it('keeps stored setup bonuses visible but marks action and timer modifiers inapplicable', () => {
    const builds = createR2aStudioInventories();
    const inputWithoutXiphosActions = {
      ...R2A_FIXTURE_CONTENT_INPUT,
      battleItems: R2A_FIXTURE_CONTENT_INPUT.battleItems.map(item => item.definitionId !== 'thunderforged_xiphos' ? item : ({
        ...item,
        tiers: item.tiers.map(tier => tier.tier !== 1 ? tier : ({
          tier: tier.tier,
          passiveBonuses: { startingArmorMilli: 0 },
          synergies: tier.synergies,
          effects: [],
        })),
      })),
    };
    const content = unwrap(ContentRegistry.create(inputWithoutXiphosActions));
    const standardOnBoard = applyCommand(builds.heroInventory, {
      type: 'Staging-to-Board', instanceId: 'hero-standard', anchor: { x: 1, y: 3 }, rotation: 0,
    }, content.inventoryRegistry, content.inventoryRules);
    if (!standardOnBoard.ok) throw new Error(`${standardOnBoard.code}: ${standardOnBoard.diagnostic}`);

    const baseStats = createDefaultBaseCombatantStats(content.ruleset);
    const markup = renderToStaticMarkup(<BattleSandbox
      content={content}
      hero={{ combatantId: 'studio-hero', label: 'Theseus', baseStats, inventory: standardOnBoard.state }}
      opponent={{ combatantId: 'studio-opponent', label: 'Bronze Gateward', baseStats, inventory: builds.enemyInventory }}
      seed={7}
      setupRevision={0}
      onSeedChange={vi.fn()}
      onStatsChange={vi.fn()}
      onReplayLockChange={vi.fn()}
    />);
    const xiphosSummary = markup.split('<article data-item-id="storm-xiphos">')[1]?.split('</article>')[0];

    expect(xiphosSummary).toBeDefined();
    expect(xiphosSummary).toContain('data-resolved-stat="activationRateBps" data-applicability="not-applicable" data-base-bps="0" data-bonus-bps="1600" data-effective-bps="0"');
    expect(xiphosSummary).toContain('Not applicable · item has no timer.');
    expect(xiphosSummary).toContain('data-resolved-stat="damageBonusBps" data-applicability="not-applicable" data-base-bps="0" data-bonus-bps="500" data-effective-bps="0"');
    expect(xiphosSummary).toContain('Not applicable · item has no direct damage action.');
    expect(xiphosSummary).toContain('stored bonus +5% → effective 0%');
  });
});
