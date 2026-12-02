import { describe, expect, it } from 'vitest';
import {
  ContentRegistry,
  FIXTURE_CONTENT_INPUT,
  type ContentPackageInput,
} from '../autobattler/content';
import {
  bpsPercentText,
  copyPackage,
  defaultEffect,
  findTier,
  milliText,
  parseHumanMilli,
  parsePercentBps,
  replaceDefinition,
  replaceTier,
  validateContentPackage,
  validateEditableGeometry,
} from '../presentation/autobattler/studio/content/contentModel';
import { isAutobattlerPreviewSearch, isAutobattlerStudioSearch } from '../presentation/autobattler/previewRoute';

describe('AB-R1C1 studio data helpers', () => {
  it('converts human milli values exactly and rejects ambiguous or unsafe precision', () => {
    expect(parseHumanMilli('0')).toBe(0);
    expect(parseHumanMilli('12')).toBe(12_000);
    expect(parseHumanMilli('12.3')).toBe(12_300);
    expect(parseHumanMilli('12.345')).toBe(12_345);
    expect(parseHumanMilli('12.3456')).toBeUndefined();
    expect(parseHumanMilli('-1')).toBeUndefined();
    expect(parseHumanMilli('1e3')).toBeUndefined();
    expect(parseHumanMilli('9007199254740.992')).toBeUndefined();
    expect(milliText(12_345)).toBe('12.345');
    expect(milliText(12_300)).toBe('12.3');
    expect(milliText(12_000)).toBe('12');
  });

  it('converts percentage values to basis points without hidden rounding', () => {
    expect(parsePercentBps('0')).toBe(0);
    expect(parsePercentBps('12.34')).toBe(1_234);
    expect(parsePercentBps('0.01')).toBe(1);
    expect(parsePercentBps('-2.50', true)).toBe(-250);
    expect(parsePercentBps('-2.50')).toBeUndefined();
    expect(parsePercentBps('1.001', true)).toBeUndefined();
    expect(parsePercentBps('1e2', true)).toBeUndefined();
    expect(bpsPercentText(1_234)).toBe('12.34');
    expect(bpsPercentText(-250)).toBe('-2.5');
  });

  it('validates true integer polyomino geometry and normalizes marker offsets', () => {
    const shape = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }];
    expect(validateEditableGeometry(shape, [{ x: 1, y: 1 }])).toEqual({
      ok: true,
      value: { footprint: shape, markers: [{ x: 1, y: 1 }] },
    });
    expect(validateEditableGeometry([], [])).toMatchObject({ ok: false, code: 'EMPTY_FOOTPRINT' });
    expect(validateEditableGeometry([{ x: 0, y: 0 }, { x: 0, y: 0 }], [])).toMatchObject({ ok: false, code: 'DUPLICATE_CELL' });
    expect(validateEditableGeometry([{ x: 0, y: 0 }, { x: 1, y: 1 }], [])).toMatchObject({ ok: false, code: 'DISCONNECTED_CELLS' });
    expect(validateEditableGeometry([{ x: 0, y: 0 }], [{ x: Number.MAX_SAFE_INTEGER, y: 0 }])).toMatchObject({ ok: true });
    expect(validateEditableGeometry([{ x: 0, y: 0 }], [{ x: Number.MAX_SAFE_INTEGER + 1, y: 0 }])).toMatchObject({ ok: false });
  });

  it('copies the frozen fixture into independent mutable drafts and validates via ContentRegistry', () => {
    const original = JSON.stringify(FIXTURE_CONTENT_INPUT);
    const copy = copyPackage(FIXTURE_CONTENT_INPUT);
    expect(copy).not.toBe(FIXTURE_CONTENT_INPUT);
    expect(copy.inventoryDefinitions).not.toBe(FIXTURE_CONTENT_INPUT.inventoryDefinitions);
    expect(copy.battleItems[0].tiers).not.toBe(FIXTURE_CONTENT_INPUT.battleItems[0].tiers);
    expect(validateContentPackage(copy)).toBe(true);
    expect(ContentRegistry.create(copy).ok).toBe(true);

    const invalid = { ...copy, contentVersion: 'invalid', battleItems: [] };
    expect(validateContentPackage(invalid)).toBe(false);
    expect(JSON.stringify(FIXTURE_CONTENT_INPUT)).toBe(original);
  });

  it('creates a supported default effect and replaces definition or tier immutably', () => {
    const draft: ContentPackageInput = copyPackage(FIXTURE_CONTENT_INPUT);
    const xiphos = draft.inventoryDefinitions.find(item => item.id === 'bronze_xiphos')!;
    const changedDefinition = replaceDefinition(draft, xiphos.id, item => ({ ...item, name: item.name + ' Test' }));
    expect(changedDefinition).not.toBe(draft);
    expect(changedDefinition.inventoryDefinitions.find(item => item.id === xiphos.id)?.name).toBe(xiphos.name + ' Test');
    expect(draft.inventoryDefinitions.find(item => item.id === xiphos.id)?.name).toBe(xiphos.name);

    const existing = findTier(draft, xiphos.id, 1)!;
    const changedTier = replaceTier(draft, xiphos.id, 1, tier => ({
      ...tier,
      effects: [...tier.effects, defaultEffect('studio_test_effect')],
    }));
    expect(findTier(changedTier, xiphos.id, 1)?.effects).toHaveLength(existing.effects.length + 1);
    expect(findTier(draft, xiphos.id, 1)?.effects).toHaveLength(existing.effects.length);
    expect(ContentRegistry.create(changedTier).ok).toBe(true);
  });
});

describe('AB-R1C1 route selection', () => {
  it('keeps the existing preview and opens the separate studio only by explicit query', () => {
    expect(isAutobattlerPreviewSearch('?mode=ab-preview')).toBe(true);
    expect(isAutobattlerPreviewSearch('?mode=ab-studio')).toBe(false);
    expect(isAutobattlerStudioSearch('?mode=ab-studio')).toBe(true);
    expect(isAutobattlerStudioSearch('?mode=ab-preview')).toBe(false);
    expect(isAutobattlerStudioSearch('?mode=ab-studio&seed=2')).toBe(true);
    expect(isAutobattlerStudioSearch('?mode=ab-studiox')).toBe(false);
    expect(isAutobattlerStudioSearch('')).toBe(false);
  });
});
