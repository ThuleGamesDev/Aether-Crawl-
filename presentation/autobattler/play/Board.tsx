import React from 'react';
import { content } from '../../../autobattler/run/play01';
import type { Cell, InventoryState } from '../../../autobattler/inventory';
import { ItemArtworkLayer, type BoardArtworkItem } from '../ItemArtworkLayer';
import { makeInventoryBoardView } from '../inventoryPresentation';
import { itemBoardArtworkPath } from '../itemArtwork';

const rarityTone: Record<string, string> = {
  common: '#b28a5d', uncommon: '#69aaa8', rare: '#aa83df', epic: '#df9550', mythic: '#e5c46e',
};

export function Board({state, selected, onCell}: {state: InventoryState; selected?: string; onCell?: (cell: Cell, id?: string) => void}) {
  const view = makeInventoryBoardView(state, content.inventoryRegistry);
  const artworkItems: readonly BoardArtworkItem[] = view.items.map(item => ({
    instanceId: item.instance.instanceId,
    assetId: item.definition.iconAssetId ?? item.definition.id,
    footprint: item.definition.footprint,
    occupiedCells: item.occupiedCells,
    rotation: item.placement.rotation,
  }));
  const itemById = new Map(view.items.map(item => [item.instance.instanceId, item]));
  return <><div className="play-board" style={{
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
      const art = item && itemBoardArtworkPath(item.definition.iconAssetId ?? item.definition.id);
      const hasMarker = view.markerOwners.has(key);
      const tone = item ? rarityTone[item.definition.rarity] ?? rarityTone.common : undefined;
      return <button key={i} data-cell={key} data-item-id={id}
        disabled={!onCell}
        className={`${item ? (selected===id?'selected':'filled') : ''}${item && art?' has-item-art':''}`}
        style={tone ? {'--item-rarity':tone} as React.CSSProperties : undefined}
        aria-label={`Cell ${x+1},${y+1} ${item?.definition.name ?? 'empty'}`} onClick={() => onCell?.({x,y},id)}>
        {hasMarker && <span className="play-board-marker" aria-hidden="true"/>}
      </button>;
    })}
  </div><p>{view.items.map(item => item.definition.name).join(' · ')}</p></>;
}
