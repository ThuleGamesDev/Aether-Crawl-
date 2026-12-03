import { describe, expect, it } from 'vitest';
import { applyCommand } from '../autobattler/inventory';
import {
  ahead, charonOffer, charonCheckpoint, collectFloorCache, createFloorProgress, floorEncounters, floorMap, floorStart,
  claimEncounterLoot, finishFloor, loseOneThread, markCheckpoint, purchaseCharonOffer, recordEncounterVictory, simulateFloorEncounter,
} from '../autobattler/run/play04';
import { maxHp, starter } from '../autobattler/run/play01';
import { floorContent } from '../autobattler/run/play04';

function place(board: typeof starter, definitionId: string, instanceId: string, x: number, y: number, tier = 2) {
  const result = applyCommand(board, { type: 'Place', instance: { instanceId, definitionId, tier }, anchor: { x, y }, rotation: 0 }, floorContent.inventoryRegistry, floorContent.inventoryRules);
  if (!result.ok) throw new Error(result.diagnostic);
  return result.state;
}

describe('AB-PLAY04 floor', () => {
  it('has two connected branch paths that rejoin at Charon and a locked exit beyond the guardian', () => {
    expect(floorMap[5][14]).toBe(3);
    expect(floorMap[3][5]).toBe(0);
    expect(floorMap[7][5]).toBe(0);
    const visited = new Set([`${floorStart.x},${floorStart.y}`]);
    const queue = [floorStart];
    while (queue.length) {
      const cell = queue.shift()!;
      for (const next of [ahead(cell, 0), ahead(cell, 1), ahead(cell, 2), ahead(cell, 3)]) {
        if (floorMap[next.y]?.[next.x] === 0 && !visited.has(`${next.x},${next.y}`)) {
          visited.add(`${next.x},${next.y}`); queue.push(next);
        }
      }
    }
    for (const cell of [{ x: 5, y: 3 }, { x: 5, y: 7 }, charonCheckpoint, { x: 12, y: 5 }, { x: 13, y: 5 }]) {
      expect(visited.has(`${cell.x},${cell.y}`)).toBe(true);
    }
    expect(visited.has('14,5')).toBe(false);
  });

  it('keeps cleared foes, legal rewards and shop transactions idempotent across a thread return', () => {
    const north = floorEncounters[0];
    expect(purchaseCharonOffer({...createFloorProgress(),drachmas:24},starter)).toEqual({ok:false,reason:'offer-closed'});
    let progress = recordEncounterVictory(createFloorProgress(), north);
    progress = recordEncounterVictory(progress, north);
    expect(progress.drachmas).toBe(18);
    progress = claimEncounterLoot(progress, north.id);
    expect(claimEncounterLoot(progress, north.id)).toBe(progress);
    progress = collectFloorCache(progress, 'north-cache');
    expect(collectFloorCache(progress, 'north-cache')).toBe(progress);
    expect(progress.drachmas).toBe(26);

    const purchase = purchaseCharonOffer(progress, starter);
    expect(purchase.ok).toBe(true);
    if (!purchase.ok) return;
    expect(purchase.progress.drachmas).toBe(26 - charonOffer.cost);
    expect(purchase.board.instances.some(item => item.instanceId === charonOffer.item.instanceId)).toBe(true);
    expect(purchaseCharonOffer(purchase.progress, purchase.board)).toEqual({ ok: false, reason: 'already-purchased' });
    expect(purchase.progress.drachmas).toBe(2);

    const beforeLoss = { ...purchase.progress, checkpoint: charonCheckpoint };
    const loss = loseOneThread(beforeLoss);
    expect(loss.ended).toBe(false);
    expect(loss.progress.threads).toBe(4);
    expect(loss.progress.drachmas).toBe(beforeLoss.drachmas);
    expect(loss.progress.cleared).toEqual(beforeLoss.cleared);
    expect(loss.progress.claimedLoot).toEqual(beforeLoss.claimedLoot);
    expect(loss.progress.purchases).toEqual(beforeLoss.purchases);
    expect(loseOneThread({ ...loss.progress, threads: 1 }).progress.threads).toBe(0);
    expect(loseOneThread({ ...loss.progress, threads: 1 }).ended).toBe(true);
    expect(markCheckpoint(progress, charonCheckpoint).checkpoint).toEqual(charonCheckpoint);
  });

  it('awards the guardian gate only after its actual victory', () => {
    const progress = createFloorProgress();
    expect(finishFloor(progress).complete).toBe(false);
    const guardian = floorEncounters.find(enemy => enemy.id === 'floor-guardian')!;
    expect(finishFloor(recordEncounterVictory(progress, guardian)).complete).toBe(true);
  });

  it('resolves floor battles through the deterministic R2B fixture simulator', () => {
    const first = simulateFloorEncounter(starter, maxHp, 'north-raider');
    const again = simulateFloorEncounter(starter, maxHp, 'north-raider');
    expect(first).toEqual(again);
    expect(first.events.some(event => event.type === 'activation')).toBe(true);
  });

  it('gives both route choices a useful but distinct build reward before the common guardian gate', () => {
    const safe = place(starter, 'bronze_xiphos', 'north-xiphos', 3, 0, 3);
    const risky = place(starter, 'venom_fang', 'south-fang', 3, 0);
    const safeFight = simulateFloorEncounter(safe, maxHp, 'vault-plunderer');
    const riskyFight = simulateFloorEncounter(risky, maxHp, 'vault-plunderer');
    const safeReady = place(place(safe,'bronze_aspis','shop-aspis',4,0),'ambrosia_flask','vault-flask',0,0);
    const riskReady = place(place(risky,'bronze_aspis','shop-aspis',4,0),'ambrosia_flask','vault-flask',0,0);
    const bareRisk = simulateFloorEncounter(starter,maxHp,'south-gateward');
    const shopOnly = place(starter,'bronze_aspis','shop-only-aspis',3,0);
    const shopOnlyRisk = simulateFloorEncounter(shopOnly,maxHp,'south-gateward');
    const shopOnlyVault = simulateFloorEncounter(shopOnly,maxHp,'vault-plunderer');
    const safeReadyFight = simulateFloorEncounter(safeReady,maxHp,'floor-guardian');
    const riskReadyFight = simulateFloorEncounter(riskReady,maxHp,'floor-guardian');
    const safeGuardian = simulateFloorEncounter(place(safe,'ambrosia_flask','vault-flask',0,0),maxHp,'floor-guardian');
    expect(safeFight.outcome).toEqual({ type:'victory',winnerId:'hoplite' });
    expect(riskyFight.outcome).toEqual({ type:'victory',winnerId:'vault-plunderer' });
    expect(bareRisk.outcome).toEqual({ type:'victory',winnerId:'south-gateward' });
    expect(shopOnlyRisk.outcome).toEqual({ type:'victory',winnerId:'hoplite' });
    expect(shopOnlyVault.outcome).toEqual({ type:'victory',winnerId:'vault-plunderer' });
    expect(safeReadyFight.outcome).toEqual({ type:'victory',winnerId:'hoplite' });
    expect(riskReadyFight.outcome).toEqual({ type:'victory',winnerId:'hoplite' });
    expect(safeGuardian.outcome).toEqual({ type:'victory',winnerId:'hoplite' });
    expect(simulateFloorEncounter(starter,maxHp,'floor-guardian').outcome).toEqual({ type:'victory',winnerId:'floor-guardian' });
    expect(safeFight.events.some(event => event.type === 'activation' && event.source && 'definitionId' in event.source && event.source.definitionId === 'bronze_xiphos')).toBe(true);
    expect(riskyFight.events.some(event => event.type === 'activation' && event.source && 'definitionId' in event.source && event.source.definitionId === 'venom_fang')).toBe(true);
    expect(['victory', 'draw', 'timeout']).toContain(safeFight.outcome.type);
    expect(['victory', 'draw', 'timeout']).toContain(riskyFight.outcome.type);
  });
});
