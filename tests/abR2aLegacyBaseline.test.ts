import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  FIXTURE_CONTENT,
  createBattleSpec,
  createDefaultBaseCombatantStats,
  resolveCombatantSnapshot,
  serializeBattleResult,
  simulateBattle,
} from '../autobattler';
import { applyCommand, createInventoryState, type InventoryState } from '../autobattler/inventory';

if (!FIXTURE_CONTENT.ok) throw new Error(FIXTURE_CONTENT.diagnostic);
const content = FIXTURE_CONTENT.value;

function must<T>(result: { ok: true; value: T } | { ok: false; code: string; diagnostic: string }): T {
  if (!result.ok) throw new Error(`${result.code}: ${result.diagnostic}`);
  return result.value;
}

function makeKopisSnapshot(combatantId: string, instanceId: string) {
  let inventory: InventoryState = createInventoryState();
  const placement = applyCommand(inventory, {
    type: 'Place',
    instance: { instanceId, definitionId: 'bronze_kopis', tier: 1 },
    anchor: { x: 0, y: 0 },
    rotation: 0,
  }, content.inventoryRegistry, content.inventoryRules);
  if (!placement.ok) throw new Error(`${placement.code}: ${placement.diagnostic}`);
  inventory = placement.state;
  return must(resolveCombatantSnapshot({
    combatantId,
    baseStats: createDefaultBaseCombatantStats(content.ruleset),
    inventory,
  }, content));
}

describe('AB-R2A R1B compatibility baseline', () => {
  it('preserves the fixed-seed R1B simulator result from main at PR #43', () => {
    expect(content.contentVersion).toBe('ab-r1b-fixtures-v1');
    expect(content.ruleset.version).toBe('ab-r1b-rules-v1');
    const theseus = makeKopisSnapshot('theseus', 'theseus-kopis');
    const gateward = makeKopisSnapshot('gateward', 'gateward-kopis');
    const spec = must(createBattleSpec(0x524231, theseus, gateward, content));
    const result = must(simulateBattle(spec, content));
    const serialized = serializeBattleResult(result);

    expect(result.outcome.type).toBe('draw');
    expect(result.durationMs).toBe(14_400);
    expect(result.events).toHaveLength(396);
    expect(serialized).toHaveLength(116_324);
    expect(createHash('sha256').update(serialized, 'utf8').digest('hex'))
      .toBe('8986ef7feb7a35849b0b8084b6ff0a0964f3ddfe774aee51c9171550dc771252');
  });
});
