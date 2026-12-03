import { expect, it } from 'vitest';
import { applyCommand } from '../autobattler/inventory';
import { content, loot, maxHp, simulateEncounter, starter } from '../autobattler/run/play01';

it('carries the wounded build into a reproducible loot-dependent second fight', () => {
  const first = simulateEncounter(starter, maxHp, 0);
  const hp = first.finalStates.find(actor => actor.combatantId === 'hoplite')!.hpMilli;
  expect(first.outcome).toEqual({ type: 'victory', winnerId: 'hoplite' });
  expect(hp).toBeLessThan(maxHp);
  const placed = applyCommand(starter, { type: 'Place', instance: loot, anchor: { x: 3, y: 1 }, rotation: 0 }, content.inventoryRegistry);
  if (!placed.ok) throw new Error(placed.diagnostic);
  const without = simulateEncounter(starter, hp, 1);
  const withLoot = simulateEncounter(placed.state, hp, 1);
  expect(without.outcome).toEqual({ type: 'victory', winnerId: 'guardian' });
  expect(withLoot.outcome).toEqual({ type: 'victory', winnerId: 'hoplite' });
  expect(without.finalStates.find(actor => actor.combatantId === 'guardian')?.hpMilli).toBe(2_000);
  expect(withLoot.finalStates.find(actor => actor.combatantId === 'hoplite')?.hpMilli).toBe(8_313);
  expect(withLoot.events.some(e => e.type === 'statusApplied' && e.data.status === 'poison')).toBe(true);
  expect(withLoot.itemStats.find(item => item.definitionId === 'venom_fang')?.acceptedActivations).toBeGreaterThan(0);
});
