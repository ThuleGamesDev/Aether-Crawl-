import { describe, expect, it } from 'vitest';
import {
  ContentRegistry,
  FIXTURE_CONTENT,
  FIXTURE_CONTENT_INPUT,
  createDefaultBaseCombatantStats,
} from '../autobattler';
import { applyCommand, createInventoryState } from '../autobattler/inventory';
import { copyPackage } from '../presentation/autobattler/studio/content/contentModel';
import { exportStudioBuild, importStudioBuild } from '../presentation/autobattler/studio/buildExchange';
import type { StudioBuild } from '../presentation/autobattler/studio/contracts';

if (!FIXTURE_CONTENT.ok) throw new Error(FIXTURE_CONTENT.diagnostic);
const content = FIXTURE_CONTENT.value;

function makeBuild(combatantId: string, instanceId: string, definitionId: string): StudioBuild {
  const placed = applyCommand(createInventoryState(), {
    type: 'Place',
    instance: { instanceId, definitionId, tier: 1 },
    anchor: { x: 0, y: 0 },
    rotation: 0,
  }, content.inventoryRegistry, content.inventoryRules);
  if (!placed.ok) throw new Error(placed.diagnostic);
  return {
    combatantId,
    label: combatantId,
    baseStats: createDefaultBaseCombatantStats(content.ruleset),
    inventory: placed.state,
  };
}

describe('AB-R1C1 versioned build exchange', () => {
  it('round-trips both validated builds and the explicit uint32 seed', () => {
    const hero = makeBuild('studio-hero', 'shared-id', 'bronze_xiphos');
    const opponent = makeBuild('studio-opponent', 'shared-id', 'bronze_kopis');
    const encoded = exportStudioBuild(hero, opponent, 0xffff_ffff, content);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    const decoded = importStudioBuild(encoded.value, content);
    expect(decoded).toMatchObject({
      ok: true,
      value: {
        hero: { combatantId: hero.combatantId, baseStats: hero.baseStats, inventory: hero.inventory },
        opponent: { combatantId: opponent.combatantId, baseStats: opponent.baseStats, inventory: opponent.inventory },
        seed: 0xffff_ffff,
      },
    });
  });

  it('rejects malformed, oversized, incompatible and invalid builds without returning a partial workspace', () => {
    const hero = makeBuild('studio-hero', 'hero-item', 'bronze_xiphos');
    const opponent = makeBuild('studio-opponent', 'enemy-item', 'bronze_kopis');
    const encoded = exportStudioBuild(hero, opponent, 23, content);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    const envelope = JSON.parse(encoded.value) as Record<string, unknown>;
    expect(importStudioBuild('{', content)).toMatchObject({ ok: false });
    expect(importStudioBuild(' '.repeat(1_048_577), content)).toMatchObject({ ok: false, diagnostic: expect.stringContaining('1 MiB') });
    expect(importStudioBuild(JSON.stringify({ ...envelope, version: 99 }), content)).toMatchObject({ ok: false });
    expect(importStudioBuild(JSON.stringify({ ...envelope, seed: -1 }), content)).toMatchObject({ ok: false });
    expect(importStudioBuild(JSON.stringify({ ...envelope, contentVersion: 'other' }), content)).toMatchObject({ ok: false });
    const heroEnvelope = envelope.hero as { inventory: Record<string, unknown> };
    const invalidHero = { ...heroEnvelope, inventory: { ...heroEnvelope.inventory, schemaVersion: 999 } };
    expect(importStudioBuild(JSON.stringify({ ...envelope, hero: invalidHero }), content)).toMatchObject({ ok: false });
  });

  it('uses the currently applied content version and accepts a matching edited package', () => {
    const editedInput = copyPackage(FIXTURE_CONTENT_INPUT);
    const changed = { ...editedInput, contentVersion: 'studio-content-v2' };
    const edited = ContentRegistry.create(changed);
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    const hero = makeBuild('studio-hero', 'hero-item', 'bronze_xiphos');
    const opponent = makeBuild('studio-opponent', 'enemy-item', 'bronze_kopis');
    const baseVersionBuild = exportStudioBuild(hero, opponent, 1, content);
    expect(baseVersionBuild.ok).toBe(true);
    if (!baseVersionBuild.ok) return;
    expect(importStudioBuild(baseVersionBuild.value, edited.value)).toMatchObject({ ok: false });
    const editedBuild = {
      ...hero,
      inventory: applyCommand(createInventoryState(), {
        type: 'Place', instance: { instanceId: 'item', definitionId: 'bronze_xiphos', tier: 1 },
        anchor: { x: 0, y: 0 }, rotation: 0,
      }, edited.value.inventoryRegistry, edited.value.inventoryRules).state,
    };
    const matching = exportStudioBuild(editedBuild, { ...opponent, inventory: createInventoryState() }, 1, edited.value);
    expect(matching.ok).toBe(true);
  });
});
