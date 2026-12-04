import React from 'react';
import { artworkBounds, ItemArtworkLayer, type BoardArtworkItem } from '../ItemArtworkLayer';
import { normalizeFootprint } from '../../../autobattler/inventory';
import { charonOffers, floorContent, tierLabel } from '../../../autobattler/run/play04';
import { itemBoardArtworkPath } from '../itemArtwork';
import { ItemInfoPeek } from './ItemInfo';
import { asset } from './World';
import './charon-inventory.css';

export function CharonInventory({balance,purchases,getDamageBonus,onPurchase,onLeave}: {
  balance:number;
  purchases:readonly string[];
  getDamageBonus:(definitionId:string,tier:number)=>number;
  onPurchase:(offerId:string)=>void;
  onLeave:()=>void;
}) {
  const entries=charonOffers.flatMap(offer=>{
    const definition=floorContent.inventoryRegistry.get(offer.item.definitionId);
    const shape=definition?normalizeFootprint(definition.footprint):undefined;
    const bounds=shape?.ok?artworkBounds(shape.value):undefined;
    return definition&&shape?.ok&&bounds?[{offer,definition,shape:shape.value,bounds}]:[];
  });
  const columns=9;
  const segmentWidth=columns/Math.max(1,entries.length);
  const rows=Math.max(2,...entries.map(entry=>entry.bounds.height));
  const positioned=entries.map((entry,index)=>{
    const x=Math.floor(index*segmentWidth+(segmentWidth-entry.bounds.width)/2);
    const y=Math.floor((rows-entry.bounds.height)/2);
    const occupied=entry.shape.map(cell=>({x:cell.x+x,y:cell.y+y}));
    return {...entry,x,y,occupied};
  });
  const artItems:BoardArtworkItem[]=positioned.map(({offer,definition,occupied})=>({instanceId:offer.item.instanceId,
    assetId:definition.iconAssetId??definition.id,footprint:definition.footprint,occupiedCells:occupied,rotation:0,
    className:purchases.includes(offer.id)?'charon-sold':''}));
  return <section className="play-charon-market" aria-label="Charon’s market inventory">
    <header className="play-charon-market-heading">
      <h2 className="play-charon-title"><img className="play-charon-portrait" data-charon-portrait src={asset('assets/maze/characters/charon/charon_portrait.png')} alt="" draggable={false}/>Charon · <span className="play-charon-balance" aria-label={`${balance} Drachmas`}>{balance} ◈</span></h2>
      <button className="play-overlay-secondary play-charon-leave" type="button" onClick={onLeave}>Leave Charon</button>
    </header>
    <p className="play-charon-market-hint">Inspect an item; buy only with its price button.</p>
    <div className="play-charon-inventory" role="group" aria-label="Merchant inventory; inspect an item to see its stats and price" data-inventory-columns={columns} data-inventory-rows={rows}
      style={{gridTemplateColumns:`repeat(${columns},minmax(0,1fr))`,gridTemplateRows:`repeat(${rows},minmax(0,1fr))`,aspectRatio:`${columns}/${rows}`,'--charon-columns':columns,'--charon-rows':rows} as React.CSSProperties}>
      <div className="play-charon-grid-cells" aria-hidden="true">{Array.from({length:columns*rows},(_,index)=>{
        const x=index%columns,y=Math.floor(index/columns);
        return <span key={`${x},${y}`} style={{gridColumn:x+1,gridRow:y+1}}/>;
      })}</div>
      <ItemArtworkLayer className="play-charon-item-artwork" items={artItems} boardWidth={columns} boardHeight={rows} artworkPath={itemBoardArtworkPath}/>
      {positioned.map(({offer,definition,x,y,bounds})=>{
        const price=`${offer.cost} ◈`;
        return <div key={offer.id} className="play-charon-grid-slot" data-offer-id={offer.id} style={{gridColumn:`${x+1}/${x+bounds.width+1}`,gridRow:`${y+1}/${y+bounds.height+1}`}}>
          <ItemInfoPeek definition={definition} instance={offer.item} priceLabel={price} inspectOnClick
            attackDamageBonusMilli={getDamageBonus(definition.id,offer.item.tier)} className="play-charon-peek">
            <div className="play-charon-product" data-charon-item={definition.id} aria-label={`Inspect ${definition.name}, ${tierLabel(offer.item.tier)}`}/>
          </ItemInfoPeek>
        </div>;
      })}
    </div>
    <div className="play-charon-offers" role="group" aria-label="Market prices">
      {positioned.map(({offer,definition})=>{
        const sold=purchases.includes(offer.id);
        const affordable=balance>=offer.cost;
        const state=sold?'sold':affordable?'available':'short';
        const price=`${offer.cost} ◈`;
        return <article className="play-charon-offer-page" key={offer.id} data-offer-id={offer.id} data-offer-state={state}>
          <span className="play-charon-item-name">{definition.name}</span>
          <button className="play-charon-buy" type="button" disabled={sold||!affordable} onClick={()=>onPurchase(offer.id)}
            aria-label={sold?`${definition.name} sold`:affordable?`Buy ${definition.name} for ${price}`:`${definition.name}, costs ${price}; not enough Drachmas`}>
            {sold?<><span aria-hidden="true">✓</span> Sold</>:affordable?<><span>Buy</span><strong>{price}</strong></>:<><span>Need</span><strong>{price}</strong></>}
          </button>
        </article>;
      })}
    </div>
  </section>;
}
