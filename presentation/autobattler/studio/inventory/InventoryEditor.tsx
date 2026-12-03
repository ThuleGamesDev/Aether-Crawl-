import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  applyCommand,
  occupiedCells,
  previewCommand,
  type Cell,
  type InventoryCommand,
  type InventoryItemDefinition,
  type InventoryState,
  type ItemInstance,
  type Rotation,
} from '../../../../autobattler/inventory';
import { resolveEffectiveCooldownMs } from '../../../../autobattler/combat';
import { resolveTriggerItemTargets } from '../../../../autobattler/combat';
import type { BattleItemTier, ResolvedBattleItem } from '../../../../autobattler/content';
import type { BattleSynergySelector } from '../../../../autobattler/content';
import { resolveSynergyLayout, resolveSynergyTargets } from '../../../../autobattler/synergy';
import type { SynergyMarkerState, SynergyRuleResolution } from '../../../../autobattler/synergy';
import { makeFootprintPreview, makeInventoryBoardView, type BoardItemView } from '../../inventoryPresentation';
import { makeItemTooltipData } from '../../itemTooltipData';
import { FIXTURE_ITEM_ARTWORK, itemArtworkPath } from '../../itemArtwork';
import { resolveAssetUrl } from '../../../../services/assetUrl';
import type { InventoryEditorProps } from '../contracts';
import './inventoryEditor.css';

const BOARD_WIDTH = 6;
const BOARD_HEIGHT = 5;
const HISTORY_LIMIT = 30;

export interface R2BSpatialSelectorPreview {
  readonly key: string;
  readonly effectId: string;
  readonly kind: 'triggerTarget' | 'conditionSource';
  readonly geometry: 'self' | BattleSynergySelector['geometry'];
  readonly selector: BattleSynergySelector;
  readonly matchIds: readonly string[];
  readonly select?: 'firstMatch' | 'eachMatch';
  readonly diagnostic?: string;
}

function itemMatchesSelector(
  state: InventoryState,
  content: InventoryEditorProps['content'],
  instanceId: string,
  selector: BattleSynergySelector,
): boolean {
  if (!state.placements.some(placement => placement.instanceId === instanceId)) return false;
  const instance = state.instances.find(item => item.instanceId === instanceId);
  const definition = instance && content.getInventoryDefinition(instance.definitionId);
  return Boolean(definition &&
    (selector.affinity === undefined || definition.affinities.includes(selector.affinity)) &&
    (selector.kind === undefined || definition.kind === selector.kind) &&
    (selector.definitionId === undefined || definition.id === selector.definitionId));
}

/** Projects the shared spatial resolver's actual R2B selector matches for the selected placed item. */
export function resolveR2BSpatialSelectorPreviews(
  state: InventoryState,
  content: InventoryEditorProps['content'],
  listenerInstanceId: string,
  activeItems: readonly ResolvedBattleItem[] = [],
): readonly R2BSpatialSelectorPreview[] {
  const instance = state.instances.find(item => item.instanceId === listenerInstanceId);
  if (!instance) return [];
  const tier = content.getBattleItem(instance.definitionId)?.tiers.find(itemTier => itemTier.tier === instance.tier);
  if (!tier) return [];
  const previews: R2BSpatialSelectorPreview[] = [];
  const query = (
    key: string,
    effectId: string,
    kind: R2BSpatialSelectorPreview['kind'],
    selector: BattleSynergySelector,
    select?: R2BSpatialSelectorPreview['select'],
  ) => {
    const result = kind === 'triggerTarget' && select
      ? resolveTriggerItemTargets(state, content, listenerInstanceId, { type: 'triggerItem', selector, select }, activeItems)
      : resolveSynergyTargets(state, content, listenerInstanceId, selector);
    previews.push({
      key, effectId, kind, selector,
      geometry: selector.geometry,
      matchIds: result.ok ? result.value : [],
      ...(select && { select }),
      ...(!result.ok && { diagnostic: `${result.code}: ${result.diagnostic}` }),
    });
  };

  for (const effect of tier.effects) {
    if (effect.action.type === 'triggerItem') {
      query(JSON.stringify([effect.id, 'triggerItem']), effect.id, 'triggerTarget', effect.action.selector, effect.action.select);
    }
    effect.conditions?.forEach((condition, index) => {
      if (condition.type !== 'sourceItem') return;
      if (condition.relation === 'self') {
        const selector: BattleSynergySelector = {
          geometry: 'global',
          ...(condition.affinity && { affinity: condition.affinity }),
          ...(condition.kind && { kind: condition.kind }),
          ...(condition.definitionId && { definitionId: condition.definitionId }),
        };
        previews.push({
          key: JSON.stringify([effect.id, 'sourceItem', index]), effectId: effect.id, kind: 'conditionSource', selector, geometry: 'self',
          matchIds: itemMatchesSelector(state, content, listenerInstanceId, selector) ? [listenerInstanceId] : [],
        });
      } else {
        const selector: BattleSynergySelector = {
          geometry: condition.relation,
          ...(condition.affinity && { affinity: condition.affinity }),
          ...(condition.kind && { kind: condition.kind }),
          ...(condition.definitionId && { definitionId: condition.definitionId }),
        };
        query(JSON.stringify([effect.id, 'sourceItem', index]), effect.id, 'conditionSource', selector);
      }
    });
  }
  return previews;
}

export function R2BSpatialSelectorPanel({
  previews, state, content,
}: {
  previews: readonly R2BSpatialSelectorPreview[];
  state: InventoryState;
  content: InventoryEditorProps['content'];
}) {
  if (!previews.length) return null;
  return <section className="ab-studio-synergy-details" data-testid="ab-r2b-spatial-selector-preview" aria-label="R2B spatial selector preview">
    <strong>R2B Spatial Preview · shared resolver</strong>
    <p>Green item cells are eligible extra-activation targets; gold outlines are potential sourceItem matches. Geometry and filters come from the shared resolver. Staged and passive items stay inactive.</p>
    {previews.map(preview => <article key={preview.key} data-r2b-selector-kind={preview.kind} data-r2b-effect-id={preview.effectId} data-r2b-geometry={preview.geometry}>
      <div><b>{preview.kind === 'triggerTarget' ? 'Eligible extra-activation targets' : 'Potential triggering sources'}</b><span>{preview.effectId} · {preview.geometry}{preview.select ? ` · ${preview.select}` : ''}</span></div>
      {preview.diagnostic
        ? <small role="status">Preview unavailable · {preview.diagnostic}</small>
        : preview.matchIds.length
          ? preview.matchIds.map(instanceId => {
            const instance = state.instances.find(item => item.instanceId === instanceId);
            const definition = instance && content.getInventoryDefinition(instance.definitionId);
            return <small key={instanceId} data-r2b-spatial-match={preview.kind} data-item-id={instanceId}>
              {definition?.name ?? instance?.definitionId ?? instanceId} · {instanceId}
            </small>;
          })
          : <small>{preview.kind === 'triggerTarget' ? 'No eligible placed items can be activated by this selector.' : 'No active placed items match these filters.'}</small>}
    </article>)}
  </section>;
}

type Location = 'board' | 'staging';
interface SelectionAnchor {
  readonly localCell: Cell;
  readonly boardCell?: Cell;
}
interface RotationPreview {
  readonly instanceId: string;
  readonly rotation: Rotation;
  readonly anchor?: Cell;
  readonly valid: boolean;
  readonly diagnostic?: string;
  readonly synergyDelta?: string;
}
interface DragState {
  readonly instanceId: string;
  readonly pointerId: number;
  readonly source: Location;
  readonly localGrabCell: Cell;
  readonly rotation: Rotation;
  readonly startX: number;
  readonly startY: number;
  readonly moved: boolean;
  readonly target?: Cell;
  readonly valid?: boolean;
  readonly diagnostic?: string;
  readonly synergyDelta?: string;
}

const cellKey = ({ x, y }: Cell) => `${x},${y}`;

function formatBasisPoints(value: number | bigint): string {
  const amount = typeof value === 'bigint' ? value : BigInt(value);
  const sign = amount < 0n ? '-' : '+';
  const absolute = amount < 0n ? -amount : amount;
  const fraction = String(absolute % 100n).padStart(2, '0').replace(/0+$/, '');
  return `${sign}${absolute / 100n}${fraction ? `.${fraction}` : ''}%`;
}

function itemMap(state: InventoryState): Map<string, ItemInstance> {
  return new Map(state.instances.map(instance => [instance.instanceId, instance]));
}

function mapLocation(state: InventoryState, id: string): Location | undefined {
  if (state.placements.some(placement => placement.instanceId === id)) return 'board';
  if (state.stagingIds.includes(id)) return 'staging';
  return undefined;
}

function turnPoint(point: Cell, turns: number): Cell {
  let { x, y } = point;
  for (let turn = 0; turn < turns; turn++) [x, y] = [-y, x];
  return { x, y };
}

/** Maps the pointer's original cell to the same material point after a R1A rotation. */
function rotatedGrabCell(definition: InventoryItemDefinition, localCell: Cell, rotation: Rotation): Cell {
  const turned = definition.footprint.map(cell => turnPoint(cell, rotation));
  const minX = Math.min(...turned.map(cell => cell.x));
  const minY = Math.min(...turned.map(cell => cell.y));
  const point = turnPoint(localCell, rotation);
  return { x: point.x - minX, y: point.y - minY };
}

function baseGrabCell(definition: InventoryItemDefinition, rotatedLocalCell: Cell, rotation: Rotation): Cell {
  const turned = definition.footprint.map(cell => turnPoint(cell, rotation));
  const minX = Math.min(...turned.map(cell => cell.x));
  const minY = Math.min(...turned.map(cell => cell.y));
  const index = turned.findIndex(cell => cell.x - minX === rotatedLocalCell.x && cell.y - minY === rotatedLocalCell.y);
  return index >= 0 ? definition.footprint[index] : definition.footprint[0] ?? { x: 0, y: 0 };
}

function nextInstanceId(state: InventoryState, side: string, definitionId: string): string {
  const used = new Set(state.instances.map(instance => instance.instanceId));
  const safeSide = side.replace(/[^a-z0-9-]/gi, '-');
  const safeDefinition = definitionId.replace(/[^a-z0-9-]/gi, '-');
  for (let suffix = 1; suffix < Number.MAX_SAFE_INTEGER; suffix++) {
    const candidate = `${safeSide}-${safeDefinition}-${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
  throw new Error('No unused item instance ID is available.');
}

function applyRelocation(
  state: InventoryState,
  instanceId: string,
  anchor: Cell,
  rotation: Rotation,
  registry: InventoryEditorProps['content']['inventoryRegistry'],
  rules: InventoryEditorProps['content']['inventoryRules'],
  preview: boolean,
) {
  const instance = state.instances.find(value => value.instanceId === instanceId);
  if (!instance) return { ok: false as const, code: 'UNKNOWN_INSTANCE', diagnostic: `Unknown instance ${instanceId}.`, state };
  const execute = preview ? previewCommand : applyCommand;
  const removed = execute(state, { type: 'Remove', instanceId }, registry, rules);
  if (!removed.ok) return removed;
  return execute(removed.state, { type: 'Place', instance, anchor, rotation }, registry, rules);
}

function ItemIcon({ definition, compact = false }: { definition: InventoryItemDefinition; compact?: boolean }) {
  const path = (definition.iconAssetId && FIXTURE_ITEM_ARTWORK[definition.iconAssetId]) || itemArtworkPath(definition.id);
  return path
    ? <img className={`ab-studio-item-art ${compact ? 'is-compact' : ''}`} src={resolveAssetUrl(path)} alt="" draggable={false} />
    : <span className="ab-studio-item-fallback" data-art-source="local-studio-placeholder" title="Local studio preview-art placeholder" aria-label="Local studio preview-art placeholder">{definition.name.slice(0, 1)}</span>;
}

function FootprintGlyph({ definition, rotation }: { definition: InventoryItemDefinition; rotation: Rotation }) {
  const shape = makeFootprintPreview(definition, rotation);
  const cells = Array.from({ length: shape.width * shape.height }, (_, index) => {
    const x = index % shape.width;
    const y = Math.floor(index / shape.width);
    const point = { x: x - shape.offsetX, y: y - shape.offsetY };
    const filled = shape.cells.some(cell => cell.x === point.x && cell.y === point.y);
    const marker = shape.markers.some(cell => cell.x === point.x && cell.y === point.y);
    return <span key={`${x}:${y}`} className={`${filled ? 'is-filled' : ''} ${marker ? 'is-marker' : ''}`} />;
  });
  return <span className="ab-studio-footprint-glyph" role="img" aria-label={`${definition.name} shape at ${rotation * 90} degrees`} style={{ gridTemplateColumns: `repeat(${shape.width}, 6px)` }}>{cells}</span>;
}

function BoardItemCell({
  item,
  boardItem,
  artwork,
  selected,
}: {
  item: ItemInstance;
  boardItem: BoardItemView;
  artwork: boolean;
  selected: boolean;
}) {
  const rarityClass = `rarity-${boardItem.definition.rarity}`;
  return <>
    <span className={`ab-studio-footprint ${rarityClass} ${selected ? 'is-selected' : ''}`} aria-hidden="true" />
    {artwork && <span className={`ab-studio-item-face ${rarityClass} ${selected ? 'is-selected' : ''}`} aria-hidden="true">
      <ItemIcon definition={boardItem.definition} />
      <span className="ab-studio-item-tier">{['I', 'II', 'III', 'IV', 'V'][item.tier - 1] ?? item.tier}</span>
      <span className="ab-studio-item-rarity" />
      {boardItem.definition.affinities[0] && <span className="ab-studio-item-affinity" aria-label={`${boardItem.definition.affinities[0]} affinity`}>{boardItem.definition.affinities[0].slice(0, 1).toUpperCase()}</span>}
    </span>}
  </>;
}

export function InventoryEditor({
  side,
  label,
  content,
  state,
  synergyResolution,
  resolvedSnapshot,
  readOnly,
  resetToken,
  onStateChange,
  onResetBoard,
}: InventoryEditorProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedAnchor, setSelectedAnchor] = useState<SelectionAnchor | null>(null);
  const [catalogId, setCatalogId] = useState(content.getDefinitionIds()[0] ?? '');
  const [catalogTier, setCatalogTier] = useState(1);
  const [catalogRotation, setCatalogRotation] = useState<Rotation>(0);
  const [rotationPreview, setRotationPreview] = useState<RotationPreview | null>(null);
  const [diagnostic, setDiagnostic] = useState('');
  const [focusedCell, setFocusedCell] = useState<Cell>({ x: 0, y: 0 });
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const ignoreClickRef = useRef(false);
  const historyRef = useRef<{ past: InventoryState[]; future: InventoryState[] }>({ past: [], future: [] });
  const [historyRevision, setHistoryRevision] = useState(0);
  const editorRootRef = useRef<HTMLElement>(null);

  const definitions = useMemo(() => content.getDefinitionIds().flatMap(id => {
    const definition = content.getInventoryDefinition(id);
    return definition ? [definition] : [];
  }), [content]);
  const definitionById = useMemo(() => new Map(definitions.map(definition => [definition.id, definition])), [definitions]);
  const instanceById = useMemo(() => itemMap(state), [state]);
  const boardViewState = state;
  const boardView = useMemo(
    () => makeInventoryBoardView(boardViewState, content.inventoryRegistry, BOARD_WIDTH, BOARD_HEIGHT),
    [boardViewState, content],
  );
  const placements = useMemo(() => new Map(state.placements.map(placement => [placement.instanceId, placement])), [state]);
  const stagingCapacity = content.inventoryRules.stagingCapacity;
  const selectedInstance = selectedId ? instanceById.get(selectedId) : undefined;
  const selectedDefinition = selectedInstance ? content.getInventoryDefinition(selectedInstance.definitionId) : undefined;
  const selectedTier: BattleItemTier | undefined = selectedInstance
    ? content.getBattleItem(selectedInstance.definitionId)?.tiers.find(itemTier => itemTier.tier === selectedInstance.tier)
    : undefined;
  const selectedLocation = selectedId ? mapLocation(state, selectedId) : undefined;
  const selectedPlacement = selectedId ? placements.get(selectedId) : undefined;
  const placementRotation = selectedId ? (rotationPreview?.instanceId === selectedId ? rotationPreview.rotation : selectedPlacement?.rotation ?? 0) : 0;
  const occupiedByCell = boardView.itemCells;
  const artworkCellByItem = useMemo(() => new Map(boardView.items.map(item => {
    const cell = item.occupiedCells[Math.floor((item.occupiedCells.length - 1) / 2)];
    return cell ? [item.instance.instanceId, cellKey(cell)] as const : [item.instance.instanceId, ''] as const;
  })), [boardView.items]);
  const markerByCell = boardView.markerOwners;
  const resolvedSynergies = synergyResolution.ok ? synergyResolution.value : undefined;
  const selectedSourceRules = resolvedSynergies?.rules.filter(rule => rule.sourceInstanceId === selectedId) ?? [];
  const selectedSynergyItem = resolvedSynergies?.items.find(item => item.instanceId === selectedId);
  const selectedResolvedItem: ResolvedBattleItem | undefined = resolvedSnapshot?.activeItems.find(item => item.instanceId === selectedId);
  const selectedContributions = selectedSynergyItem?.contributions ?? [];
  const incomingRuleKeys = new Set(selectedContributions.map(entry => JSON.stringify([entry.sourceInstanceId, entry.ruleId])));
  const relatedRules = resolvedSynergies?.rules.filter(rule =>
    rule.sourceInstanceId === selectedId || incomingRuleKeys.has(JSON.stringify([rule.sourceInstanceId, rule.ruleId]))) ?? [];
  const relatedSourceIds = new Set(relatedRules.map(rule => rule.sourceInstanceId));
  const markerStateByCell = new Map<string, { status: SynergyMarkerState; sourceInstanceId: string; ruleId: string; targetInstanceId?: string }>();
  const matchedCellsByItem = new Map<string, Set<string>>();
  const selectedMatchIds = new Set<string>();
  const statePriority: Record<SynergyMarkerState, number> = { matched: 5, filtered: 4, empty: 3, locked: 2, outOfBounds: 1 };
  for (const rule of relatedRules) {
    for (const marker of rule.markerCells) {
      const key = cellKey(marker.cell);
      const old = markerStateByCell.get(key);
      if (!old || statePriority[marker.status] > statePriority[old.status]) {
        markerStateByCell.set(key, { status: marker.status, sourceInstanceId: rule.sourceInstanceId, ruleId: rule.ruleId, ...(marker.targetInstanceId && { targetInstanceId: marker.targetInstanceId }) });
      }
    }
    const relevantMatches = rule.sourceInstanceId === selectedId
      ? rule.matches
      : rule.matches.filter(match => match.instanceId === selectedId);
    for (const match of relevantMatches) {
      selectedMatchIds.add(match.instanceId);
      const cells = matchedCellsByItem.get(match.instanceId) ?? new Set<string>();
      match.cells.forEach(cell => cells.add(cellKey(cell)));
      matchedCellsByItem.set(match.instanceId, cells);
    }
  }
  const actionApplicability = (instanceId: string, stat: string): string | undefined => {
    const instance = instanceById.get(instanceId);
    const tier = instance && content.getBattleItem(instance.definitionId)?.tiers.find(itemTier => itemTier.tier === instance.tier);
    if (!tier) return 'Not applicable · no active tier data.';
    if (stat === 'activationRateBps') return tier.cooldownMs === undefined ? 'Not applicable · no item timer.' : undefined;
    if (stat === 'damageBonusBps') return tier.effects.some(effect => effect.action.type === 'damage') ? undefined : 'Not applicable · no direct damage action.';
    if (stat === 'armorBonusBps') return tier.effects.some(effect => effect.action.type === 'grantArmor') ? undefined : 'Not applicable · no armor action.';
    if (stat === 'healingBonusBps') return tier.effects.some(effect => effect.action.type === 'heal') ? undefined : 'Not applicable · no healing action.';
    return undefined;
  };
  const markerReason = (status: SynergyMarkerState): string => {
    switch (status) {
      case 'matched': return 'Accepted by the shared synergy resolver.';
      case 'filtered': return 'Target did not pass all declared AND filters.';
      case 'empty': return 'No item occupies this marked cell.';
      case 'locked': return 'This marker overlaps a locked inventory cell.';
      case 'outOfBounds': return 'This marker lies outside the inventory board.';
    }
  };
  const effectiveCooldownMs = selectedTier?.cooldownMs !== undefined && resolvedSnapshot
    ? (() => {
      const timer = resolveEffectiveCooldownMs(
        selectedTier.cooldownMs,
        resolvedSnapshot.resolvedStats.activationRateBps,
        selectedSynergyItem?.bonuses.activationRateBps ?? 0,
        content.ruleset.minCooldownMs,
      );
      return timer.ok ? timer.value : undefined;
    })()
    : undefined;
  const selectedTooltip = selectedDefinition && selectedTier
    ? makeItemTooltipData(selectedDefinition, selectedTier, placementRotation, {
      rules: selectedSourceRules,
      contributions: resolvedSynergies?.contributions.filter(entry => entry.sourceInstanceId === selectedId) ?? [],
      bonuses: selectedSynergyItem?.bonuses,
      resolvedItem: selectedResolvedItem,
      globalActivationRateBps: resolvedSnapshot?.resolvedStats.activationRateBps,
      effectiveCooldownMs,
      staged: selectedLocation === 'staging',
      statusDefinitions: content.ruleset.statusDefinitions,
    })
    : undefined;
  const r2bSpatialPreviews = useMemo(
    () => selectedId ? resolveR2BSpatialSelectorPreviews(state, content, selectedId, resolvedSnapshot?.activeItems) : [],
    [state, content, selectedId, resolvedSnapshot],
  );
  const describeSynergyDelta = (candidateState: InventoryState): string => {
    const candidateResolution = resolveSynergyLayout(candidateState, content);
    if (!candidateResolution.ok) return `Synergy preview unavailable: ${candidateResolution.diagnostic}`;
    const before = new Map((resolvedSynergies?.items ?? []).map(item => [item.instanceId, item.bonuses]));
    const after = new Map(candidateResolution.value.items.map(item => [item.instanceId, item.bonuses]));
    const stats = [
      ['activationRateBps', 'item-local rate'],
      ['damageBonusBps', 'direct damage'],
      ['armorBonusBps', 'armor actions'],
      ['healingBonusBps', 'healing actions'],
    ] as const;
    const changes: string[] = [];
    for (const id of [...new Set([...before.keys(), ...after.keys()])].sort()) {
      const old = before.get(id);
      const next = after.get(id);
      for (const [stat, label] of stats) {
        const difference = (next?.[stat] ?? 0) - (old?.[stat] ?? 0);
        if (difference) {
          const sign = difference > 0 ? '+' : '';
          changes.push(`${content.getInventoryDefinition(instanceById.get(id)?.definitionId ?? '')?.name ?? id} ${label} ${sign}${(difference / 100).toFixed(Math.abs(difference) % 100 ? 2 : 0)}%`);
        }
      }
    }
    return changes.length ? `Synergy preview · ${changes.join(' · ')}` : 'Synergy preview · no resolved item values change.';
  };
  const ghostCells = useMemo(() => {
    const dragInstance = drag ? instanceById.get(drag.instanceId) : undefined;
    const dragDefinition = dragInstance ? content.getInventoryDefinition(dragInstance.definitionId) : undefined;
    if (drag?.target && dragDefinition) {
      const result = occupiedCells(dragDefinition.footprint, drag.target, drag.rotation);
      return result.ok ? new Set(result.value.map(cellKey)) : new Set<string>();
    }
    if (rotationPreview?.anchor && selectedDefinition) {
      const result = occupiedCells(selectedDefinition.footprint, rotationPreview.anchor, rotationPreview.rotation);
      return result.ok ? new Set(result.value.map(cellKey)) : new Set<string>();
    }
    return new Set<string>();
  }, [drag, rotationPreview, selectedId, selectedDefinition, instanceById, content]);

  useEffect(() => {
    historyRef.current = { past: [], future: [] };
    setHistoryRevision(value => value + 1);
    setSelectedId(null);
    setSelectedAnchor(null);
    setRotationPreview(null);
    setDrag(null);
    dragRef.current = null;
    setDiagnostic('');
  }, [resetToken, content.contentVersion]);

  useEffect(() => {
    if (!definitionById.has(catalogId)) setCatalogId(definitions[0]?.id ?? '');
    if (catalogTier > content.inventoryRules.maxTier) setCatalogTier(content.inventoryRules.maxTier);
  }, [catalogId, catalogTier, content.inventoryRules.maxTier, definitionById, definitions]);

  const pushState = (next: InventoryState, historyLabel: string) => {
    if (readOnly) return;
    historyRef.current.past.push(state);
    if (historyRef.current.past.length > HISTORY_LIMIT) historyRef.current.past.shift();
    historyRef.current.future = [];
    setHistoryRevision(value => value + 1);
    onStateChange(next, historyLabel);
    setDiagnostic('');
    setRotationPreview(null);
  };

  const commitCommand = (command: InventoryCommand, historyLabel: string) => {
    const result = applyCommand(state, command, content.inventoryRegistry, content.inventoryRules);
    if (!result.ok) {
      setDiagnostic(`${result.code}: ${result.diagnostic}`);
      return false;
    }
    pushState(result.state, historyLabel);
    return true;
  };

  const commitRelocation = (id: string, anchor: Cell, rotation: Rotation, historyLabel: string) => {
    const candidate = applyRelocation(state, id, anchor, rotation, content.inventoryRegistry, content.inventoryRules, true);
    if (!candidate.ok) {
      setDiagnostic(`${candidate.code}: ${candidate.diagnostic}`);
      return false;
    }
    const synergyDelta = describeSynergyDelta(candidate.state);
    const result = applyRelocation(state, id, anchor, rotation, content.inventoryRegistry, content.inventoryRules, false);
    if (!result.ok) {
      setDiagnostic(`${result.code}: ${result.diagnostic}`);
      return false;
    }
    pushState(result.state, historyLabel);
    setDiagnostic(synergyDelta);
    return true;
  };

  const undo = () => {
    if (readOnly) return;
    const previous = historyRef.current.past.pop();
    if (!previous) return;
    historyRef.current.future.push(state);
    setHistoryRevision(value => value + 1);
    onStateChange(previous, 'Undo inventory change');
    setRotationPreview(null);
    setDiagnostic('');
  };

  const redo = () => {
    if (readOnly) return;
    const next = historyRef.current.future.pop();
    if (!next) return;
    historyRef.current.past.push(state);
    if (historyRef.current.past.length > HISTORY_LIMIT) historyRef.current.past.shift();
    setHistoryRevision(value => value + 1);
    onStateChange(next, 'Redo inventory change');
    setRotationPreview(null);
    setDiagnostic('');
  };

  const chooseInstance = (id: string, cell?: Cell) => {
    const placement = placements.get(id);
    setSelectedId(id);
    setRotationPreview(null);
    setDiagnostic('');
    if (cell && placement) {
      const definition = content.getInventoryDefinition(instanceById.get(id)?.definitionId ?? '');
      const rotatedLocalCell = { x: cell.x - placement.anchor.x, y: cell.y - placement.anchor.y };
      setSelectedAnchor({
        localCell: definition ? baseGrabCell(definition, rotatedLocalCell, placement.rotation) : rotatedLocalCell,
        boardCell: cell,
      });
    } else {
      setSelectedAnchor(null);
    }
  };

  const prepareRotation = () => {
    if (readOnly) return;
    if (!selectedId) {
      if (!catalogId) return;
      setCatalogRotation(value => ((value + 1) % 4) as Rotation);
      setDiagnostic('New items rotate before placement. Choose an open board cell to place the item.');
      return;
    }
    const instance = instanceById.get(selectedId);
    const definition = instance && content.getInventoryDefinition(instance.definitionId);
    if (!instance || !definition) return;
    const nextRotation = ((placementRotation + 1) % 4) as Rotation;
    if (selectedLocation !== 'board' || !selectedPlacement) {
      setRotationPreview({ instanceId: selectedId, rotation: nextRotation, valid: true, synergyDelta: 'Staged item has no active synergy until it is placed.' });
      setDiagnostic('Rotation preview ready. Choose an open board cell to place this staged item.');
      return;
    }
    const grab = selectedAnchor ?? {
      localCell: definition.footprint[0] ?? { x: 0, y: 0 },
      boardCell: selectedPlacement.anchor,
    };
    const grabBoardCell = grab.boardCell ?? {
      x: selectedPlacement.anchor.x + grab.localCell.x,
      y: selectedPlacement.anchor.y + grab.localCell.y,
    };
    const rotatedOffset = rotatedGrabCell(definition, grab.localCell, nextRotation);
    const anchor = { x: grabBoardCell.x - rotatedOffset.x, y: grabBoardCell.y - rotatedOffset.y };
    const candidate = applyRelocation(state, selectedId, anchor, nextRotation, content.inventoryRegistry, content.inventoryRules, true);
    if (!candidate.ok) {
      setRotationPreview({ instanceId: selectedId, rotation: nextRotation, anchor, valid: false, diagnostic: `${candidate.code}: ${candidate.diagnostic}` });
      setDiagnostic(`${candidate.code}: ${candidate.diagnostic}`);
      return;
    }
    const synergyDelta = describeSynergyDelta(candidate.state);
    setRotationPreview({ instanceId: selectedId, rotation: nextRotation, anchor, valid: true, synergyDelta });
    setDiagnostic(`Rotation preview · ${nextRotation * 90}°. ${synergyDelta} Apply to keep the grabbed cell anchored.`);
  };

  const applyRotationPreview = () => {
    if (!rotationPreview || !selectedId || !rotationPreview.valid || !rotationPreview.anchor || !selectedInstance) return;
    commitRelocation(selectedId, rotationPreview.anchor, rotationPreview.rotation, 'Rotate item');
  };

  const locationForPointer = (x: number, y: number): { type: 'board'; cell: Cell } | { type: 'staging' } | undefined => {
    const target = document.elementFromPoint(x, y);
    const targetBoard = target?.closest<HTMLElement>('[data-studio-board]');
    if (targetBoard && targetBoard !== editorRootRef.current) return undefined;
    const cellElement = target?.closest<HTMLElement>('[data-studio-cell]');
    if (cellElement) {
      const cellX = Number(cellElement.dataset.cellX);
      const cellY = Number(cellElement.dataset.cellY);
      if (Number.isSafeInteger(cellX) && Number.isSafeInteger(cellY)) return { type: 'board', cell: { x: cellX, y: cellY } };
    }
    return target?.closest('[data-studio-stage-drop]') ? { type: 'staging' } : undefined;
  };

  const pointerDown = (event: React.PointerEvent<HTMLElement>, id: string, source: Location, cell?: Cell) => {
    if (readOnly || event.button !== 0) return;
    event.currentTarget.focus();
    const instance = instanceById.get(id);
    const definition = instance && content.getInventoryDefinition(instance.definitionId);
    if (!instance || !definition) return;
    const placement = placements.get(id);
    const localGrabCell = source === 'board' && placement && cell
      ? baseGrabCell(definition, { x: cell.x - placement.anchor.x, y: cell.y - placement.anchor.y }, placement.rotation)
      : definition.footprint[0] ?? { x: 0, y: 0 };
    setRotationPreview(null);
    setDiagnostic('');
    const next: DragState = {
      instanceId: id,
      pointerId: event.pointerId,
      source,
      localGrabCell,
      rotation: rotationPreview?.instanceId === id ? rotationPreview.rotation : placement?.rotation ?? 0,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    };
    dragRef.current = next;
    setDrag(next);
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Pointer capture is optional for synthetic input. */ }
  };

  const pointerMove = (event: React.PointerEvent<HTMLElement>) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId || readOnly) return;
    const moved = current.moved || Math.hypot(event.clientX - current.startX, event.clientY - current.startY) >= 5;
    if (!moved) return;
    const target = locationForPointer(event.clientX, event.clientY);
    let updated: DragState = { ...current, moved, target: undefined, valid: undefined, diagnostic: undefined };
    if (target?.type === 'board') {
      const instance = instanceById.get(current.instanceId);
      const definition = instance && content.getInventoryDefinition(instance.definitionId);
      if (instance && definition) {
        const grab = rotatedGrabCell(definition, current.localGrabCell, current.rotation);
        const anchor = { x: target.cell.x - grab.x, y: target.cell.y - grab.y };
        const candidate = applyRelocation(state, current.instanceId, anchor, current.rotation, content.inventoryRegistry, content.inventoryRules, true);
        updated = {
          ...updated,
          target: anchor,
          valid: candidate.ok,
          diagnostic: candidate.ok ? undefined : `${candidate.code}: ${candidate.diagnostic}`,
          synergyDelta: candidate.ok ? describeSynergyDelta(candidate.state) : undefined,
        };
      }
    } else if (target?.type === 'staging') {
      const result = current.source === 'board'
        ? previewCommand(state, { type: 'Board-to-Staging', instanceId: current.instanceId }, content.inventoryRegistry, content.inventoryRules)
        : { ok: true as const, state };
      updated = {
        ...updated, valid: result.ok,
        diagnostic: result.ok ? undefined : `${result.code}: ${result.diagnostic}`,
        synergyDelta: result.ok ? describeSynergyDelta(result.state) : undefined,
      };
    } else {
      updated = { ...updated, valid: false, diagnostic: 'Drop onto an open board cell or the staging area.' };
    }
    dragRef.current = updated;
    setDrag(updated);
  };

  const pointerUp = (event: React.PointerEvent<HTMLElement>) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId) {
      if (ignoreClickRef.current) window.setTimeout(() => { ignoreClickRef.current = false; }, 0);
      return;
    }
    const target = locationForPointer(event.clientX, event.clientY);
    dragRef.current = null;
    setDrag(null);
    if (!current.moved) return;
    ignoreClickRef.current = true;
    window.setTimeout(() => { ignoreClickRef.current = false; }, 0);
    event.preventDefault();
    if (target?.type === 'staging') {
      if (current.source === 'board' && commitCommand({ type: 'Board-to-Staging', instanceId: current.instanceId }, 'Move item to staging')) {
        setSelectedId(current.instanceId);
        setSelectedAnchor(null);
      }
      return;
    }
    if (target?.type === 'board') {
      const instance = instanceById.get(current.instanceId);
      const definition = instance && content.getInventoryDefinition(instance.definitionId);
      if (!instance || !definition) return;
      const grab = rotatedGrabCell(definition, current.localGrabCell, current.rotation);
      const anchor = { x: target.cell.x - grab.x, y: target.cell.y - grab.y };
      if (commitRelocation(current.instanceId, anchor, current.rotation, 'Move or rotate item')) {
        setSelectedId(current.instanceId);
        setSelectedAnchor({ localCell: current.localGrabCell, boardCell: target.cell });
      }
      return;
    }
    setDiagnostic(current.diagnostic ?? 'Drop onto an open board cell or the staging area.');
  };

  const pointerCancel = (event: React.PointerEvent<HTMLElement>) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDrag(null);
    ignoreClickRef.current = false;
    setDiagnostic('Drag cancelled. The inventory was not changed.');
  };

  const cancelSelection = () => {
    if (dragRef.current) ignoreClickRef.current = true;
    dragRef.current = null;
    setDrag(null);
    setRotationPreview(null);
    setCatalogRotation(0);
    setSelectedId(null);
    setSelectedAnchor(null);
    setDiagnostic('Selection or preview cancelled.');
  };

  const placeSelectedOnCell = (cell: Cell) => {
    if (readOnly) return;
    if (!boardView.unlockedCells.has(cellKey(cell))) {
      setDiagnostic('LOCKED_CELL: This inventory cell is sealed.');
      return;
    }
    if (selectedId && selectedInstance && selectedDefinition) {
      const grab = selectedAnchor?.localCell ?? selectedDefinition.footprint[0] ?? { x: 0, y: 0 };
      const rotation = rotationPreview?.instanceId === selectedId ? rotationPreview.rotation : selectedPlacement?.rotation ?? 0;
      const transformed = rotatedGrabCell(selectedDefinition, grab, rotation);
      const anchor = { x: cell.x - transformed.x, y: cell.y - transformed.y };
      if (occupiedByCell.has(cellKey(cell)) && occupiedByCell.get(cellKey(cell)) !== selectedId) {
        const secondId = occupiedByCell.get(cellKey(cell))!;
        if (selectedLocation === 'board' && placements.has(secondId) && !rotationPreview) {
          const command: InventoryCommand = { type: 'Swap', firstId: selectedId, secondId };
          const candidate = previewCommand(state, command, content.inventoryRegistry, content.inventoryRules);
          if (!candidate.ok) {
            setDiagnostic(`${candidate.code}: ${candidate.diagnostic}`);
            return;
          }
          const synergyDelta = describeSynergyDelta(candidate.state);
          if (commitCommand(command, 'Swap inventory items')) {
            setSelectedId(selectedId);
            setSelectedAnchor({ localCell: grab, boardCell: cell });
            setDiagnostic(synergyDelta);
          }
          return;
        }
        setDiagnostic('OVERLAP: The target cell is occupied. Choose an open cell or swap two board items.');
        return;
      }
      if (commitRelocation(selectedId, anchor, rotation, selectedLocation === 'staging' ? 'Move item from staging to board' : 'Move item')) {
        setSelectedAnchor({ localCell: grab, boardCell: cell });
      }
      return;
    }
    if (catalogId) {
      const definition = content.getInventoryDefinition(catalogId);
      if (!definition) return;
      const instance: ItemInstance = { instanceId: nextInstanceId(state, side, definition.id), definitionId: definition.id, tier: catalogTier };
      const command: InventoryCommand = { type: 'Place', instance, anchor: cell, rotation: catalogRotation };
      const candidate = previewCommand(state, command, content.inventoryRegistry, content.inventoryRules);
      if (!candidate.ok) {
        setDiagnostic(`${candidate.code}: ${candidate.diagnostic}`);
        return;
      }
      const synergyDelta = describeSynergyDelta(candidate.state);
      if (commitCommand(command, `Place ${definition.name}`)) {
        setSelectedId(instance.instanceId);
        const localCell = definition.footprint[0] ?? { x: 0, y: 0 };
        const transformed = rotatedGrabCell(definition, localCell, catalogRotation);
        setSelectedAnchor({ localCell, boardCell: { x: cell.x + transformed.x, y: cell.y + transformed.y } });
        setDiagnostic(synergyDelta);
      }
      return;
    }
    setDiagnostic('Choose an item from the board, staging area or catalog first.');
  };

  const clickCell = (_event: React.MouseEvent<HTMLButtonElement>, cell: Cell) => {
    setFocusedCell(cell);
    if (ignoreClickRef.current) {
      ignoreClickRef.current = false;
      return;
    }
    const id = occupiedByCell.get(cellKey(cell));
    if (id) {
      if (selectedId && selectedId !== id) {
        placeSelectedOnCell(cell);
        return;
      }
      chooseInstance(id, cell);
      return;
    }
    placeSelectedOnCell(cell);
  };

  const startNewItem = () => {
    if (!catalogId || readOnly) return;
    setSelectedId(null);
    setSelectedAnchor(null);
    setRotationPreview(null);
    setDiagnostic('Choose an open board cell to place the selected catalog item. Items can only enter inventory through a board placement.');
  };

  const stageSelected = () => {
    if (!selectedId || !selectedLocation) return;
    if (selectedLocation !== 'board') {
      setDiagnostic('This item is already in staging. Choose a board cell to return it to the inventory.');
      return;
    }
    const command: InventoryCommand = { type: 'Board-to-Staging', instanceId: selectedId };
    const candidate = previewCommand(state, command, content.inventoryRegistry, content.inventoryRules);
    if (!candidate.ok) {
      setDiagnostic(`${candidate.code}: ${candidate.diagnostic}`);
      return;
    }
    const synergyDelta = describeSynergyDelta(candidate.state);
    if (commitCommand(command, 'Move item to staging')) setDiagnostic(synergyDelta);
  };

  const removeSelected = () => {
    if (!selectedId) return;
    const command: InventoryCommand = { type: 'Remove', instanceId: selectedId };
    const candidate = previewCommand(state, command, content.inventoryRegistry, content.inventoryRules);
    if (!candidate.ok) {
      setDiagnostic(`${candidate.code}: ${candidate.diagnostic}`);
      return;
    }
    const synergyDelta = describeSynergyDelta(candidate.state);
    if (commitCommand(command, 'Remove inventory item')) {
      setSelectedId(null);
      setSelectedAnchor(null);
      setDiagnostic(synergyDelta);
    }
  };

  const activateKeyboard = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelSelection();
      return;
    }
    if (event.key.toLowerCase() === 'r' && event.target instanceof HTMLElement && !['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target.tagName)) {
      event.preventDefault();
      prepareRotation();
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const movement: Record<string, readonly [number, number]> = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
    };
    const delta = movement[event.key];
    if (!delta) return;
    event.preventDefault();
    const next = {
      x: Math.max(0, Math.min(BOARD_WIDTH - 1, focusedCell.x + delta[0])),
      y: Math.max(0, Math.min(BOARD_HEIGHT - 1, focusedCell.y + delta[1])),
    };
    setFocusedCell(next);
    editorRootRef.current?.querySelector<HTMLButtonElement>(`[data-studio-cell][data-cell-x="${next.x}"][data-cell-y="${next.y}"]`)?.focus();
  };

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const activeInEditor = Boolean(editorRootRef.current?.contains(document.activeElement));
      const selectionActive = Boolean(selectedId || dragRef.current);
      if (!activeInEditor && !selectionActive) return;
      event.preventDefault();
      event.stopPropagation();
      cancelSelection();
    };
    window.addEventListener('keydown', handleEscape, true);
    return () => window.removeEventListener('keydown', handleEscape, true);
  }, [selectedId]);

  const cells = Array.from({ length: BOARD_WIDTH * BOARD_HEIGHT }, (_, index) => ({ x: index % BOARD_WIDTH, y: Math.floor(index / BOARD_WIDTH) }));
  const canUndo = !readOnly && historyRef.current.past.length > 0;
  const canRedo = !readOnly && historyRef.current.future.length > 0;
  const catalogDefinition = definitionById.get(catalogId);
  const stageSlots = Array.from({ length: stagingCapacity }, (_, index) => boardView.stagedItems[index]);
  void historyRevision;

  return <section ref={editorRootRef} className={`ab-studio-inventory ab-studio-inventory-editor side-${side}`} aria-label={`${label} inventory editor`} data-studio-board={side} onKeyDown={activateKeyboard}>
    <div className="ab-studio-inventory-head">
      <div><span className="ab-studio-kicker">{side === 'hero' ? 'HERO BUILD' : 'OPPONENT BUILD'}</span><h2>{label} Inventory</h2></div>
      <div className="ab-studio-inventory-head-actions"><strong>{state.placements.length} placed · {state.stagingIds.length} staged</strong><button type="button" data-studio-action="reset-board" aria-label={`Clear ${label} inventory board`} onClick={onResetBoard} disabled={readOnly}>Clear board</button></div>
    </div>
    <div className="ab-studio-catalog-row">
      <label>Item catalog
        <select value={catalogId} onChange={event => { setCatalogId(event.target.value); setSelectedId(null); setRotationPreview(null); }} disabled={readOnly || definitions.length === 0} aria-label={`${label} item catalog`}>
          {definitions.map(definition => <option key={definition.id} value={definition.id}>{definition.name}</option>)}
        </select>
      </label>
      <label>Tier
        <select value={catalogTier} onChange={event => setCatalogTier(Number(event.target.value))} disabled={readOnly} aria-label="Catalog item tier">
          {Array.from({ length: content.inventoryRules.maxTier }, (_, index) => index + 1).map(tier => <option key={tier} value={tier}>{['I', 'II', 'III', 'IV', 'V'][tier - 1] ?? tier}</option>)}
        </select>
      </label>
      <button type="button" className={`ab-studio-catalog-add ${!selectedId ? 'is-active' : ''}`} data-studio-action="add-item" aria-label={`Add ${catalogDefinition?.name ?? 'catalog item'} to board`} onClick={startNewItem} disabled={readOnly || !catalogId}>Add item</button>
    </div>
    {catalogDefinition && <div className="ab-studio-catalog-preview" aria-label={`${catalogDefinition.name} item preview`}>
      <ItemIcon definition={catalogDefinition} compact />
      <FootprintGlyph definition={catalogDefinition} rotation={catalogRotation} />
      <span>{catalogDefinition.name}</span>
      <span>{catalogDefinition.footprint.length} cells · {catalogRotation * 90}°</span>
      <button type="button" onClick={() => setCatalogRotation(value => ((value + 1) % 4) as Rotation)} disabled={readOnly} aria-label="Rotate new catalog item">↻</button>
    </div>}
    <div className="ab-studio-inventory-toolbar" role="group" aria-label={`${label} inventory actions`}>
      <button type="button" data-studio-action="rotate" aria-label="Rotate selected item" onClick={prepareRotation} disabled={readOnly || !selectedId && !catalogId}>Rotate <kbd>R</kbd></button>
      {rotationPreview?.valid && rotationPreview.anchor && <button type="button" data-studio-action="apply-rotation" onClick={applyRotationPreview} disabled={readOnly}>Apply rotation</button>}
      <button type="button" data-studio-action="stage" aria-label="Move selected item to staging" onClick={stageSelected} disabled={readOnly || selectedLocation !== 'board'}>Stage</button>
      <button type="button" data-studio-action="remove" aria-label="Remove selected inventory item" onClick={removeSelected} disabled={readOnly || !selectedId}>Remove</button>
      <span className="ab-studio-toolbar-spacer" />
      <button type="button" data-studio-action="undo" onClick={undo} disabled={!canUndo} aria-label="Undo last inventory edit">Undo</button>
      <button type="button" data-studio-action="redo" onClick={redo} disabled={!canRedo} aria-label="Redo inventory edit">Redo</button>
    </div>
    <div className={`ab-studio-board-wrap ${readOnly ? 'is-read-only' : ''}`}>
      <div className="ab-studio-board-meta"><span>6 × 5 Polyomino Board</span><span>{boardView.unlockedCells.size}/30 open · R1A geometry</span></div>
      <div className="ab-studio-board" role="grid" aria-label={`${label} six by five inventory board`} aria-readonly={readOnly}>
        {cells.map(cell => {
          const key = cellKey(cell);
          const unlocked = boardView.unlockedCells.has(key);
          const itemId = occupiedByCell.get(key);
          const boardItem = itemId ? boardView.items.find(value => value.instance.instanceId === itemId) : undefined;
          const item = itemId ? instanceById.get(itemId) : undefined;
          const markerOwners = markerByCell.get(key) ?? [];
          const synergyMarker = markerStateByCell.get(key);
          const targetContact = Boolean(itemId && matchedCellsByItem.get(itemId)?.has(key));
          const r2bTargetMatches = itemId ? r2bSpatialPreviews.filter(preview => preview.kind === 'triggerTarget' && preview.matchIds.includes(itemId)) : [];
          const r2bSourceMatches = itemId ? r2bSpatialPreviews.filter(preview => preview.kind === 'conditionSource' && preview.matchIds.includes(itemId)) : [];
          const matchedItem = Boolean(itemId && (selectedMatchIds.has(itemId) || r2bTargetMatches.length > 0));
          const sourceItem = Boolean(itemId && (relatedSourceIds.has(itemId) || r2bSourceMatches.length > 0));
          const matchState = synergyMarker?.status ?? (targetContact ? 'matched' : undefined);
          const matchRuleId = synergyMarker?.ruleId ?? (targetContact && itemId
            ? relatedRules.find(rule => rule.matches.some(match => match.instanceId === itemId && match.cells.some(point => cellKey(point) === key)))?.ruleId
            : undefined);
          const matchAnnotation = matchState ? ` · synergy ${matchState}${matchRuleId ? ` (${matchRuleId})` : ''}` : '';
          const r2bAnnotation = [
            ...(r2bTargetMatches.length ? ['R2B triggerItem target'] : []),
            ...(r2bSourceMatches.length ? ['R2B sourceItem candidate'] : []),
          ].join(' · ');
          const isGhost = ghostCells.has(key);
          const ghostValid = drag?.valid ?? rotationPreview?.valid;
          const dropLabel = item ? `${boardItem?.definition.name ?? item.definitionId} item cell` : unlocked ? 'Open' : 'Sealed';
          const hideDragged = Boolean(drag && drag.instanceId === itemId && drag.moved);
          const selected = itemId === selectedId;
          const artwork = Boolean(itemId && artworkCellByItem.get(itemId) === key);
          return <button
            key={key}
            type="button"
            role="gridcell"
            className={`ab-studio-board-cell ${unlocked ? 'is-open' : 'is-locked'} ${selected ? 'is-selected' : ''} ${sourceItem ? 'is-synergy-source' : ''} ${matchedItem ? 'is-synergy-target' : ''} ${targetContact ? 'is-synergy-contact' : ''} ${matchState ? `match-${matchState}` : ''} ${isGhost ? 'is-ghost' : ''} ${isGhost ? ghostValid ? 'ghost-valid' : 'ghost-invalid' : ''} ${hideDragged ? 'is-drag-hidden' : ''}`}
            style={{ gridColumn: cell.x + 1, gridRow: cell.y + 1 }}
            aria-label={`Row ${cell.y + 1}, column ${cell.x + 1}: ${dropLabel}${markerOwners.length ? ', geometric marker' : ''}${matchAnnotation}${r2bAnnotation ? ` · ${r2bAnnotation}` : ''}`}
            aria-pressed={selected}
            data-studio-cell
            data-studio-action={selectedId || catalogId ? 'place-or-move' : 'select-cell'}
            data-cell-x={cell.x}
            data-cell-y={cell.y}
            data-item-id={itemId}
            data-match-state={matchState}
            data-synergy-rule-id={matchRuleId}
            data-r2b-selector-match={r2bTargetMatches.length ? r2bTargetMatches.map(preview => preview.key).join(' ') : undefined}
            data-r2b-condition-source-match={r2bSourceMatches.length ? r2bSourceMatches.map(preview => preview.key).join(' ') : undefined}
            tabIndex={focusedCell.x === cell.x && focusedCell.y === cell.y ? 0 : -1}
            onFocus={() => setFocusedCell(cell)}
            onClick={event => clickCell(event, cell)}
            onPointerDown={itemId && !readOnly ? event => pointerDown(event, itemId, 'board', cell) : undefined}
            onPointerMove={pointerMove}
            onPointerUp={pointerUp}
            onPointerCancel={pointerCancel}
            title={item ? `${boardItem?.definition.name ?? item.definitionId} · Tier ${item.tier}` : `Row ${cell.y + 1}, column ${cell.x + 1}`}
          >
            {unlocked && !itemId && !isGhost && <span className="ab-studio-cell-rune" aria-hidden="true">◇</span>}
            {!unlocked && <span className="ab-studio-cell-lock" aria-hidden="true">·</span>}
            {item && boardItem && !hideDragged && <BoardItemCell item={item} boardItem={boardItem} artwork={artwork} selected={selected} />}
            {(markerOwners.length > 0 || synergyMarker) && <span
              className={`ab-studio-marker ${synergyMarker ? `marker-${synergyMarker.status}` : ''}`}
              data-match-state={synergyMarker?.status}
              data-synergy-rule-id={synergyMarker?.ruleId}
              data-filter-reason={synergyMarker?.status === 'filtered' ? markerReason(synergyMarker.status) : undefined}
              title={synergyMarker ? `${synergyMarker.status} marker for ${synergyMarker.ruleId} · ${markerReason(synergyMarker.status)}` : `Geometric marker from ${markerOwners.join(', ')}`}
              aria-label={synergyMarker ? `${synergyMarker.status} synergy marker · ${markerReason(synergyMarker.status)}` : 'Geometric marker'}
            >{synergyMarker && <b aria-hidden="true">{synergyMarker.status === 'matched' ? '✓' : synergyMarker.status === 'filtered' ? '×' : synergyMarker.status === 'locked' ? '▧' : synergyMarker.status === 'outOfBounds' ? '↗' : '○'}</b>}</span>}
            {isGhost && <span className={`ab-studio-ghost ${ghostValid ? 'is-valid' : 'is-invalid'}`} aria-hidden="true" />}
          </button>;
        })}
      </div>
      <div className="ab-studio-board-legend"><span><i className="open" /> Open</span><span><i className="sealed" /> Sealed</span><span><i className="marker" /> Marker</span><span><i className="synergy-hit" /> Match</span><span><i className="synergy-filtered">×</i> Filtered</span>{r2bSpatialPreviews.some(preview => preview.kind === 'triggerTarget') && <span><i className="synergy-hit" /> R2B target</span>}{r2bSpatialPreviews.some(preview => preview.kind === 'conditionSource') && <span><i className="open" style={{ border: '2px solid #f3cf86', background: 'transparent' }} /> R2B source</span>}</div>
    </div>
    {selectedInstance && selectedDefinition && <div className="ab-studio-selection" aria-live="polite">
      <ItemIcon definition={selectedDefinition} compact />
      <FootprintGlyph definition={selectedDefinition} rotation={placementRotation} />
      <div><strong>{selectedDefinition.name}</strong><span>Tier {selectedInstance.tier} · {selectedDefinition.rarity} · {selectedLocation === 'staging' ? 'staged' : 'on board'}</span></div>
      {rotationPreview && <b className={rotationPreview.valid ? 'preview-good' : 'preview-bad'}>{rotationPreview.rotation * 90}° preview</b>}
    </div>}
    {selectedInstance && selectedDefinition && selectedTier && selectedTooltip && <section className="ab-studio-item-details" data-testid="ab-r2b-item-details" aria-label={`${selectedDefinition.name} resolved item details`} data-item-id={selectedInstance.instanceId}>
      <div className="ab-studio-item-details-head"><strong>Selected Item · Tier {selectedTooltip.tier}</strong><span>{selectedTooltip.affinities.join(' / ') || 'No affinity'}</span></div>
      {selectedDefinition.iconAssetId?.startsWith('r2b_') && <small className="ab-studio-art-note" data-art-source="preview-only">LOCAL TEST PREVIEW ART · NOT FINAL GAME ART</small>}
      {!((selectedDefinition.iconAssetId && FIXTURE_ITEM_ARTWORK[selectedDefinition.iconAssetId]) || itemArtworkPath(selectedDefinition.id)) && <small className="ab-studio-art-note" data-art-source="local-studio-placeholder">LOCAL STUDIO PREVIEW ART · placeholder glyph pending a dedicated illustration</small>}
      <div className="ab-studio-item-detail-values">
        {selectedTooltip.damage && <span>Damage <b>{selectedTooltip.damage} {selectedTooltip.damageType}</b></span>}
        {selectedTooltip.initialDelay && <span>First delay <b>{selectedTooltip.initialDelay}</b></span>}
        {selectedTooltip.staminaCost && <span>Stamina <b>{selectedTooltip.staminaCost}</b></span>}
        {selectedTooltip.armor && <span>Armor <b>{selectedTooltip.armor}</b></span>}
        {selectedTooltip.healing && <span>Healing <b>{selectedTooltip.healing}</b></span>}
        {selectedTooltip.activationRate && <span data-resolved-stat="activationRateBps" data-base-bps="0" data-bonus-bps={selectedSynergyItem?.bonuses.activationRateBps ?? 0} data-effective-bps={selectedSynergyItem?.bonuses.activationRateBps ?? 0}>Rate <b>{selectedTooltip.activationRate}</b></span>}
        {selectedTooltip.effectiveCooldown && <span data-resolved-stat="cooldownMs" data-base-ms={selectedTier.cooldownMs} data-effective-ms={effectiveCooldownMs}>Cooldown <b>{selectedTooltip.effectiveCooldown}</b></span>}
      </div>
      {selectedResolvedItem && <div className="ab-studio-item-resolved-stats" aria-label="Resolved item modifiers">
        {(['activationRateBps', 'damageBonusBps', 'armorBonusBps', 'healingBonusBps'] as const).map(stat => {
          const bonus = selectedResolvedItem.synergyBonuses?.[stat] ?? 0;
          const notApplicable = bonus > 0 ? actionApplicability(selectedInstance.instanceId, stat) : undefined;
          const effectiveBonus = notApplicable ? 0 : bonus;
          const label = stat === 'activationRateBps' ? 'Item-local rate' : stat === 'damageBonusBps' ? 'Direct damage' : stat === 'armorBonusBps' ? 'Armor actions' : 'Healing actions';
          return <span key={stat} data-resolved-stat={stat} data-item-id={selectedInstance.instanceId} data-base-bps="0" data-bonus-bps={bonus} data-effective-bps={effectiveBonus} aria-label={`${label}: base 0%, bonus ${formatBasisPoints(bonus)}, effective ${formatBasisPoints(effectiveBonus)}${notApplicable ? `, ${notApplicable}` : ''}`}>
            {label} <b>0% → {formatBasisPoints(bonus)}</b>{notApplicable && <em>{notApplicable}</em>}
          </span>;
        })}
      </div>}
      {selectedTooltip.effectiveCooldown && <p className="ab-studio-effective-cooldown" data-resolved-stat="cooldownMs" data-item-id={selectedInstance.instanceId} data-base-ms={selectedTier.cooldownMs} data-effective-ms={effectiveCooldownMs}>
        Timer preview uses the simulator formula and the global rate plus this item’s local rate: {selectedTooltip.effectiveCooldown}.
      </p>}
      {selectedTooltip.actionValues.length > 0 && <div className="ab-studio-action-values"><strong>Base → effective actions</strong>{selectedTooltip.actionValues.map(value => <span key={value}>{value}</span>)}</div>}
      <R2BSpatialSelectorPanel previews={r2bSpatialPreviews} state={state} content={content} />
      <div className="ab-studio-synergy-details" aria-label="Spatial synergy resolution">
        <strong>Spatial Rules</strong>
        {selectedLocation === 'staging' ? <p>Staged items cannot source or receive synergy bonuses.</p> : selectedSourceRules.length ? selectedSourceRules.map(rule => {
          const definitionRule = selectedTier.synergies?.find(value => value.id === rule.ruleId);
          const contributions = (resolvedSynergies?.contributions ?? []).filter(entry => entry.sourceInstanceId === rule.sourceInstanceId && entry.ruleId === rule.ruleId);
          const appliedTotal = contributions.reduce((sum, entry) => sum + BigInt(entry.amountBps), 0n);
          const sourceNotApplicable = definitionRule ? actionApplicability(rule.sourceInstanceId, definitionRule.modifier.stat) : undefined;
          const recipientText = definitionRule?.recipient === 'source'
            ? `${formatBasisPoints(appliedTotal)} configured for source${sourceNotApplicable ? ` · ${sourceNotApplicable}` : ''}`
            : contributions.length
              ? contributions.map(entry => {
                const notApplicable = actionApplicability(entry.recipientInstanceId, entry.stat);
                return `${entry.recipientInstanceId} ${formatBasisPoints(entry.amountBps)}${notApplicable ? ` · ${notApplicable}` : ''}`;
              }).join(' · ')
              : `+${formatBasisPoints(definitionRule?.modifier.amountBps ?? 0)} per matching item`;
          return <article key={`${rule.sourceInstanceId}:${rule.ruleId}`} data-synergy-rule-id={rule.ruleId} data-match-count={rule.matches.length} data-status={rule.status} aria-label={`${rule.ruleId}: ${rule.status}, ${rule.matches.length} matches${rule.reason ? `, ${rule.reason}` : ''}`}>
            <div><b>{rule.ruleId}</b><span>{rule.status === 'active' ? `${rule.matches.length} match${rule.matches.length === 1 ? '' : 'es'} · ${recipientText}` : `Inactive · ${rule.reason ?? 'No matching placed item.'}`}</span></div>
            {rule.markerCells.length > 0 && <small>Markers: {rule.markerCells.map(marker => marker.status).join(' · ')}</small>}
          </article>;
        }) : <p>{selectedLocation === 'board' ? 'No active rules on this item. Check recipient contributions below.' : 'No active spatial rules.'}</p>}
        {selectedContributions.length > 0 && <div className="ab-studio-received-synergies"><b>Received from</b>{selectedContributions.map((entry, index) => <span key={`${entry.sourceInstanceId}:${entry.ruleId}:${entry.matchedInstanceId}:${index}`}>
          {entry.sourceInstanceId} · {entry.ruleId} · match {entry.matchedInstanceId} · {formatBasisPoints(entry.amountBps)} {entry.stat}
        </span>)}</div>}
      </div>
    </section>}
    <section className="ab-studio-staging" aria-label={`${label} staging area`} data-studio-stage-drop>
      <div className="ab-studio-staging-head"><h3>Staging Area</h3><span>{boardView.stagedItems.length}/{stagingCapacity} · dormant in battle</span></div>
      <div className="ab-studio-stage-slots">
        {stageSlots.map((staged, index) => {
          if (!staged) return <button key={`empty-${index}`} type="button" className="ab-studio-stage-slot is-empty" aria-label={`Empty staging slot ${index + 1}`} onClick={() => { if (!readOnly && selectedId && selectedLocation === 'board') stageSelected(); }} data-studio-stage-slot={index}><span>◇</span><small>Empty</small></button>;
          const definition = content.getInventoryDefinition(staged.definitionId);
          if (!definition) return null;
          return <button
            key={staged.instanceId}
            type="button"
            className={`ab-studio-stage-slot rarity-${definition.rarity} ${selectedId === staged.instanceId ? 'is-selected' : ''}`}
            aria-label={`${definition.name}, tier ${staged.tier}, staged`}
            aria-pressed={selectedId === staged.instanceId}
            data-studio-stage-slot={index}
            data-item-id={staged.instanceId}
            onClick={() => chooseInstance(staged.instanceId)}
            onPointerDown={!readOnly ? event => pointerDown(event, staged.instanceId, 'staging') : undefined}
            onPointerMove={pointerMove}
            onPointerUp={pointerUp}
            onPointerCancel={pointerCancel}
          >
            <ItemIcon definition={definition} compact />
            <span className="ab-studio-stage-name">{definition.name}</span>
            <small>Tier {staged.tier}</small>
          </button>;
        })}
      </div>
      <p>Items in staging are saved with the build and excluded from combat snapshots.</p>
    </section>
    <div className={`ab-studio-inventory-status ${diagnostic ? 'has-diagnostic' : ''}`} data-studio-inventory-status role="status" aria-live="polite">
      {drag?.diagnostic ?? drag?.synergyDelta ?? rotationPreview?.diagnostic ?? rotationPreview?.synergyDelta ?? diagnostic ?? (readOnly ? 'Boards are locked while this replay is active.' : 'Select an item, then choose a board cell. Drag to move; press R to preview rotation.')}
    </div>
  </section>;
}

export default InventoryEditor;
