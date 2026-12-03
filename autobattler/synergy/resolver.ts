import type { ContentRegistry } from '../content';
import {
  compareStableIds,
  deepFreeze,
  type BattleSynergyBonusTotals,
  type BattleSynergyContribution,
  type BattleSynergyRule,
} from '../content';
import {
  markedItemIds,
  markerBoardCells,
  adjacentItemIds,
  type Cell,
  type InventoryState,
} from '../inventory';
import { adjacentCells, compareCells, keyOf } from '../inventory/geometry';
import { inspectState, markerCells } from '../inventory/state';
import type {
  SynergyItemResolution,
  SynergyMarkerCell,
  SynergyResolution,
  SynergyResolutionResult,
  SynergyRuleResolution,
  SynergyTargetMatch,
} from './model';

const EMPTY_BONUSES: BattleSynergyBonusTotals = Object.freeze({
  activationRateBps: 0,
  damageBonusBps: 0,
  armorBonusBps: 0,
  healingBonusBps: 0,
});

function compareContributions(left: BattleSynergyContribution, right: BattleSynergyContribution): number {
  return compareStableIds(left.recipientInstanceId, right.recipientInstanceId) ||
    compareStableIds(left.stat, right.stat) ||
    compareStableIds(left.sourceInstanceId, right.sourceInstanceId) ||
    compareStableIds(left.ruleId, right.ruleId) ||
    compareStableIds(left.matchedInstanceId, right.matchedInstanceId);
}

function matchesFilters(
  rule: BattleSynergyRule,
  instanceId: string,
  instances: ReadonlyMap<string, InventoryState['instances'][number]>,
  content: ContentRegistry,
): boolean {
  const instance = instances.get(instanceId);
  const definition = instance && content.getInventoryDefinition(instance.definitionId);
  if (!instance || !definition) return false;
  const { selector } = rule;
  return (selector.affinity === undefined || definition.affinities.includes(selector.affinity)) &&
    (selector.kind === undefined || definition.kind === selector.kind) &&
    (selector.definitionId === undefined || definition.id === selector.definitionId);
}

function emptyMarkerCells(): readonly SynergyMarkerCell[] { return []; }

/**
 * Resolves all declarative static synergies for one validated side of an inventory board.
 * The R1A query layer remains authoritative for adjacency and marker target selection.
 */
export function resolveSynergyLayout(inventory: InventoryState, content: ContentRegistry): SynergyResolutionResult {
  const inspected = inspectState(inventory, content.inventoryRegistry, content.inventoryRules);
  if (!inspected.ok) {
    return { ok: false, code: 'INVALID_INVENTORY', diagnostic: inspected.diagnostic };
  }

  const { state, cellsById, instances, placements, occupancy, unlocked } = inspected.value;
  const placementsInOrder = [...state.placements].sort((a, b) => compareStableIds(a.instanceId, b.instanceId));
  const adjacencyCache = new Map<string, readonly string[]>();
  const markedCache = new Map<string, readonly string[]>();
  const unlockedMarkerCache = new Map<string, ReadonlySet<string>>();
  const rawRules: SynergyRuleResolution[] = [];
  const contributions: BattleSynergyContribution[] = [];
  const bonusParts = new Map<string, Record<keyof BattleSynergyBonusTotals, bigint>>();

  for (const placement of placementsInOrder) {
    const sourceInstance = instances.get(placement.instanceId);
    const battleItem = sourceInstance && content.getBattleItem(sourceInstance.definitionId);
    const tier = battleItem?.tiers.find(candidate => candidate.tier === sourceInstance?.tier);
    if (!sourceInstance || !battleItem || !tier) {
      return {
        ok: false,
        code: 'INVALID_INVENTORY',
        diagnostic: 'A placed inventory item has no matching battle tier for synergy resolution.',
      };
    }

    for (const rule of [...(tier.synergies ?? [])].sort((a, b) => compareStableIds(a.id, b.id))) {
      const { geometry } = rule.selector;
      let candidateIds: readonly string[];
      if (geometry === 'adjacent') {
        let cached = adjacencyCache.get(sourceInstance.instanceId);
        if (!cached) {
          const query = adjacentItemIds(state, sourceInstance.instanceId, content.inventoryRegistry, content.inventoryRules);
          if (!query.ok) return { ok: false, code: 'INVALID_INVENTORY', diagnostic: query.diagnostic };
          cached = query.value;
          adjacencyCache.set(sourceInstance.instanceId, cached);
        }
        candidateIds = cached;
      } else if (geometry === 'marked') {
        let cached = markedCache.get(sourceInstance.instanceId);
        if (!cached) {
          const query = markedItemIds(state, sourceInstance.instanceId, content.inventoryRegistry, content.inventoryRules);
          if (!query.ok) return { ok: false, code: 'INVALID_INVENTORY', diagnostic: query.diagnostic };
          cached = query.value;
          markedCache.set(sourceInstance.instanceId, cached);
        }
        candidateIds = cached;
      } else {
        candidateIds = placementsInOrder
          .map(target => target.instanceId)
          .filter(targetId => targetId !== sourceInstance.instanceId);
      }

      const targetIds = candidateIds.filter(targetId => targetId !== sourceInstance.instanceId &&
        matchesFilters(rule, targetId, instances, content)).sort(compareStableIds);
      const markerRecords: SynergyMarkerCell[] = [];
      let matches: SynergyTargetMatch[] = [];

      if (geometry === 'adjacent') {
        const sourceCells = cellsById.get(sourceInstance.instanceId) ?? [];
        matches = targetIds.map(instanceId => {
          const targetContactCells = new Map<string, Cell>();
          for (const sourceCell of sourceCells) {
            for (const point of adjacentCells(sourceCell)) {
              if (occupancy.get(keyOf(point)) === instanceId) targetContactCells.set(keyOf(point), point);
            }
          }
          return {
            instanceId,
            cells: [...targetContactCells.values()].sort(compareCells),
          };
        });
      } else if (geometry === 'marked') {
        const markers = markerCells(placement, sourceInstance, content.inventoryRegistry);
        if (!markers.ok) return { ok: false, code: 'INVALID_INVENTORY', diagnostic: markers.diagnostic };
        let unlockedMarkerCells = unlockedMarkerCache.get(sourceInstance.instanceId);
        if (!unlockedMarkerCells) {
          const query = markerBoardCells(state, sourceInstance.instanceId, content.inventoryRegistry, content.inventoryRules);
          if (!query.ok) return { ok: false, code: 'INVALID_INVENTORY', diagnostic: query.diagnostic };
          unlockedMarkerCells = new Set(query.value.map(keyOf));
          unlockedMarkerCache.set(sourceInstance.instanceId, unlockedMarkerCells);
        }

        const boardCells = state.unlockedCells;
        const minX = Math.min(...boardCells.map(cell => cell.x));
        const minY = Math.min(...boardCells.map(cell => cell.y));
        const maxX = Math.max(...boardCells.map(cell => cell.x));
        const maxY = Math.max(...boardCells.map(cell => cell.y));
        const uniqueMarkers = new Map<string, Cell>();
        for (const cell of markers.value) uniqueMarkers.set(keyOf(cell), cell);

        matches = targetIds.map(instanceId => {
          const targetCells: Cell[] = [];
          for (const marker of uniqueMarkers.values()) {
            if (occupancy.get(keyOf(marker)) === instanceId) targetCells.push(marker);
          }
          return { instanceId, cells: targetCells.sort(compareCells) };
        });

        for (const marker of [...uniqueMarkers.values()].sort(compareCells)) {
          const key = keyOf(marker);
          const targetInstanceId = occupancy.get(key);
          const inBoardBounds = marker.x >= minX && marker.x <= maxX && marker.y >= minY && marker.y <= maxY;
          if (targetInstanceId !== undefined) {
            const isSelf = targetInstanceId === sourceInstance.instanceId;
            const status = !isSelf && targetIds.includes(targetInstanceId) ? 'matched' : 'filtered';
            markerRecords.push({ cell: marker, status, targetInstanceId });
          } else if (!inBoardBounds) {
            markerRecords.push({ cell: marker, status: 'outOfBounds' });
          } else if (!unlockedMarkerCells.has(key) || !unlocked.has(key)) {
            markerRecords.push({ cell: marker, status: 'locked' });
          } else {
            markerRecords.push({ cell: marker, status: 'empty' });
          }
        }
      } else {
        matches = targetIds.map(instanceId => ({ instanceId, cells: [] }));
      }

      const matchedIds = new Set(matches.map(match => match.instanceId));
      const canonicalMatches = matches.filter(match => matchedIds.delete(match.instanceId))
        .map(match => ({ ...match, cells: [...new Map(match.cells.map(cell => [keyOf(cell), cell])).values()].sort(compareCells) }))
        .sort((a, b) => compareStableIds(a.instanceId, b.instanceId));
      const active = canonicalMatches.length > 0;
      rawRules.push({
        sourceInstanceId: sourceInstance.instanceId,
        ruleId: rule.id,
        geometry,
        status: active ? 'active' : 'inactive',
        ...(!active && { reason: geometry === 'adjacent'
          ? 'No adjacent item matches the configured filters.'
          : geometry === 'marked'
            ? 'No marked item matches the configured filters.'
            : 'No other placed item matches the configured filters.' }),
        matches: canonicalMatches,
        markerCells: geometry === 'marked' ? markerRecords : emptyMarkerCells(),
      });

      for (const match of canonicalMatches) {
        const recipientInstanceId = rule.recipient === 'source' ? sourceInstance.instanceId : match.instanceId;
        const contribution: BattleSynergyContribution = {
          sourceInstanceId: sourceInstance.instanceId,
          ruleId: rule.id,
          matchedInstanceId: match.instanceId,
          recipientInstanceId,
          stat: rule.modifier.stat,
          amountBps: rule.modifier.amountBps,
        };
        contributions.push(contribution);
        const totals = bonusParts.get(recipientInstanceId) ?? {
          activationRateBps: 0n,
          damageBonusBps: 0n,
          armorBonusBps: 0n,
          healingBonusBps: 0n,
        };
        totals[contribution.stat] += BigInt(contribution.amountBps);
        bonusParts.set(recipientInstanceId, totals);
      }
    }
  }

  const canonicalContributions = contributions.sort(compareContributions);
  const items: SynergyItemResolution[] = [];
  for (const placement of placementsInOrder) {
    const parts = bonusParts.get(placement.instanceId) ?? {
      activationRateBps: 0n,
      damageBonusBps: 0n,
      armorBonusBps: 0n,
      healingBonusBps: 0n,
    };
    if (Object.values(parts).some(value => value > BigInt(Number.MAX_SAFE_INTEGER))) {
      return {
        ok: false,
        code: 'ARITHMETIC_OVERFLOW',
        diagnostic: 'Synergy contributions exceed the safe integer range for item ' + placement.instanceId + '.',
      };
    }
    const safeTotals: BattleSynergyBonusTotals = {
      activationRateBps: Number(parts.activationRateBps),
      damageBonusBps: Number(parts.damageBonusBps),
      armorBonusBps: Number(parts.armorBonusBps),
      healingBonusBps: Number(parts.healingBonusBps),
    };
    items.push({
      instanceId: placement.instanceId,
      bonuses: safeTotals,
      contributions: canonicalContributions.filter(entry => entry.recipientInstanceId === placement.instanceId),
    });
  }

  const result: SynergyResolution = {
    rules: rawRules.sort((a, b) => compareStableIds(a.sourceInstanceId, b.sourceInstanceId) || compareStableIds(a.ruleId, b.ruleId)),
    items,
    contributions: canonicalContributions,
  };
  return { ok: true, value: deepFreeze(result) };
}
