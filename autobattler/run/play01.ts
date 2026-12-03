import { applyCommand, createInventoryState, type Cell, type InventoryState } from '../inventory';
import { R2B_FIXTURE_CONTENT } from '../content';
import { createBattleSpec, createDefaultBaseCombatantStats, resolveCombatantSnapshot } from '../build';
import { simulateBattle } from '../combat';

function value<T>(result: { ok: true; value: T } | { ok: false; diagnostic: string }): T {
  if (!result.ok) throw new Error(result.diagnostic);
  return result.value;
}
export const content = value(R2B_FIXTURE_CONTENT);
export const map = ['1111111','1000011','1111011','1100011','1111111'].map(row => [...row].map(Number));
export const directions = [[1,0],[0,1],[-1,0],[0,-1]] as const;
export const maxHp = 64000;
export const loot = { instanceId: 'fang', definitionId: 'venom_fang', tier: 5 };

function loadout(id: string): InventoryState {
  const result = applyCommand(createInventoryState(), { type: 'Place', instance: { instanceId: id, definitionId: id, tier: 1 },
    anchor: { x: 1, y: 1 }, rotation: 0 }, content.inventoryRegistry, content.inventoryRules);
  if (!result.ok) throw new Error(result.diagnostic);
  return result.state;
}
export const starter = loadout('bronze_kopis');
export const encounters = [
  { name: 'Labyrinth Raider', sprite: 'labyrinth_raider', x: 3, y: 1, hp: 26000, inventory: loadout('bronze_xiphos') },
  { name: 'Bronze Gateward', sprite: 'bronze_gateward', x: 4, y: 3, hp: 58000, inventory: loadout('bronze_kopis') },
] as const;
export function simulateEncounter(inventory: InventoryState, hp: number, index: number) {
  const enemy = encounters[index];
  function snapshot(combatantId: string, board: InventoryState, max: number, start: number) {
    return value(resolveCombatantSnapshot({ combatantId, inventory: board, baseStats: {
      ...createDefaultBaseCombatantStats(content.ruleset), maxHpMilli: max, startingHpMilli: start,
    } }, content));
  }
  const spec = value(createBattleSpec(4501, snapshot('hoplite', inventory, maxHp, hp),
    snapshot('guardian', enemy.inventory, enemy.hp, enemy.hp), content));
  return value(simulateBattle(spec, content));
}
export function ahead(position: Cell, facing: number, step = 1): Cell {
  const [dx,dy] = directions[facing];
  return { x: position.x + dx * step, y: position.y + dy * step };
}
