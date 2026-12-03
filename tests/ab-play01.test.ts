import { expect, it } from 'vitest';
import { applyCommand } from '../autobattler/inventory';
import { content, loot, maxHp, simulateEncounter, starter } from '../autobattler/run/play01';

it('restores the hoplite after the first win and keeps the second fight loot-dependent', () => {
  const first = simulateEncounter(starter, maxHp, 0);
  const combatHp = first.finalStates.find(actor => actor.combatantId === 'hoplite')!.hpMilli;
  expect(first.outcome).toEqual({ type: 'victory', winnerId: 'hoplite' });
  expect(combatHp).toBeLessThan(maxHp);
  const placed = applyCommand(starter, { type: 'Place', instance: loot, anchor: { x: 3, y: 1 }, rotation: 0 }, content.inventoryRegistry);
  if (!placed.ok) throw new Error(placed.diagnostic);
  const without = simulateEncounter(starter, maxHp, 1);
  const withLoot = simulateEncounter(placed.state, maxHp, 1);
  expect(without.outcome).toEqual({ type: 'victory', winnerId: 'guardian' });
  expect(withLoot.outcome).toEqual({ type: 'victory', winnerId: 'hoplite' });
  expect(without.finalStates.find(actor => actor.combatantId === 'guardian')?.hpMilli).toBe(2_000);
  expect(withLoot.finalStates.find(actor => actor.combatantId === 'hoplite')?.hpMilli).toBe(16_000);
  expect(withLoot.events.some(e => e.type === 'statusApplied' && e.data.status === 'poison')).toBe(true);
  expect(withLoot.itemStats.find(item => item.definitionId === 'venom_fang')?.acceptedActivations).toBeGreaterThan(0);
});
