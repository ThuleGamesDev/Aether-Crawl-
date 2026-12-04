import React, { useEffect, useRef, useState } from 'react';
import { floorContent } from '../../../autobattler/run/play04';
import { occupiedCells, type Cell, type InventoryItemDefinition, type InventoryState, type ItemInstance, type Rotation } from '../../../autobattler/inventory';
import { ItemArtworkLayer, type BoardArtworkItem } from '../ItemArtworkLayer';
import { makeInventoryBoardView, type BoardItemView } from '../inventoryPresentation';
import { itemBoardArtworkPath } from '../itemArtwork';
import { setTransparentDragImage } from './dragImage';
import type { ItemCombatCue } from './itemCombatCues';
import { CompactItemInfo } from './ItemInfo';

const rarityTone: Record<string, string> = {
  common: '#b28a5d', uncommon: '#69aaa8', rare: '#aa83df', epic: '#df9550', mythic: '#e5c46e',
};

function effectSummary(definitionId: string, itemTier: number): string {
  const tier = floorContent.getBattleItem(definitionId)?.tiers.find(entry => entry.tier === itemTier);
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
  const tier = floorContent.getBattleItem(definition.id)?.tiers.find(entry => entry.tier === instance.tier);
  const cost = tier?.manaCostMilli !== undefined ? ` · Mana ${tier.manaCostMilli / 1000}`
    : tier?.staminaCostMilli ? ` · Stamina ${tier.staminaCostMilli / 1000}` : '';
  const attack = tier?.attackStyle ? ` · ${tier.attackStyle.toUpperCase()} attack` : '';
  return `${definition.name} · ${definition.rarity} ${definition.kind} · ${width}×${height} · Tier ${instance.tier}${attack}${cost}: ${effectSummary(definition.id,instance.tier)}`;
}

export function boardItemTooltip(item: BoardItemView): string {
  return inventoryItemTooltip(item.definition,item.instance,item.occupiedCells);
}

export function Board({state, selected, lootableInstanceIds, combatCues, attackDamageBonuses, preview, onCell, onDragItem, onDragItemEnd, onLootDragHover, onDropPackItem, onDropLoot, onRotate, onRotatePreview, onItemHover, onCellHover}: {
  state: InventoryState;
  selected?: string;
  lootableInstanceIds?: readonly string[];
  combatCues?: ReadonlyMap<string, ItemCombatCue>;
  attackDamageBonuses?: Partial<Record<'melee'|'ranged'|'spell',number>>;
  preview?: {instance: ItemInstance; definition: InventoryItemDefinition; anchor: Cell; rotation: Rotation; valid: boolean; kind?: 'loot' | 'drag'};
  onCell?: (cell: Cell, id?: string) => void;
  onDragItem?: (instanceId: string) => void;
  onDragItemEnd?: (instanceId: string) => void;
  onLootDragHover?: (cell: Cell | undefined) => void;
  onDropPackItem?: (sourceInstanceId: string, cell: Cell) => void;
  onDropLoot?: (sourceInstanceId: string, cell: Cell) => void;
  onRotate?: (id: string) => void;
  onRotatePreview?: () => void;
  onItemHover?: (id: string | undefined) => void;
  onCellHover?: (cell: Cell | undefined) => void;
}) {
  const view = makeInventoryBoardView(state, floorContent.inventoryRegistry);
  const artworkItems: BoardArtworkItem[] = view.items.map(item => ({
    instanceId: item.instance.instanceId,
    assetId: item.definition.iconAssetId ?? item.definition.id,
    footprint: item.definition.footprint,
    occupiedCells: item.occupiedCells,
    rotation: item.placement.rotation,
    combatCue: combatCues?.get(item.instance.instanceId),
  }));
  const previewOccupied = preview ? occupiedCells(preview.definition.footprint,preview.anchor,preview.rotation) : undefined;
  const previewCells = new Set(previewOccupied?.ok ? previewOccupied.value.map(cell => `${cell.x},${cell.y}`) : []);
  const previewInsideBoard = previewOccupied?.ok && previewOccupied.value.every(cell => cell.x >= 0 && cell.y >= 0 && cell.x < view.width && cell.y < view.height);
  const renderedArtwork: readonly BoardArtworkItem[] = preview && previewInsideBoard ? [...artworkItems,{
    instanceId:`${preview.instance.instanceId}-preview`,
    assetId:preview.definition.iconAssetId ?? preview.definition.id,
    footprint:preview.definition.footprint,
    occupiedCells:previewOccupied.value,
    rotation:preview.rotation,
    className:`${preview.kind === 'drag' ? 'drag-preview-art' : 'loot-preview-art'} ${preview.valid?'valid':'invalid'}`,
  }] : artworkItems;
  const itemById = new Map(view.items.map(item => [item.instance.instanceId, item]));
  const suppressClick = useRef(false);
  const suppressSourceClick = useRef(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const pointerFocusRef=useRef(false);
  const pointerFocusTimer=useRef<number>();
  const clearPointerFocus=()=>{if(pointerFocusTimer.current!==undefined)window.clearTimeout(pointerFocusTimer.current);pointerFocusTimer.current=undefined;pointerFocusRef.current=false;};
  const focusReturnRef=useRef<HTMLElement|null>(null);
  const [hoverPeekId,setHoverPeekId] = useState<string>();
  const [openPeekId,setOpenPeekId] = useState<string>();
  const ownedItemIds = new Set(view.items.map(item=>item.instance.instanceId));
  const ownedItemKey = [...ownedItemIds].join('|');
  const closeInfo=(restoreFocus=false)=>{
    setOpenPeekId(undefined);setHoverPeekId(undefined);
    const target=focusReturnRef.current;
    if(restoreFocus&&target)requestAnimationFrame(()=>target.focus({preventScroll:true}));
  };
  const openInfo=(id:string,target:HTMLElement)=>{
    focusReturnRef.current=target;
    setOpenPeekId(id);setHoverPeekId(undefined);
    window.dispatchEvent(new CustomEvent('motm:item-info-open',{detail:id}));
  };
  useEffect(()=>{
    const close = (event:Event) => {
      if(event.type==='keydown'){
        if((event as KeyboardEvent).key!=='Escape')return;
        if(openPeekId)closeInfo(true);else if(hoverPeekId)closeInfo();
        return;
      }
      if(!openPeekId&&!hoverPeekId)return;
      if(event.target instanceof Element && event.target.closest('.play-item-info,.play-board-info-trigger,.play-board-touch-info-list'))return;
      closeInfo();
    };
    const sibling = (event:Event) => {if(event.type==='motm:item-info-close-all'){closeInfo();return;}const id=(event as CustomEvent<string>).detail;if(id&&ownedItemIds.has(id))return;closeInfo();};
    window.addEventListener('keydown',close);window.addEventListener('pointerdown',close,true);window.addEventListener('motm:item-info-open',sibling);
    window.addEventListener('motm:item-info-close-all',sibling);
    return()=>{window.removeEventListener('keydown',close);window.removeEventListener('pointerdown',close,true);window.removeEventListener('motm:item-info-open',sibling);window.removeEventListener('motm:item-info-close-all',sibling)};
  },[ownedItemKey,openPeekId,hoverPeekId]);
  const previewItemInfo = (id:string) => {setHoverPeekId(id);window.dispatchEvent(new CustomEvent('motm:item-info-open',{detail:id}));};
  const peekId = openPeekId ?? hoverPeekId;
  const peekItem = view.items.find(item => item.instance.instanceId === peekId);
  const peekAttackStyle = peekItem && floorContent.getBattleItem(peekItem.definition.id)?.tiers.find(entry=>entry.tier===peekItem.instance.tier)?.attackStyle;
  const peekAttackBonus = peekAttackStyle ? attackDamageBonuses?.[peekAttackStyle] ?? 0 : 0;
  const infoItem = peekItem ?? view.items.find(item => item.instance.instanceId === selected) ?? view.items[0];
  const peekAnchor=peekId ? wrapRef.current?.querySelector<HTMLElement>(`button[data-item-id="${CSS.escape(peekId)}"]`)??null : null;
  return <div ref={wrapRef} className="play-board-wrap" onPointerLeave={event=>{const target=event.relatedTarget instanceof Element?event.relatedTarget:undefined;if(target?.closest('.play-item-info'))return;if(!(event.relatedTarget instanceof Node)||!event.currentTarget.contains(event.relatedTarget))setHoverPeekId(undefined);}}>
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
        const combatCue = id ? combatCues?.get(id) : undefined;
        const combatLabel = combatCue
          ? combatCue.state === 'activation'
            ? ' Activated just now.'
            : combatCue.state === 'resource-wait'
            ? ` Waiting for ${combatCue.waitingFor ?? 'stamina'}. Retry in ${(combatCue.remainingMs/1000).toFixed(1)} seconds.`
            : ` Cooldown ${(combatCue.remainingMs/1000).toFixed(1)} seconds; ${Math.round(combatCue.progress*100)}% elapsed.`
          : '';
        const lootable = Boolean(id && lootableInstanceIds?.includes(id));
        const art = item && itemBoardArtworkPath(item.definition.iconAssetId ?? item.definition.id);
        const hasMarker = view.markerOwners.has(key);
        const tone = item ? rarityTone[item.definition.rarity] ?? rarityTone.common : undefined;
        const previewed = previewCells.has(key);
        return <button key={i} draggable={Boolean(item && onCell)} data-cell={key} data-item-id={id} data-lootable={lootable ? 'true' : undefined}
          data-loot-preview={previewed && preview?.kind !== 'drag' ? preview?.valid ? 'valid' : 'invalid' : undefined}
          data-drag-preview={previewed && preview?.kind === 'drag' ? preview?.valid ? 'valid' : 'invalid' : undefined}
          disabled={!onCell && !item}
          aria-disabled={!onCell || undefined}
          tabIndex={item ? 0 : undefined}
          className={`${item ? (selected===id?'selected':'filled') : ''}${item && art?' has-item-art':''}${lootable?' lootable-source':''}${previewed?` ${preview?.kind === 'drag' ? 'play-drag-preview-cell' : 'play-loot-preview-cell'} ${preview?.valid?'valid':'invalid'}`:''}`}
          style={tone ? {'--item-rarity':tone} as React.CSSProperties : undefined}
          aria-label={item ? `${item.definition.name}. ${tooltip}${combatLabel}${lootable ? ' Lootable from this enemy.' : ''}` : `Cell ${x+1},${y+1} empty`}
          onClick={() => {clearPointerFocus();if(suppressClick.current){suppressClick.current=false;return;}if(suppressSourceClick.current)return;onCell?.({x,y},id);}}
          onDragStart={event=>{if(!id||!item||!onCell){event.preventDefault();return;}closeInfo();wrapRef.current?.classList.add('play-pack-drag-active');suppressSourceClick.current=true;event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('application/x-motm-pack-item',id);setTransparentDragImage(event.dataTransfer);onDragItem?.(id);event.currentTarget.classList.add('drag-source');}}
          onDragEnd={event=>{event.currentTarget.classList.remove('drag-source');wrapRef.current?.classList.remove('play-pack-drag-active');if(id)onDragItemEnd?.(id);window.setTimeout(()=>{suppressSourceClick.current=false;},0);}}
          onDragOver={event=>{
            const packItem=event.dataTransfer.types.includes('application/x-motm-pack-item');
            const lootType='application/x-motm-loot-item';
            const lootItem=event.dataTransfer.types.includes(lootType);
            if(packItem||lootItem){
              event.preventDefault();
              event.dataTransfer.dropEffect=lootItem?'copy':'move';
              event.currentTarget.classList.add('drag-over');
              const cell={x,y};
              if(lootItem)onLootDragHover?.(cell);
              else onCellHover?.(cell);
            }
          }}
          onDragLeave={event=>{
            event.currentTarget.classList.remove('drag-over');
            const board=event.currentTarget.closest('.play-board');
            const nextTarget=event.relatedTarget;
            if (board && nextTarget instanceof Node && board.contains(nextTarget)) return;
            onCellHover?.(undefined);
            onLootDragHover?.(undefined);
          }}
          onDrop={event=>{
            const packItem=event.dataTransfer.getData('application/x-motm-pack-item');
            const lootItem=event.dataTransfer.getData('application/x-motm-loot-item');
            if(!packItem&&!lootItem)return;
            event.preventDefault();
            event.currentTarget.classList.remove('drag-over');
            suppressClick.current=true;
            window.requestAnimationFrame(()=>{suppressClick.current=false;});
            if(lootItem)onDropLoot?.(lootItem,{x,y});
            else onDropPackItem?.(packItem,{x,y});
          }}
          onPointerDown={()=>{clearPointerFocus();pointerFocusRef.current=true;}}
          onPointerUp={()=>{if(pointerFocusTimer.current!==undefined)window.clearTimeout(pointerFocusTimer.current);pointerFocusTimer.current=window.setTimeout(clearPointerFocus,500);}}
          onPointerCancel={clearPointerFocus}
          onPointerEnter={event => {if(id&&event.pointerType==='mouse')previewItemInfo(id);else if(event.pointerType==='mouse')setHoverPeekId(undefined);onItemHover?.(id);onCellHover?.({x,y});}}
          onPointerLeave={() => {onItemHover?.(undefined);onCellHover?.(undefined);}}
          onFocus={() => {if(id&&!pointerFocusRef.current)previewItemInfo(id);else if(!id)setHoverPeekId(undefined);onCellHover?.({x,y});}}
          onBlur={event => {const next=event.relatedTarget;const sameBoard=next instanceof Node&&Boolean(event.currentTarget.closest('.play-board-wrap')?.contains(next));if(!sameBoard&&openPeekId!==id)setHoverPeekId(undefined);onCellHover?.(undefined)}}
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
    {peekItem && <CompactItemInfo definition={peekItem.definition} instance={peekItem.instance} rotation={peekItem.placement.rotation}
      attackDamageBonusMilli={peekAttackBonus}
      anchor={peekAnchor} className={openPeekId===peekItem.instance.instanceId?'pinned':'hover-card'} onClose={()=>closeInfo(true)}/>}
    {onCell && infoItem && <button type="button" className="play-board-info-trigger" aria-label={`Item details: ${infoItem.definition.name}`} aria-expanded={openPeekId===infoItem.instance.instanceId} onClick={event=>{const next=openPeekId===infoItem.instance.instanceId?undefined:infoItem.instance.instanceId;if(next)openInfo(next,event.currentTarget);else closeInfo();}}>ⓘ Item details</button>}
    {!onCell && view.items.length>0 && <div className="play-board-touch-info-list" aria-label="Inspect enemy gear">{view.items.map(item=><button key={item.instance.instanceId} type="button" aria-label={`Item details: ${item.definition.name}`} aria-expanded={openPeekId===item.instance.instanceId} onClick={event=>{if(openPeekId===item.instance.instanceId)closeInfo();else openInfo(item.instance.instanceId,event.currentTarget);}}>{item.definition.name} ⓘ</button>)}</div>}
  </div>;
}
