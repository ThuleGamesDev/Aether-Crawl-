import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  R2A_FIXTURE_CONTENT,
  createBattleSpec,
  resolveCombatantSnapshot,
  serializeBattleResult,
  simulateBattle,
} from '../autobattler';
import { applyCommand, createInventoryState, type InventoryState } from '../autobattler/inventory';

if (!R2A_FIXTURE_CONTENT.ok) throw new Error(R2A_FIXTURE_CONTENT.diagnostic);
const content = R2A_FIXTURE_CONTENT.value;

const BASE_STATS = Object.freeze({
  maxHpMilli: 100_000,
  startingHpMilli: 100_000,
  maxStaminaMilli: 60_000,
  startingStaminaMilli: 60_000,
  staminaRegenerationPerSecondMilli: 6_000,
  startingArmorMilli: 0,
  activationRateBps: 0,
});

const BASELINE = Object.freeze({
  baseCommit: '5fc6329d21b72d578db4952b2954f7fc8fe818d2',
  contentVersion: 'ab-r2a-spatial-fixtures-v1',
  rulesetVersion: 'ab-r2a-spatial-rules-v1',
  seed: 0x523241,
  combatants: [
    {
      combatantId: 'theseus', baseStats: BASE_STATS,
      items: [
        { definitionId: 'thunderforged_xiphos', instanceId: 'r2b-stormblade', tier: 1, anchor: { x: 0, y: 0 }, rotation: 0 },
        { definitionId: 'aeolus_relay', instanceId: 'r2b-relay', tier: 1, anchor: { x: 1, y: 0 }, rotation: 0 },
      ],
    },
    {
      combatantId: 'gateward', baseStats: BASE_STATS,
      items: [
        { definitionId: 'bronze_kopis', instanceId: 'r2b-kopis', tier: 1, anchor: { x: 0, y: 0 }, rotation: 0 },
      ],
    },
  ],
});

function must<T>(result: { ok: true; value: T } | { ok: false; code: string; diagnostic: string }): T {
  if (!result.ok) throw new Error(`${result.code}: ${result.diagnostic}`);
  return result.value;
}

function makeSnapshot(input: typeof BASELINE.combatants[number]) {
  let inventory: InventoryState = createInventoryState();
  for (const item of input.items) {
    const placed = applyCommand(inventory, {
      type: 'Place',
      instance: { instanceId: item.instanceId, definitionId: item.definitionId, tier: item.tier },
      anchor: item.anchor,
      rotation: item.rotation as 0 | 1 | 2 | 3,
    }, content.inventoryRegistry, content.inventoryRules);
    if (!placed.ok) throw new Error(`${placed.code}: ${placed.diagnostic}`);
    inventory = placed.state;
  }
  return must(resolveCombatantSnapshot({
    combatantId: input.combatantId,
    baseStats: input.baseStats,
    inventory,
  }, content));
}

describe('AB-R2B R2A compatibility baseline', () => {
  it('pins a complete R2A spatial battle generated from the unmodified PR #44 merge', () => {
    expect(content.contentVersion).toBe(BASELINE.contentVersion);
    expect(content.ruleset.version).toBe(BASELINE.rulesetVersion);
    const spec = must(createBattleSpec(
      BASELINE.seed,
      makeSnapshot(BASELINE.combatants[0]),
      makeSnapshot(BASELINE.combatants[1]),
      content,
    ));
    const result = must(simulateBattle(spec, content));
    const serialized = serializeBattleResult(result);

    expect(result.outcome).toEqual({ type: 'victory', winnerId: 'gateward' });
    expect(result.durationMs).toBe(14_400);
    expect(result.events).toHaveLength(378);
    expect(serialized).toHaveLength(109_656);
    expect(createHash('sha256').update(serialized, 'utf8').digest('hex'))
      .toBe('dbc6513a3b92991f558b43553e614e64b994eee32b3f72142e4b252235cb9429');
  });
});
