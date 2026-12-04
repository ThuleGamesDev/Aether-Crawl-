import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { InventoryItemDefinition, ItemInstance, Rotation } from '../../../autobattler/inventory';
import type { BattleItemTier } from '../../../autobattler/content';
import { floorContent } from '../../../autobattler/run/play04';
import { makeItemTooltipData } from '../itemTooltipData';
import { itemBoardArtworkPath } from '../itemArtwork';
import { asset } from './World';

const rarityNames: Record<string,string> = { common:'Common', uncommon:'Uncommon', rare:'Rare', epic:'Epic', mythic:'Mythic' };

export function conciseEffect(line: string): string {
  return line
    .replace(/^Apply (\d+) Shock stacks? to the opponent for ([\d.]+s)\. Shock has no automatic damage\.$/i,'+$1 Shock · $2')
    .replace(/^Apply (\d+) (\w+) stacks? to the opponent for ([\d.]+s)\. \w+ has no automatic damage\.$/i,'+$1 $2 · $3')
    .replace(/^Apply (\d+) (\w+) stacks? to the opponent; ([\d.]+) (\w+) damage per stack every ([\d.]+s) for ([\d.]+s)\.$/i,'+$1 $2 · $3 $4 / $5 · $6')
    .replace(/^Apply (\d+) (\w+) stacks? to the opponent\.$/i,'+$1 $2')
    .replace(/^Change activation rate by ([+-][\d.]+%) for ([\d.]+s)\.$/i,'$1 speed · $2')
    .replace(/^Restore ([\d.]+) stamina to the self\.$/i,'+$1 stamina')
    .replace(/^Restore ([\d.]+) mana to the self\.$/i,'+$1 mana')
    .replace(/^Grant ([\d.]+) armor to the self\.$/i,'+$1 armor')
    .replace(/^Restore ([\d.]+) health to the self\.$/i,'Heal $1');
}

export function compactItemEffects(tier: BattleItemTier, effects: readonly string[], affinities: readonly string[] = []): string[] {
  const primaryHitIndexes = new Set(tier.effects.flatMap((effect,index) =>
    tier.attackStyle !== undefined && effect.trigger === 'onActivate' && effect.action.type === 'damage' && effect.action.target === 'opponent' && !effect.conditions?.length && (effect.chanceBps ?? 10_000) === 10_000 ? [index] : []));
  return [...new Set([
    ...effects.filter((_,index) => !primaryHitIndexes.has(index)).map(conciseEffect),
    ...affinities.map(affinity => `Affinity · ${affinity}`),
  ])].slice(0,2);
}

export function CompactItemInfo({definition, instance, rotation = 0, onClose, className, anchor, onPointerLeave, attackDamageBonusMilli = 0}: {
  definition: InventoryItemDefinition;
  instance: ItemInstance;
  rotation?: Rotation;
  onClose?: () => void;
  className?: string;
  anchor?: HTMLElement | null;
  onPointerLeave?: (event: React.PointerEvent<HTMLElement>) => void;
  attackDamageBonusMilli?: number;
}) {
  const cardRef=useRef<HTMLElement>(null);
  const [position,setPosition]=useState<React.CSSProperties>({visibility:'hidden'});
  useLayoutEffect(()=>{
    const card=cardRef.current;
    if(!card)return;
    let frame=0;
    const applyPosition=()=>{
      const element=cardRef.current;
      if(!element)return;
      const rect=element.getBoundingClientRect();
      const width=document.documentElement.clientWidth||window.innerWidth;
      const height=window.visualViewport?.height??window.innerHeight;
      const margin=8;
      const cardWidth=Math.min(rect.width,width-margin*2);
      const cardHeight=Math.min(rect.height,height-margin*2);
      const anchorRect=anchor?.getBoundingClientRect();
      const centered=window.matchMedia('(hover: none), (pointer: coarse)').matches;
      const left=centered||!anchorRect ? (width-cardWidth)/2 : Math.min(Math.max(anchorRect.left+(anchorRect.width-cardWidth)/2,margin),width-cardWidth-margin);
      let top=(height-cardHeight)/2;
      if(!centered&&anchorRect){
        const below=anchorRect.bottom+7;
        const above=anchorRect.top-cardHeight-7;
        if(below+cardHeight<=height-margin)top=below;
        else if(above>=margin)top=above;
        else top=(height-cardHeight)/2;
      }
      if(className === 'charon-info') top=margin;
      top=Math.min(Math.max(top,margin),height-cardHeight-margin);
      setPosition({position:'fixed',left,top,maxHeight:`${height-margin*2}px`,visibility:'visible'});
    };
    const positionCard=()=>{
      if(frame)cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        frame=0;
        applyPosition();
      });
    };
    // The first keyboard-focused card must not spend a frame at its hidden,
    // unanchored portal position. Subsequent viewport/anchor changes can batch.
    applyPosition();
    const observer=typeof ResizeObserver==='undefined'?undefined:new ResizeObserver(positionCard);
    observer?.observe(card);
    if(anchor)observer?.observe(anchor);
    window.addEventListener('resize',positionCard);
    window.addEventListener('scroll',positionCard,true);
    window.visualViewport?.addEventListener('resize',positionCard);
    window.visualViewport?.addEventListener('scroll',positionCard);
    return()=>{
      if(frame)cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize',positionCard);
      window.removeEventListener('scroll',positionCard,true);
      window.visualViewport?.removeEventListener('resize',positionCard);
      window.visualViewport?.removeEventListener('scroll',positionCard);
    };
  },[anchor]);
  const tier = floorContent.getBattleItem(definition.id)?.tiers.find(entry => entry.tier === instance.tier);
  if (!tier) return <aside className="play-item-info" role="status">Item details unavailable</aside>;
  const data = makeItemTooltipData(definition,tier,rotation,attackDamageBonusMilli > 0 ? {effectiveAttackDamageBonusMilli:attackDamageBonusMilli} : undefined);
  const art = itemBoardArtworkPath(definition.iconAssetId ?? definition.id);
  const stats = [
    data.damage && ['Damage',`${data.damage}${data.damageType ? ` ${data.damageType}` : ''}`],
    data.armor && ['Block',data.armor],
    data.healing && ['Healing',data.healing],
    data.cooldown && ['Cooldown',data.cooldown],
    data.staminaCost && ['Stamina',data.staminaCost],
    data.manaCost && ['Mana',data.manaCost],
  ].filter((row): row is [string,string] => row !== undefined && !/^0(?:\.0+)?$/.test(row[1]));
  const effectLines = compactItemEffects(tier,data.effects,definition.affinities);
  const card=<aside ref={cardRef} style={position} onPointerLeave={onPointerLeave} className={`play-item-info play-item-info-portal${className ? ` ${className}` : ''}`} role="region" aria-label={`${definition.name} item details`}>
    {art ? <img src={asset(art)} alt="" draggable={false}/> : <span className="play-item-info-sigil" aria-hidden="true">◇</span>}
    <div className="play-item-info-body">
      <header><strong>{definition.name}</strong><button type="button" aria-label={`Close ${definition.name} details`} onClick={onClose}>×</button></header>
      <div className="play-item-info-meta"><span className={`rarity-${definition.rarity}`}>{rarityNames[definition.rarity] ?? definition.rarity}</span><span>Tier {data.tier}</span>{tier.attackStyle && <span>{tier.attackStyle==='ranged'?'Ranged':tier.attackStyle==='melee'?'Melee':'Spell'}</span>}</div>
      {stats.length > 0 && <dl>{stats.map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
      {effectLines.length > 0 && <ul>{effectLines.map((line,index) => <li key={`${index}-${line}`}>{line}</li>)}</ul>}
    </div>
  </aside>;
  return typeof document==='undefined'?card:createPortal(card,document.body);
}

/** Compact trigger for non-grid item cards; info never activates the item action. */
export function ItemInfoPeek({definition, instance, rotation = 0, children, className, attackDamageBonusMilli = 0}: {
  definition: InventoryItemDefinition;
  instance: ItemInstance;
  rotation?: Rotation;
  children: React.ReactNode;
  className?: string;
  attackDamageBonusMilli?: number;
}) {
  const id = useId();
  const [open,setOpen] = useState(false);
  const wrapperRef=useRef<HTMLDivElement>(null);
  const returnFocusRef=useRef<HTMLElement|null>(null);
  const pointerFocusRef=useRef(false);
  const suppressNextFocusRef=useRef(false);
  const suppressHoverRef=useRef(false);
  const holdTimerRef=useRef<number>();
  const heldForInfoRef=useRef(false);
  const show = (returnTarget?:HTMLElement) => {
    if(returnTarget)returnFocusRef.current=returnTarget;
    window.dispatchEvent(new CustomEvent('motm:item-info-open',{detail:id}));
    setOpen(true);
  };
  const dismiss = (restoreFocus=false) => {
    if (restoreFocus) suppressHoverRef.current=true;
    setOpen(false);
    if(restoreFocus){
      const target=returnFocusRef.current??wrapperRef.current?.querySelector<HTMLElement>('button,[tabindex]');
      if(target && document.activeElement!==target){
        suppressNextFocusRef.current=true;
        try { target.focus({preventScroll:true}); } finally { suppressNextFocusRef.current=false; }
      }
    }
  };
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape'&&open) dismiss(true); };
    const outside = (event: PointerEvent) => {
      const target=event.target instanceof Element?event.target:undefined;
      if(target?.closest('.play-item-info, .play-item-info-trigger'))return;
      setOpen(false);
    };
    const sibling = (event: Event) => { if ((event as CustomEvent<string>).detail !== id) setOpen(false); };
    const closeAll = () => setOpen(false);
    window.addEventListener('keydown',escape);
    window.addEventListener('pointerdown',outside,true);
    window.addEventListener('motm:item-info-open',sibling);
    window.addEventListener('motm:item-info-close-all',closeAll);
    return () => { window.removeEventListener('keydown',escape); window.removeEventListener('pointerdown',outside,true); window.removeEventListener('motm:item-info-open',sibling); window.removeEventListener('motm:item-info-close-all',closeAll); };
  },[id,open]);
  const passivePreview = React.isValidElement(children) && children.type === 'div';
  return <div ref={wrapperRef} className={`play-item-peek${className ? ` ${className}` : ''}`} data-item-peek={id}
    tabIndex={passivePreview ? 0 : undefined} aria-label={passivePreview ? `Inspect ${definition.name}` : undefined}
    onPointerDown={event=>{
      const target=event.target instanceof Element?event.target:undefined;
      if(target?.closest('.play-item-info'))return;
      pointerFocusRef.current=true;
      window.setTimeout(()=>{pointerFocusRef.current=false;},120);
      if(event.pointerType==='mouse'){
        returnFocusRef.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
        return;
      }
      if(holdTimerRef.current!==undefined)window.clearTimeout(holdTimerRef.current);
      if(event.target instanceof HTMLElement)returnFocusRef.current=event.target;
      holdTimerRef.current=window.setTimeout(()=>{
        heldForInfoRef.current=true;
        show(event.target instanceof HTMLElement?event.target:undefined);
      },520);
    }}
    onPointerUp={event=>{if(holdTimerRef.current!==undefined){window.clearTimeout(holdTimerRef.current);holdTimerRef.current=undefined;}const target=event.target instanceof Element?event.target:undefined;if(target?.closest('.play-item-info'))return;window.setTimeout(()=>{pointerFocusRef.current=false;},0);}}
    onPointerCancel={()=>{if(holdTimerRef.current!==undefined)window.clearTimeout(holdTimerRef.current);holdTimerRef.current=undefined;pointerFocusRef.current=false;}}
    onClickCapture={event=>{if(!heldForInfoRef.current)return;event.preventDefault();event.stopPropagation();heldForInfoRef.current=false;}}
    onPointerEnter={event=>{if(event.pointerType === 'mouse' && !suppressHoverRef.current)show();}}
    onPointerLeave={event=>{if(event.pointerType !== 'mouse')return;suppressHoverRef.current=false;const target=event.relatedTarget instanceof Element?event.relatedTarget:undefined;if(target?.closest('.play-item-info'))return;setOpen(false);}}
    onFocus={event=>{const target=event.target instanceof Element?event.target:undefined;if(target?.closest('.play-item-info')||target?.closest('.play-item-info-trigger'))return;if(suppressNextFocusRef.current){suppressNextFocusRef.current=false;event.stopPropagation();return;}if(!pointerFocusRef.current)show(event.target instanceof HTMLElement?event.target:undefined);}}
    onBlur={event=>{const target=event.relatedTarget instanceof Element?event.relatedTarget:undefined;if(target?.closest('.play-item-info'))return;if(!event.currentTarget.contains(event.relatedTarget as Node|null))setOpen(false);}}>
    {children}
    <button className="play-item-info-trigger" type="button" aria-label={`Item details: ${definition.name}`} aria-expanded={open} onFocus={event=>{if(suppressNextFocusRef.current){suppressNextFocusRef.current=false;event.stopPropagation();return;}show(event.currentTarget);}} onClick={event=>{event.preventDefault();event.stopPropagation();show(event.currentTarget);}}>ⓘ</button>
    {open && <CompactItemInfo definition={definition} instance={instance} rotation={rotation} attackDamageBonusMilli={attackDamageBonusMilli} className={className === 'play-charon-peek' ? 'charon-info' : undefined} anchor={className === 'play-charon-peek' ? wrapperRef.current?.closest<HTMLElement>('.play-overlay') : wrapperRef.current} onPointerLeave={event=>{const target=event.relatedTarget instanceof Element?event.relatedTarget:undefined;if(!target||!wrapperRef.current?.contains(target))dismiss();}} onClose={()=>dismiss(true)}/>}
  </div>;
}
