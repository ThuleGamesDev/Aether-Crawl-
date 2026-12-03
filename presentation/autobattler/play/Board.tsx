import React from 'react';
import { content } from '../../../autobattler/run/play01';
import type { Cell, InventoryState } from '../../../autobattler/inventory';
import { ItemArtworkLayer, type BoardArtworkItem } from '../ItemArtworkLayer';
import { makeInventoryBoardView, type BoardItemView } from '../inventoryPresentation';
import { itemBoardArtworkPath } from '../itemArtwork';

const rarityTone: Record<string, string> = {
  common: '#b28a5d', uncommon: '#69aaa8', rare: '#aa83df', epic: '#df9550', mythic: '#e5c46e',
};

function effectSummary(item: BoardItemView): string {
  const tier = content.getBattleItem(item.instance.definitionId)?.tiers.find(entry => entry.tier === item.instance.tier);
  if (!tier) return 'No battle effect data';
  const effects = tier.effects.flatMap(effect => {
    const action = effect.action;
    if (action.type === 'damage') {
      const min = 'amountMilli' in action ? action.amountMilli : action.minAmountMilli;
      const max = 'amountMilli' in action ? action.amountMilli : action.maxAmountMilli;
      const amount = min === max ? (min / 1000).toFixed(1) : `${(min / 1000).toFixed(1)}–${(max / 1000).toFixed(1)}`;
      return [`${amount} ${action.damageType} damage`];
    }
    if (action.type === 'applyStatus') return [`${action.status} ×${action.stacks}`];
    if (action.type === 'grantArmor') return [`+${(action.amountMilli / 1000).toFixed(1)} armor`];
    if (action.type === 'heal') return [`heals ${(action.amountMilli / 1000).toFixed(1)}`];
    if (action.type === 'convertStat') return [`${action.output.type} conversion`];
    if (action.type === 'triggerItem') return ['triggers a linked item'];
    if (action.type === 'removeStatus') return [`removes ${action.status}`];
    if (action.type === 'modifyStat') return ['boosts attack speed'];
    if (action.type === 'gainResource') return ['restores stamina'];
    return [];
  });
  return effects.join('; ') || 'Passive item';
}

export function boardItemTooltip(item: BoardItemView): string {
  const cells = item.occupiedCells;
  const width = Math.max(...cells.map(cell => cell.x)) - Math.min(...cells.map(cell => cell.x)) + 1;
  const height = Math.max(...cells.map(cell => cell.y)) - Math.min(...cells.map(cell => cell.y)) + 1;
  return `${item.definition.name} · ${item.definition.rarity} ${item.definition.kind} · ${width}×${height} · Tier ${item.instance.tier}: ${effectSummary(item)}`;
}

export function Board({state, selected, onCell, onRotate, onItemHover}: {
  state: InventoryState;
  selected?: string;
  onCell?: (cell: Cell, id?: string) => void;
  onRotate?: (id: string) => void;
  onItemHover?: (id: string | undefined) => void;
}) {
  const view = makeInventoryBoardView(state, content.inventoryRegistry);
  const artworkItems: readonly BoardArtworkItem[] = view.items.map(item => ({
    instanceId: item.instance.instanceId,
    assetId: item.definition.iconAssetId ?? item.definition.id,
    footprint: item.definition.footprint,
    occupiedCells: item.occupiedCells,
    rotation: item.placement.rotation,
  }));
  const itemById = new Map(view.items.map(item => [item.instance.instanceId, item]));
  return <div className="play-board-wrap">
    <div className="play-board" style={{
      gridTemplateColumns:'repeat('+view.width+',minmax(0,1fr))',
      gridTemplateRows:'repeat('+view.height+',minmax(0,1fr))',
      aspectRatio:`${view.width} / ${view.height}`,
    }}>
      <ItemArtworkLayer
        className="play-item-art-layer"
        items={artworkItems}
        boardWidth={view.width}
        boardHeight={view.height}
        artworkPath={itemBoardArtworkPath}
      />
      {Array.from({length:view.width*view.height}, (_,i) => {
        const x = i%view.width, y = Math.floor(i/view.width);
        const key = x+','+y;
        const id = view.itemCells.get(key);
        const item = id ? itemById.get(id) : undefined;
        const tooltip = item ? boardItemTooltip(item) : undefined;
        const art = item && itemBoardArtworkPath(item.definition.iconAssetId ?? item.definition.id);
        const hasMarker = view.markerOwners.has(key);
        const tone = item ? rarityTone[item.definition.rarity] ?? rarityTone.common : undefined;
        return <button key={i} data-cell={key} data-item-id={id}
          disabled={!onCell && !item}
          aria-disabled={!onCell || undefined}
          tabIndex={item ? 0 : undefined}
          className={`${item ? (selected===id?'selected':'filled') : ''}${item && art?' has-item-art':''}`}
          style={tone ? {'--item-rarity':tone} as React.CSSProperties : undefined}
          aria-label={item ? `${item.definition.name}. ${tooltip}` : `Cell ${x+1},${y+1} empty`}
          title={tooltip}
          data-tooltip={tooltip}
          data-tooltip-align={x >= Math.ceil(view.width/2) ? 'right' : 'left'}
          onClick={() => onCell?.({x,y},id)}
          onPointerEnter={() => onItemHover?.(id)}
          onPointerLeave={() => onItemHover?.(undefined)}
          onContextMenu={event => {
            if (!id || !onRotate) return;
            event.preventDefault();
            onRotate(id);
          }}>
          {hasMarker && <span className="play-board-marker" aria-hidden="true"/>}
        </button>;
      })}
    </div>
  </div>;
}
