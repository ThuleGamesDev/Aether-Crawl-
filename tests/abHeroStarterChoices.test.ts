import { describe, expect, it } from 'vitest';
import { createFloorStartBoard, createHeroStartBoard, getHeroStartKits, simulateFloorEncounter } from '../autobattler/run/play04';
import { createHeroProgress, deriveExpeditionStats } from '../autobattler/run/heroProgression';
import { floorContent } from '../autobattler/run/play04';

describe('Expedition opening equipment', () => {
  for (const hero of ['stormcaller','pyromancer'] as const) {
    it(`${hero} keeps the starting build and applies at most one class-specific choice`, () => {
      const base = createHeroStartBoard(hero);
      const kits = getHeroStartKits(hero);
      expect(kits).toHaveLength(3);
      expect(kits.filter(kit => kit.item)).toHaveLength(2);
      for (const kit of kits) {
        const board = createFloorStartBoard(kit.id,hero);
        expect(board.placements).toHaveLength(base.placements.length+Number(!!kit.item));
        for (const placement of base.placements) expect(board.placements).toContainEqual(placement);
        if (kit.item) expect(board.placements.some(placement => placement.instanceId===kit.item?.instanceId)).toBe(true);
      }
      expect(() => createFloorStartBoard('aspis',hero)).toThrow();
    });
  }
  it('improves the base fire start without impacting mana costs or the Storm template', () => {
    const id = 'pyromancer';
    const hp = deriveExpeditionStats(createHeroProgress(id),floorContent.ruleset).maxHpMilli;
    const north = simulateFloorEncounter(createFloorStartBoard('fire-base',id),hp,'north-raider',0,id);
    expect(north.outcome).toMatchObject({ type:'victory',winnerId:id });
    expect(north.finalStates.find(x=>x.combatantId===id)?.hpMilli).toBeGreaterThan(14_000);
    const choice = simulateFloorEncounter(createFloorStartBoard('fire-kopis',id),hp,'south-gateward',0,id);
    expect(choice.outcome).toMatchObject({ type:'victory',winnerId:id });
    expect(choice.events.filter(x=>x.type==='resourceChanged'&&x.data.reason==='activationCost'&&x.source&&'combatantId' in x.source&&x.source.combatantId===id).map(x=>x.data.resource)).toEqual(expect.arrayContaining(['mana','stamina']));
  });
});
