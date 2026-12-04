import { describe, expect, it } from 'vitest';
import { createHeroStartBoard, expeditionHeroes, floorEncounters, simulateFloorEncounter, type ExpeditionHeroId } from '../autobattler/run/play04';

describe('AB-PLAY hero roster', () => {
  it.each(expeditionHeroes.map(hero => [hero.name, hero.id] as const))('%s starts with its registered kit and fights as itself', (_name, heroId) => {
    const profile = expeditionHeroes.find(hero => hero.id === heroId)!;
    const board = createHeroStartBoard(heroId as ExpeditionHeroId);
    expect(board.instances.map(item => [item.definitionId,item.tier])).toEqual(profile.starterItems.map(item => [item.definitionId,item.tier]));
    expect(board.placements).toHaveLength(profile.starterItems.length);
    expect(new Set(board.placements.map(placement => placement.instanceId)).size).toBe(profile.starterItems.length);

    const battle = simulateFloorEncounter(board,64_000,'north-raider',0,heroId as ExpeditionHeroId);
    expect(battle.outcome).toMatchObject({type:'victory',winnerId:heroId});
    const activatedItems = new Set(battle.events.filter(event => event.type === 'activation' && event.source && 'combatantId' in event.source && event.source.combatantId === heroId)
      .map(event => event.source && 'definitionId' in event.source ? event.source.definitionId : undefined));
    for (const item of profile.starterItems) expect(activatedItems.has(item.definitionId)).toBe(true);
    expect(battle.events.some(event => event.type === 'damage' && event.targetCombatantId === floorEncounters[0].id)).toBe(true);
  });

  it('keeps the original default hoplite simulator identity for existing callers', () => {
    const hoplite = createHeroStartBoard('hoplite');
    const original = simulateFloorEncounter(hoplite,64_000,'north-raider');
    expect(original.finalStates.some(state => state.combatantId === 'hoplite')).toBe(true);
  });
});
