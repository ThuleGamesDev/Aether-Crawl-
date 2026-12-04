import React, { useState } from 'react';
import { normalizeFootprint, type Cell, type Rotation } from '../../autobattler/inventory';
import { resolveAssetUrl } from '../../services/assetUrl';
import type { ItemCombatCue } from './play/itemCombatCues';

export interface BoardArtworkItem {
  readonly instanceId: string;
  readonly assetId: string;
  readonly footprint: readonly Cell[];
  readonly occupiedCells: readonly Cell[];
  readonly rotation: Rotation;
  readonly className?: string;
  readonly combatCue?: ItemCombatCue;
}

export interface ArtworkBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly width: number;
  readonly height: number;
}

export function artworkBounds(cells: readonly Cell[]): ArtworkBounds | undefined {
  if (!cells.length) return undefined;
  const minX = Math.min(...cells.map(cell => cell.x));
  const minY = Math.min(...cells.map(cell => cell.y));
  const maxX = Math.max(...cells.map(cell => cell.x));
  const maxY = Math.max(...cells.map(cell => cell.y));
  return { minX, minY, maxX, maxY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/** Pick an occupied cell, never an empty concavity in an item's bounding box. */
export function combatCueAnchorCell(occupiedCells: readonly Cell[]): Cell | undefined {
  return [...occupiedCells].sort((left,right) => right.y - left.y || right.x - left.x)[0];
}

/** Alpha mask for exactly the canonical R1A cells; unoccupied concavities stay clear. */
export function footprintMaskSvg(footprint: readonly Cell[]): string | undefined {
  const normalized = normalizeFootprint(footprint);
  if (!normalized.ok) return undefined;
  const bounds = artworkBounds(normalized.value);
  if (!bounds) return undefined;
  const cells = normalized.value.map(({ x, y }) => {
    const left = x - bounds.minX;
    const top = y - bounds.minY;
    return `<rect x="${left}" y="${top}" width="1" height="1"/>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${bounds.width} ${bounds.height}" preserveAspectRatio="none" shape-rendering="crispEdges"><g fill="#fff">${cells}</g></svg>`;
}

export function footprintMaskDataUrl(footprint: readonly Cell[]): string | undefined {
  const svg = footprintMaskSvg(footprint);
  if (!svg) return undefined;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

function ArtworkImage({ item, path, mask, position }: {
  item: BoardArtworkItem;
  path?: string;
  mask?: string;
  position: React.CSSProperties;
}) {
  const [failed, setFailed] = useState(false);
  const bounds = artworkBounds(item.occupiedCells);
  if (!bounds) return null;
  const showArtwork = Boolean(path && mask && !failed);
  const normalized = normalizeFootprint(item.footprint);
  const oddTurn = item.rotation % 2 === 1;
  const imageStyle: React.CSSProperties = {
    left: '50%',
    top: '50%',
    width: oddTurn ? `${bounds.height / bounds.width * 100}%` : '100%',
    height: oddTurn ? `${bounds.width / bounds.height * 100}%` : '100%',
    transform: `translate(-50%, -50%) rotate(${item.rotation * 90}deg)`,
    maskImage: mask,
    WebkitMaskImage: mask,
  };
  const cueCell = item.combatCue ? combatCueAnchorCell(item.occupiedCells) : undefined;
  const cueStyle: React.CSSProperties | undefined = cueCell ? {
    left: `${(cueCell.x - bounds.minX) / bounds.width * 100}%`,
    top: `${(cueCell.y - bounds.minY + 1) / bounds.height * 100}%`,
    width: `${100 / bounds.width}%`,
    height: 'auto',
    right: 'auto',
    bottom: 'auto',
    transform: 'translateY(-100%)',
  } : undefined;
  const artworkClassName = ['ab-item-board-art',item.className,!showArtwork ? 'cue-only' : '',item.combatCue?.pulse ? 'activation-pulse' : '']
    .filter(Boolean).join(' ');
  return <div
    className={artworkClassName}
    aria-hidden="true"
    data-item-id={item.instanceId}
    data-rotation={item.rotation}
    data-occupied-cells={JSON.stringify(item.occupiedCells)}
    data-mask-cells={JSON.stringify(normalized.ok ? normalized.value : [])}
    data-cooldown-state={item.combatCue?.state === 'activation' ? undefined : item.combatCue?.state}
    data-cooldown-progress={item.combatCue?.progress}
    data-cooldown-remaining-ms={item.combatCue?.remainingMs}
    data-activation-count={item.combatCue?.activationCount}
    style={position}
  >
    {showArtwork && <img
      src={resolveAssetUrl(path!)}
      alt=""
      draggable={false}
      onError={() => setFailed(true)}
      style={imageStyle}
    />}
    {item.combatCue && cueStyle && <div className={`ab-item-cooldown ${item.combatCue.state}`} style={cueStyle}>
      <span className="ab-item-cooldown-label">{item.combatCue.state === 'resource-wait' ? `${item.combatCue.waitingFor === 'mana' ? 'MANA' : 'STA'} WAIT` : item.combatCue.state === 'activation' ? 'ACTIVATED' : `${(item.combatCue.remainingMs / 1000).toFixed(1)}s`}</span>
      {item.combatCue.state !== 'activation' && <span className="ab-item-cooldown-track" aria-hidden="true"><span style={{ width: `${item.combatCue.progress * 100}%` }}/></span>}
    </div>}
  </div>;
}

export function ItemArtworkLayer({
  items,
  boardWidth,
  boardHeight,
  artworkPath,
  className = '',
}: {
  items: readonly BoardArtworkItem[];
  boardWidth: number;
  boardHeight: number;
  artworkPath: (assetId: string) => string | undefined;
  className?: string;
}) {
  return <div className={`ab-item-board-art-layer ${className}`} aria-hidden="true">
    {items.map(item => {
      const path = artworkPath(item.assetId);
      const mask = footprintMaskDataUrl(item.footprint);
      const bounds = artworkBounds(item.occupiedCells);
      if ((!path || !mask) && !item.combatCue || !bounds || boardWidth < 1 || boardHeight < 1) return null;
      return <ArtworkImage
        key={item.instanceId}
        item={item}
        path={path}
        mask={mask}
        position={{
          left: `${bounds.minX / boardWidth * 100}%`,
          top: `${bounds.minY / boardHeight * 100}%`,
          width: `${bounds.width / boardWidth * 100}%`,
          height: `${bounds.height / boardHeight * 100}%`,
        }}
      />;
    })}
  </div>;
}
