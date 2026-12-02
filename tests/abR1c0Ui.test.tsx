import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FIXTURE_CONTENT } from '../autobattler/content';
import { InventoryRegistry } from '../autobattler/inventory';
import { serializeBattleResult } from '../autobattler/combat';
import { resolveAssetUrl } from '../services/assetUrl';
import {
  advanceReplayTime,
  buildReplayTimeline,
  deriveReplayFrame,
  getFixtureReplay,
  HERO_COMBATANT_ID,
  formatMilli,
} from '../presentation/autobattler/fixtureReplay';
import {
  makeFootprintPreview,
  makeInventoryBoardView,
} from '../presentation/autobattler/inventoryPresentation';
import { makeItemTooltipData } from '../presentation/autobattler/itemTooltipData';
import { isAutobattlerPreviewSearch } from '../presentation/autobattler/previewRoute';
import {
  BattleResultPanel,
  InventoryBoard,
  ItemTooltip,
  StagingArea,
} from '../presentation/autobattler/AutobattlerPreview';

const unwrap = <T,>(result: { ok: true; value: T } | { ok: false; code: string; diagnostic: string }): T => {
  if (!result.ok) throw new Error(`${result.code}: ${result.diagnostic}`);
  return result.value;
};

describe('AB-R1C0 presentation foundation', () => {
  const replay = getFixtureReplay();
  const boardView = makeInventoryBoardView(replay.heroInventory, replay.content.inventoryRegistry);

  it('uses the 6×5 R1A board and all twelve R1B fixtures with real polyomino cells', () => {
    expect(replay.heroInventory.unlockedCells).toHaveLength(28);
    expect(replay.heroInventory.instances).toHaveLength(12);
    expect(replay.heroInventory.stagingIds).toHaveLength(4);
    expect(boardView.items).toHaveLength(8);
    expect(boardView.itemCells.size).toBe(25);
    expect(boardView.markerOwners.size).toBe(0);
    expect([...boardView.unlockedCells].filter(cell => !boardView.itemCells.has(cell))).toHaveLength(3);
  });

  it('renders only occupied footprint cells and leaves the board concavities open', () => {
    const markup = renderToStaticMarkup(<InventoryBoard
      view={boardView}
      selectedItemId="xiphos"
      onSelect={() => undefined}
      onHover={() => undefined}
      onLeave={() => undefined}
    />);
    expect((markup.match(/class="ab-board-cell/g) ?? []).length).toBe(30);
    expect((markup.match(/class="ab-inventory-item/g) ?? []).length).toBe(25);
    expect(markup).toContain('Six by five inventory board');
    expect(markup).toContain('28 open cells');
    expect((markup.match(/class="ab-board-cell is-locked/g) ?? []).length).toBe(2);
    expect(markup).toContain('Bronze Xiphos');
    expect(markup).toContain('data-item-id="xiphos"');
  });

  it('rotates item cells and geometry markers with the R1A geometry functions', () => {
    const lShape = unwrap(InventoryRegistry.create([{
      id: 'preview-l', name: 'Preview L', kind: 'armor', rarity: 'rare', affinities: ['earth'],
      footprint: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
      synergyMarkers: [{ x: 1, y: 1 }, { x: 2, y: 0 }],
    }])).get('preview-l')!;
    const rotated = makeFootprintPreview(lShape, 1);
    expect(rotated.cells).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }]);
    expect(rotated.markers).toEqual([{ x: 0, y: 1 }, { x: 1, y: 2 }]);
    const markup = renderToStaticMarkup(<ItemTooltip
      item={{ instanceId: 'demo', definitionId: 'preview-l', tier: 1 }}
      definition={lShape}
      tier={{ tier: 1, effects: [] }}
      rotation={1}
    />);
    expect(markup).toContain('3 cells · 2×2');
    expect(markup).toContain('geometric markers');
  });

  it('builds item tooltips from actual tier-one content and converts milli/basis-point values', () => {
    const content = unwrap(FIXTURE_CONTENT);
    const xiphos = content.getInventoryDefinition('bronze_xiphos')!;
    const xiphosTier = content.getBattleItem('bronze_xiphos')!.tiers[0];
    const tooltip = makeItemTooltipData(xiphos, xiphosTier, 0);
    expect(tooltip).toMatchObject({
      name: 'Bronze Xiphos', rarity: 'common', tier: 1, affinities: ['war'],
      damage: '12–16', damageType: 'physical', cooldown: '2.4s', initialDelay: '2.4s', staminaCost: '4',
    });
    expect(formatMilli(1_234)).toBe('1.234');

    const bell = makeItemTooltipData(content.getInventoryDefinition('wind_bell')!, content.getBattleItem('wind_bell')!.tiers[0], 1);
    expect(bell.effects).toContain('Change activation rate by +25% for 5s.');
    const markup = renderToStaticMarkup(<ItemTooltip
      item={{ instanceId: 'xiphos', definitionId: 'bronze_xiphos', tier: 1 }}
      definition={xiphos}
      tier={xiphosTier}
      rotation={0}
    />);
    expect(markup).toContain('12–16 physical');
    expect(markup).toContain('When this item activates');
  });

  it('keeps Bronze Aspis armor grants with different triggers separate in item details', () => {
    const content = unwrap(FIXTURE_CONTENT);
    const aspis = content.getInventoryDefinition('bronze_aspis')!;
    const aspisTier = content.getBattleItem('bronze_aspis')!.tiers[0];
    const tooltip = makeItemTooltipData(aspis, aspisTier, 0);

    expect(tooltip.armor).toBeUndefined();
    expect(tooltip.effects).toEqual(expect.arrayContaining([
      'Grant 8 armor to the self.',
      'Grant 1 armor to the self.',
    ]));

    const markup = renderToStaticMarkup(<ItemTooltip
      item={{ instanceId: 'aspis', definitionId: 'bronze_aspis', tier: 1 }}
      definition={aspis}
      tier={aspisTier}
      rotation={0}
    />);
    expect(markup).not.toMatch(/<div><span>Armor<\/span><strong>[^<]+<\/strong><\/div>/);
    expect(markup).toContain('<i>onActivate</i> · Grant 8 armor to the self');
    expect(markup).toContain('<i>onDamageTaken</i> · Grant 1 armor to the self');
  });

  it('renders the four staging slots with their actual fixture definitions', () => {
    const markup = renderToStaticMarkup(<StagingArea
      view={boardView}
      registry={replay.content.inventoryRegistry}
      capacity={replay.content.inventoryRules.stagingCapacity}
      selectedItemId={null}
      onSelect={() => undefined}
    />);
    expect(markup).toContain('4/4 · dormant');
    expect(markup).toContain('Cinder Charm');
    expect(markup).toContain('Ambrosia Flask');
    expect(markup).toContain('Aeolus Token');
    expect(markup).toContain('Restorative Draught');
  });

  it('derives replay health, armor, stamina, statuses, and timers from timestamp event batches', () => {
    const result = replay.battleResult;
    const timeline = buildReplayTimeline(result, [replay.hero, replay.enemy]);
    const initial = deriveReplayFrame(timeline, 0, result.durationMs);
    expect(initial.combatants[HERO_COMBATANT_ID].hpMilli).toBe(replay.hero.resolvedStats.startingHpMilli);
    const heroStart = result.events.find(event => event.type === 'combatantStart' && event.source && 'combatantId' in event.source && event.source.combatantId === HERO_COMBATANT_ID)!;
    expect(Number(heroStart.data.staminaMilli)).toBe(replay.hero.resolvedStats.startingStaminaMilli);
    const zeroTimeResources = result.events.filter(event => event.timeMs === 0 && event.type === 'resourceChanged' && event.targetCombatantId === HERO_COMBATANT_ID);
    const finalZeroTimeResource = zeroTimeResources[zeroTimeResources.length - 1];
    expect(initial.combatants[HERO_COMBATANT_ID].staminaMilli).toBe(Number(finalZeroTimeResource?.data.staminaMilli ?? heroStart.data.staminaMilli));

    const sameTimeCombat = new Map<number, typeof result.events>();
    result.events.forEach(event => sameTimeCombat.set(event.timeMs, [...(sameTimeCombat.get(event.timeMs) ?? []), event]));
    const simultaneous = [...sameTimeCombat.entries()].find(([, events]) => events.filter(event => event.type === 'damage').length > 1);
    expect(simultaneous).toBeDefined();
    const [batchTime, events] = simultaneous!;
    const frame = deriveReplayFrame(timeline, batchTime, result.durationMs);
    expect(frame.eventBatch.map(event => event.eventId)).toEqual(events.map(event => event.eventId));
    const lastDamageByTarget = new Map<string, number>();
    events.filter(event => event.type === 'damage' && event.targetCombatantId).forEach(event => {
      lastDamageByTarget.set(event.targetCombatantId!, Number(event.data.hpAfterBatchMilli));
    });
    lastDamageByTarget.forEach((hp, combatantId) => expect(frame.combatants[combatantId].hpMilli).toBe(hp));
    expect(Object.keys(frame.itemTimers).length).toBeGreaterThan(0);
  });

  it('keeps the immutable simulator result independent from replay speed', () => {
    const before = serializeBattleResult(replay.battleResult);
    expect(getFixtureReplay()).toBe(replay);
    expect(advanceReplayTime(100, 100, 1, 1_000)).toBe(200);
    expect(advanceReplayTime(100, 100, 2, 1_000)).toBe(300);
    expect(advanceReplayTime(100, 100, 4, 250)).toBe(250);
    const timeline = buildReplayTimeline(replay.battleResult, [replay.hero, replay.enemy]);
    for (const speed of [1, 2, 4] as const) {
      const replayed = deriveReplayFrame(timeline, advanceReplayTime(0, replay.battleResult.durationMs, speed, replay.battleResult.durationMs), replay.battleResult.durationMs);
      expect(replayed.combatants[HERO_COMBATANT_ID].hpMilli).toBe(replay.battleResult.finalStates.find(state => state.combatantId === HERO_COMBATANT_ID)!.hpMilli);
    }
    expect(serializeBattleResult(replay.battleResult)).toBe(before);
  });

  it('uses the actual simulator result and reserves technical errors for a diagnostic state', () => {
    const normal = renderToStaticMarkup(<BattleResultPanel battleResult={replay.battleResult} playerId={HERO_COMBATANT_ID} definitions={new Map(replay.content.getDefinitionIds().map(id => [id, replay.content.getInventoryDefinition(id)!]))} />);
    expect(normal).toContain('RECORDED SIMULATOR RESULT');
    expect(normal).toContain('Effective damage');
    expect(normal).toContain('Overkill');
    expect(normal).toContain('Overheal');
    expect(normal).toContain('activations');
    const diagnostic = renderToStaticMarkup(<BattleResultPanel
      battleResult={{ ...replay.battleResult, outcome: { type: 'simulationError', code: 'INVALID_RUNTIME_STATE', diagnostic: 'Fixture diagnostic' } }}
      playerId={HERO_COMBATANT_ID}
      definitions={new Map()}
    />);
    expect(diagnostic).toContain('role="alert"');
    expect(diagnostic).toContain('Simulation Error');
    expect(diagnostic).toContain('INVALID_RUNTIME_STATE');
    expect(diagnostic).not.toContain('Defeat');
  });

  it('resolves registered assets under a Vite subpath and gates the preview by direct URL query', () => {
    expect(resolveAssetUrl('/assets/maze/items/preview/cinder-charm.svg', '/hf1/')).toBe('/hf1/assets/maze/items/preview/cinder-charm.svg');
    expect(isAutobattlerPreviewSearch('?mode=ab-preview')).toBe(true);
    expect(isAutobattlerPreviewSearch('?mode=game')).toBe(false);
    expect(isAutobattlerPreviewSearch('')).toBe(false);
  });
});
