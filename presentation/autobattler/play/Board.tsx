import React from 'react';
import { content } from '../../../autobattler/run/play01';
import type { Cell, InventoryState } from '../../../autobattler/inventory';
import { makeInventoryBoardView } from '../inventoryPresentation';
import { itemArtworkPath } from '../itemArtwork';
import { asset } from './World';

export function Board({state, selected, onCell}: {state: InventoryState; selected?: string; onCell?: (cell: Cell, id?: string) => void}) {
  const view = makeInventoryBoardView(state, content.inventoryRegistry);
  return <><div className="play-board" style={{gridTemplateColumns:'repeat('+view.width+',1fr)'}}>
    {Array.from({length:view.width*view.height}, (_,i) => {
      const x = i%view.width, y = Math.floor(i/view.width);
      const id = view.itemCells.get(x+','+y);
      const item = view.items.find(a => a.instance.instanceId === id);
      const art = item && itemArtworkPath(item.definition.iconAssetId ?? item.definition.id);
      const first = item?.occupiedCells[0];
      return <button key={i} disabled={!onCell} className={item ? (selected===id?'selected':'filled') : ''}
        aria-label={`Cell ${x+1},${y+1} ${item?.definition.name ?? 'empty'}`} onClick={() => onCell?.({x,y},id)}>
        {art && first?.x===x && first.y===y && <img src={asset(art)} alt=""/>}</button>;
    })}
  </div><p>{view.items.map(item => item.definition.name).join(' · ')}</p></>;
}
