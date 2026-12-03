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
import { makeFootprintPreview, makeInventoryBoardView, type BoardItemView } from '../../inventoryPresentation';
import { FIXTURE_ITEM_ARTWORK, itemArtworkPath } from '../../itemArtwork';
import { resolveAssetUrl } from '../../../../services/assetUrl';
import type { InventoryEditorProps } from '../contracts';
import './inventoryEditor.css';

const BOARD_WIDTH = 6;
const BOARD_HEIGHT = 5;
const HISTORY_LIMIT = 30;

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
}

const cellKey = ({ x, y }: Cell) => `${x},${y}`;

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
    : <span className="ab-studio-item-fallback" aria-hidden="true">{definition.name.slice(0, 1)}</span>;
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
  const selectedLocation = selectedId ? mapLocation(state, selectedId) : undefined;
  const selectedPlacement = selectedId ? placements.get(selectedId) : undefined;
  const placementRotation = selectedId ? (rotationPreview?.instanceId === selectedId ? rotationPreview.rotation : selectedPlacement?.rotation ?? 0) : 0;
  const occupiedByCell = boardView.itemCells;
  const artworkCellByItem = useMemo(() => new Map(boardView.items.map(item => {
    const cell = item.occupiedCells[Math.floor((item.occupiedCells.length - 1) / 2)];
    return cell ? [item.instance.instanceId, cellKey(cell)] as const : [item.instance.instanceId, ''] as const;
  })), [boardView.items]);
  const markerByCell = boardView.markerOwners;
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
    const result = applyRelocation(state, id, anchor, rotation, content.inventoryRegistry, content.inventoryRules, false);
    if (!result.ok) {
      setDiagnostic(`${result.code}: ${result.diagnostic}`);
      return false;
    }
    pushState(result.state, historyLabel);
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
      setRotationPreview({ instanceId: selectedId, rotation: nextRotation, valid: true });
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
    setRotationPreview({ instanceId: selectedId, rotation: nextRotation, anchor, valid: true });
    setDiagnostic(`Rotation preview · ${nextRotation * 90}°. Apply to keep the grabbed cell anchored.`);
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
        };
      }
    } else if (target?.type === 'staging') {
      const result = current.source === 'board'
        ? previewCommand(state, { type: 'Board-to-Staging', instanceId: current.instanceId }, content.inventoryRegistry, content.inventoryRules)
        : { ok: true as const, state };
      updated = { ...updated, valid: result.ok, diagnostic: result.ok ? undefined : `${result.code}: ${result.diagnostic}` };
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
          if (commitCommand({ type: 'Swap', firstId: selectedId, secondId }, 'Swap inventory items')) {
            setSelectedId(selectedId);
            setSelectedAnchor({ localCell: grab, boardCell: cell });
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
      if (commitCommand({ type: 'Place', instance, anchor: cell, rotation: catalogRotation }, `Place ${definition.name}`)) {
        setSelectedId(instance.instanceId);
        const localCell = definition.footprint[0] ?? { x: 0, y: 0 };
        const transformed = rotatedGrabCell(definition, localCell, catalogRotation);
        setSelectedAnchor({ localCell, boardCell: { x: cell.x + transformed.x, y: cell.y + transformed.y } });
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
    commitCommand({ type: 'Board-to-Staging', instanceId: selectedId }, 'Move item to staging');
  };

  const removeSelected = () => {
    if (!selectedId) return;
    if (commitCommand({ type: 'Remove', instanceId: selectedId }, 'Remove inventory item')) {
      setSelectedId(null);
      setSelectedAnchor(null);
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
            className={`ab-studio-board-cell ${unlocked ? 'is-open' : 'is-locked'} ${selected ? 'is-selected' : ''} ${isGhost ? 'is-ghost' : ''} ${isGhost ? ghostValid ? 'ghost-valid' : 'ghost-invalid' : ''} ${hideDragged ? 'is-drag-hidden' : ''}`}
            style={{ gridColumn: cell.x + 1, gridRow: cell.y + 1 }}
            aria-label={`Row ${cell.y + 1}, column ${cell.x + 1}: ${dropLabel}${markerOwners.length ? ', geometric marker' : ''}`}
            aria-pressed={selected}
            data-studio-cell
            data-studio-action={selectedId || catalogId ? 'place-or-move' : 'select-cell'}
            data-cell-x={cell.x}
            data-cell-y={cell.y}
            data-item-id={itemId}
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
            {markerOwners.length > 0 && <span className="ab-studio-marker" title={`Geometric marker from ${markerOwners.join(', ')}`} aria-label="Geometric marker" />}
            {isGhost && <span className={`ab-studio-ghost ${ghostValid ? 'is-valid' : 'is-invalid'}`} aria-hidden="true" />}
          </button>;
        })}
      </div>
      <div className="ab-studio-board-legend"><span><i className="open" /> Open</span><span><i className="sealed" /> Sealed</span><span><i className="marker" /> Geometric target only</span></div>
    </div>
    {selectedInstance && selectedDefinition && <div className="ab-studio-selection" aria-live="polite">
      <ItemIcon definition={selectedDefinition} compact />
      <FootprintGlyph definition={selectedDefinition} rotation={placementRotation} />
      <div><strong>{selectedDefinition.name}</strong><span>Tier {selectedInstance.tier} · {selectedDefinition.rarity} · {selectedLocation === 'staging' ? 'staged' : 'on board'}</span></div>
      {rotationPreview && <b className={rotationPreview.valid ? 'preview-good' : 'preview-bad'}>{rotationPreview.rotation * 90}° preview</b>}
    </div>}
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
      {drag?.diagnostic ?? rotationPreview?.diagnostic ?? diagnostic ?? (readOnly ? 'Boards are locked while this replay is active.' : 'Select an item, then choose a board cell. Drag to move; press R to preview rotation.')}
    </div>
  </section>;
}

export default InventoryEditor;
