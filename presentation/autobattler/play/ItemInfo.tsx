import React, { useEffect, useId, useState } from 'react';
import type { InventoryItemDefinition, ItemInstance, Rotation } from '../../../autobattler/inventory';
import { content } from '../../../autobattler/run/play01';
import { makeItemTooltipData } from '../itemTooltipData';
import { itemBoardArtworkPath } from '../itemArtwork';
import { asset } from './World';

const rarityNames: Record<string,string> = { common:'Common', uncommon:'Uncommon', rare:'Rare', epic:'Epic', mythic:'Mythic' };

export function CompactItemInfo({definition, instance, rotation = 0, onClose, className}: {
  definition: InventoryItemDefinition;
  instance: ItemInstance;
  rotation?: Rotation;
  onClose?: () => void;
  className?: string;
}) {
  const tier = content.getBattleItem(definition.id)?.tiers.find(entry => entry.tier === instance.tier);
  if (!tier) return <aside className="play-item-info" role="status">Item details unavailable</aside>;
  const data = makeItemTooltipData(definition,tier,rotation);
  const art = itemBoardArtworkPath(definition.iconAssetId ?? definition.id);
  const stats = [
    data.damage && ['Damage',`${data.damage}${data.damageType ? ` ${data.damageType}` : ''}`],
    data.armor && ['Block',data.armor],
    data.healing && ['Healing',data.healing],
    data.cooldown && ['Cooldown',data.cooldown],
    data.staminaCost && ['Energy',data.staminaCost],
  ].filter((row): row is [string,string] => row !== undefined && !/^0(?:\.0+)?$/.test(row[1]));
  const effectLines = [...new Set(data.effects)].slice(0,2);
  return <aside className={`play-item-info${className ? ` ${className}` : ''}`} role="region" aria-label={`${definition.name} item details`}>
    {art ? <img src={asset(art)} alt="" draggable={false}/> : <span className="play-item-info-sigil" aria-hidden="true">◇</span>}
    <div className="play-item-info-body">
      <header><strong>{definition.name}</strong><button type="button" aria-label={`Close ${definition.name} details`} onClick={onClose}>×</button></header>
      <div className="play-item-info-meta"><span className={`rarity-${definition.rarity}`}>{rarityNames[definition.rarity] ?? definition.rarity}</span><span>Tier {data.tier}</span><span>{data.shape}</span></div>
      {stats.length > 0 && <dl>{stats.map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
      {effectLines.length > 0 && <ul>{effectLines.map((line,index) => <li key={`${index}-${line}`}>{line}</li>)}</ul>}
      {definition.affinities.length > 0 && <small>{definition.affinities.join(' · ')}</small>}
    </div>
  </aside>;
}

/** Compact trigger for non-grid item cards; info never activates the item action. */
export function ItemInfoPeek({definition, instance, rotation = 0, children, className}: {
  definition: InventoryItemDefinition;
  instance: ItemInstance;
  rotation?: Rotation;
  children: React.ReactNode;
  className?: string;
}) {
  const id = useId();
  const [open,setOpen] = useState(false);
  const show = () => { window.dispatchEvent(new CustomEvent('motm:item-info-open',{detail:id})); setOpen(true); };
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    const outside = (event: PointerEvent) => {
      const target=event.target instanceof Element?event.target:undefined;
      if(target?.closest(`[data-item-peek="${CSS.escape(id)}"] .play-item-info, [data-item-peek="${CSS.escape(id)}"] .play-item-info-trigger`))return;
      setOpen(false);
    };
    const sibling = (event: Event) => { if ((event as CustomEvent<string>).detail !== id) setOpen(false); };
    const closeAll = () => setOpen(false);
    window.addEventListener('keydown',escape);
    window.addEventListener('pointerdown',outside,true);
    window.addEventListener('motm:item-info-open',sibling);
    window.addEventListener('motm:item-info-close-all',closeAll);
    return () => { window.removeEventListener('keydown',escape); window.removeEventListener('pointerdown',outside,true); window.removeEventListener('motm:item-info-open',sibling); window.removeEventListener('motm:item-info-close-all',closeAll); };
  },[id]);
  return <div className={`play-item-peek${className ? ` ${className}` : ''}`} data-item-peek={id}
    onPointerEnter={event=>{if(event.pointerType === 'mouse')show();}}
    onPointerLeave={event=>{if(event.pointerType === 'mouse')setOpen(false);}}
    onFocus={show} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setOpen(false);}}>
    {children}
    <button className="play-item-info-trigger" type="button" aria-label={`Item details: ${definition.name}`} aria-expanded={open} onClick={event=>{event.preventDefault();event.stopPropagation();show();}}>ⓘ</button>
    {open && <CompactItemInfo definition={definition} instance={instance} rotation={rotation} onClose={()=>setOpen(false)}/>}
  </div>;
}
