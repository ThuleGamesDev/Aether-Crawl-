import React, { useRef } from 'react';
import { content } from '../../../autobattler/run/play01';
import { occupiedCells, type Cell, type InventoryItemDefinition, type InventoryState, type ItemInstance, type Rotation } from '../../../autobattler/inventory';
import { ItemArtworkLayer, type BoardArtworkItem } from '../ItemArtworkLayer';
import { makeInventoryBoardView, type BoardItemView } from '../inventoryPresentation';
import { itemBoardArtworkPath } from '../itemArtwork';

const rarityTone: Record<string, string> = {
  common: '#b28a5d', uncommon: '#69aaa8', rare: '#aa83df', epic: '#df9550', mythic: '#e5c46e',
};

function effectSummary(definitionId: string, itemTier: number): string {
  const tier = content.getBattleItem(definitionId)?.tiers.find(entry => entry.tier === itemTier);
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

export function inventoryItemTooltip(definition: InventoryItemDefinition, instance: ItemInstance, cells = definition.footprint): string {
  const width = Math.max(...cells.map(cell => cell.x)) - Math.min(...cells.map(cell => cell.x)) + 1;
  const height = Math.max(...cells.map(cell => cell.y)) - Math.min(...cells.map(cell => cell.y)) + 1;
  return `${definition.name} · ${definition.rarity} ${definition.kind} · ${width}×${height} · Tier ${instance.tier}: ${effectSummary(definition.id,instance.tier)}`;
}

export function boardItemTooltip(item: BoardItemView): string {
  return inventoryItemTooltip(item.definition,item.instance,item.occupiedCells);
}

export function Board({state, selected, lootableInstanceIds, preview, onCell, onDragItem, onDropLoot, onRotate, onRotatePreview, onItemHover, onCellHover}: {
  state: InventoryState;
  selected?: string;
  lootableInstanceIds?: readonly string[];
  preview?: {instance: ItemInstance; definition: InventoryItemDefinition; anchor: Cell; rotation: Rotation; valid: boolean};
  onCell?: (cell: Cell, id?: string) => void;
  onDragItem?: (instanceId: string) => void;
  onDropLoot?: (sourceInstanceId: string, cell: Cell) => void;
  onRotate?: (id: string) => void;
  onRotatePreview?: () => void;
  onItemHover?: (id: string | undefined) => void;
  onCellHover?: (cell: Cell | undefined) => void;
}) {
  const view = makeInventoryBoardView(state, content.inventoryRegistry);
  const artworkItems: BoardArtworkItem[] = view.items.map(item => ({
    instanceId: item.instance.instanceId,
    assetId: item.definition.iconAssetId ?? item.definition.id,
    footprint: item.definition.footprint,
    occupiedCells: item.occupiedCells,
    rotation: item.placement.rotation,
  }));
  const previewOccupied = preview ? occupiedCells(preview.definition.footprint,preview.anchor,preview.rotation) : undefined;
  const previewCells = new Set(previewOccupied?.ok ? previewOccupied.value.map(cell => `${cell.x},${cell.y}`) : []);
  const renderedArtwork: readonly BoardArtworkItem[] = preview && previewOccupied?.ok ? [...artworkItems,{
    instanceId:`${preview.instance.instanceId}-preview`,
    assetId:preview.definition.iconAssetId ?? preview.definition.id,
    footprint:preview.definition.footprint,
    occupiedCells:previewOccupied.value,
    rotation:preview.rotation,
    className:`loot-preview-art ${preview.valid?'valid':'invalid'}`,
  }] : artworkItems;
  const itemById = new Map(view.items.map(item => [item.instance.instanceId, item]));
  const suppressClick = useRef(false);
  return <div className="play-board-wrap">
    <div className="play-board" style={{
      gridTemplateColumns:'repeat('+view.width+',minmax(0,1fr))',
      gridTemplateRows:'repeat('+view.height+',minmax(0,1fr))',
      aspectRatio:`${view.width} / ${view.height}`,
    }}>
      <ItemArtworkLayer
        className="play-item-art-layer"
        items={renderedArtwork}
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
        const lootable = Boolean(id && lootableInstanceIds?.includes(id));
        const art = item && itemBoardArtworkPath(item.definition.iconAssetId ?? item.definition.id);
        const hasMarker = view.markerOwners.has(key);
        const tone = item ? rarityTone[item.definition.rarity] ?? rarityTone.common : undefined;
        const previewed = previewCells.has(key);
        return <button key={i} draggable={Boolean(item && onCell)} data-cell={key} data-item-id={id} data-lootable={lootable ? 'true' : undefined}
          data-loot-preview={previewed ? preview?.valid ? 'valid' : 'invalid' : undefined}
          disabled={!onCell && !item}
          aria-disabled={!onCell || undefined}
          tabIndex={item ? 0 : undefined}
          className={`${item ? (selected===id?'selected':'filled') : ''}${item && art?' has-item-art':''}${lootable?' lootable-source':''}${previewed?` play-loot-preview-cell ${preview?.valid?'valid':'invalid'}`:''}`}
          style={tone ? {'--item-rarity':tone} as React.CSSProperties : undefined}
          aria-label={item ? `${item.definition.name}. ${tooltip}${lootable ? ' Lootable from this enemy.' : ''}` : `Cell ${x+1},${y+1} empty`}
          title={tooltip}
          data-tooltip={tooltip}
          data-tooltip-align={x >= Math.ceil(view.width/2) ? 'right' : 'left'}
          onClick={() => {if(suppressClick.current){suppressClick.current=false;return;}onCell?.({x,y},id);}}
          onDragStart={event=>{if(!id||!item||!onCell){event.preventDefault();return;}event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('application/x-motm-pack-item',id);onDragItem?.(id);event.currentTarget.classList.add('drag-source');}}
          onDragEnd={event=>event.currentTarget.classList.remove('drag-source')}
          onDragOver={event=>{if(event.dataTransfer.types.includes('application/x-motm-pack-item')||event.dataTransfer.types.includes('application/x-motm-loot-item')){event.preventDefault();event.dataTransfer.dropEffect='move';event.currentTarget.classList.add('drag-over');onCellHover?.({x,y});}}}
          onDragLeave={event=>event.currentTarget.classList.remove('drag-over')}
          onDrop={event=>{const packItem=event.dataTransfer.getData('application/x-motm-pack-item');const lootItem=event.dataTransfer.getData('application/x-motm-loot-item');if(!packItem&&!lootItem)return;event.preventDefault();event.currentTarget.classList.remove('drag-over');suppressClick.current=true;if(lootItem)onDropLoot?.(lootItem,{x,y});else onCell?.({x,y},undefined);}}
          onPointerEnter={() => {onItemHover?.(id);onCellHover?.({x,y});}}
          onPointerLeave={() => {onItemHover?.(undefined);onCellHover?.(undefined);}}
          onFocus={() => onCellHover?.({x,y})}
          onBlur={() => onCellHover?.(undefined)}
          onContextMenu={event => {
            if (onRotatePreview) {
              event.preventDefault();
              onCellHover?.({x,y});
              onRotatePreview();
              return;
            }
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
