import { describe, expect, it } from 'vitest';
import {
  ContentRegistry,
  FIXTURE_CONTENT,
  FIXTURE_CONTENT_INPUT,
  R2A_CONTENT_VERSION,
  R2A_FIXTURE_CONTENT,
  R2A_FIXTURE_CONTENT_INPUT,
  R2A_RULESET_VERSION,
  type ContentPackageInput,
} from '../autobattler/content';

describe('AB-R2A versioned fixture content', () => {
  it('keeps the R1B fixture package unchanged and publishes a distinct R2A package with six five-tier previews', () => {
    expect(FIXTURE_CONTENT.ok).toBe(true);
    if (!FIXTURE_CONTENT.ok || !R2A_FIXTURE_CONTENT.ok) throw new Error('Fixture package validation failed.');

    expect(FIXTURE_CONTENT.value.contentVersion).toBe('ab-r1b-fixtures-v1');
    expect(FIXTURE_CONTENT.value.ruleset.version).toBe('ab-r1b-rules-v1');
    expect(FIXTURE_CONTENT_INPUT.battleItems.every(item => item.tiers.every(tier => tier.synergies === undefined))).toBe(true);
    expect(R2A_FIXTURE_CONTENT.value.contentVersion).toBe(R2A_CONTENT_VERSION);
    expect(R2A_FIXTURE_CONTENT.value.ruleset.version).toBe(R2A_RULESET_VERSION);

    const newIds = [
      'thunderforged_xiphos', 'aeolus_relay', 'aegis_link',
      'hephaestus_ember', 'laurel_of_apollo', 'war_standard',
    ];
    for (const id of newIds) {
      const item = R2A_FIXTURE_CONTENT.value.getBattleItem(id);
      expect(item?.tiers.map(tier => tier.tier), id).toEqual([1, 2, 3, 4, 5]);
      expect(item?.tiers.some(tier => tier.synergies?.length), id).toBe(true);
    }
    expect(Object.isFrozen(R2A_FIXTURE_CONTENT_INPUT)).toBe(true);
    expect(Object.isFrozen(R2A_FIXTURE_CONTENT.value.getBattleItem(newIds[0])?.tiers[0].synergies)).toBe(true);
  });

  it('rejects duplicate rules, unknown references, invalid amounts, missing markers, and rules on a legacy package', () => {
    const thunder = R2A_FIXTURE_CONTENT_INPUT.battleItems.find(item => item.definitionId === 'thunderforged_xiphos')!;
    const firstTier = thunder.tiers[0];
    const rule = firstTier.synergies![0];
    const revalidate = (input: ContentPackageInput) => ContentRegistry.create(input);

    const duplicateRule: ContentPackageInput = {
      ...R2A_FIXTURE_CONTENT_INPUT,
      battleItems: R2A_FIXTURE_CONTENT_INPUT.battleItems.map(item => item.definitionId !== thunder.definitionId ? item : ({
        ...item,
        tiers: item.tiers.map(tier => tier.tier !== 1 ? tier : ({ ...tier, synergies: [rule, rule] })),
      })),
    };
    expect(revalidate(duplicateRule)).toMatchObject({ ok: false, code: 'INVALID_BATTLE_ITEM' });

    const unknownReference: ContentPackageInput = {
      ...R2A_FIXTURE_CONTENT_INPUT,
      battleItems: R2A_FIXTURE_CONTENT_INPUT.battleItems.map(item => item.definitionId !== thunder.definitionId ? item : ({
        ...item,
        tiers: item.tiers.map(tier => tier.tier !== 1 ? tier : ({
          ...tier,
          synergies: [{ ...rule, selector: { ...rule.selector, definitionId: 'missing-relic' } }],
        })),
      })),
    };
    expect(revalidate(unknownReference)).toMatchObject({ ok: false, code: 'UNKNOWN_DEFINITION' });

    const invalidAmount: ContentPackageInput = {
      ...R2A_FIXTURE_CONTENT_INPUT,
      battleItems: R2A_FIXTURE_CONTENT_INPUT.battleItems.map(item => item.definitionId !== thunder.definitionId ? item : ({
        ...item,
        tiers: item.tiers.map(tier => tier.tier !== 1 ? tier : ({
          ...tier,
          synergies: [{ ...rule, modifier: { ...rule.modifier, amountBps: Number.MAX_SAFE_INTEGER + 1 } }],
        })),
      })),
    };
    expect(revalidate(invalidAmount)).toMatchObject({ ok: false, code: 'INVALID_BATTLE_ITEM' });

    const missingMarkers: ContentPackageInput = {
      ...R2A_FIXTURE_CONTENT_INPUT,
      inventoryDefinitions: R2A_FIXTURE_CONTENT_INPUT.inventoryDefinitions.map(definition => definition.id !== 'aeolus_relay'
        ? definition
        : ({ ...definition, synergyMarkers: undefined })),
    };
    expect(revalidate(missingMarkers)).toMatchObject({ ok: false, code: 'INVALID_BATTLE_ITEM' });

    const legacyWithSynergy: ContentPackageInput = {
      ...FIXTURE_CONTENT_INPUT,
      battleItems: FIXTURE_CONTENT_INPUT.battleItems.map(item => item.definitionId !== 'bronze_xiphos' ? item : ({
        ...item,
        tiers: item.tiers.map(tier => tier.tier !== 1 ? tier : ({ ...tier, synergies: [rule] })),
      })),
    };
    expect(revalidate(legacyWithSynergy)).toMatchObject({ ok: false, code: 'INVALID_BATTLE_ITEM' });
  });
});
