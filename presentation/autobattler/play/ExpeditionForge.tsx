import React, { useState } from 'react';
import { floorContent, tierLabel } from '../../../autobattler/run/play04';
import { makeItemTooltipData } from '../itemTooltipData';
import { itemBoardArtworkPath } from '../itemArtwork';
import { asset } from './World';

export type ForgeChoice = {
  keepId: string;
  consumeId: string;
  definitionId: string;
  inputTier: number;
  outputTier: number;
};

export function ExpeditionForge({choices,getDamageBonus,onFuse,onLeave}: {
  choices: readonly ForgeChoice[];
  getDamageBonus: (definitionId: string,tier: number) => number;
  onFuse: (choice: ForgeChoice) => void;
  onLeave: () => void;
}) {
  const [index,setIndex] = useState(0);
  const at = choices.length ? ((index % choices.length) + choices.length) % choices.length : 0;
  const choice = choices[at];
  const definition = choice ? floorContent.inventoryRegistry.get(choice.definitionId) : undefined;
  const tiers = choice ? floorContent.getBattleItem(choice.definitionId)?.tiers : undefined;
  const before = tiers?.find(tier=>tier.tier===choice?.inputTier);
  const after = tiers?.find(tier=>tier.tier===choice?.outputTier);
  const art = definition ? itemBoardArtworkPath(definition.iconAssetId ?? definition.id) : undefined;
  const source = definition && before ? makeItemTooltipData(definition,before,0,{effectiveAttackDamageBonusMilli:getDamageBonus(definition.id,before.tier)}) : undefined;
  const result = definition && after ? makeItemTooltipData(definition,after,0,{effectiveAttackDamageBonusMilli:getDamageBonus(definition.id,after.tier)}) : undefined;
  const statRows = [
    {label:'Damage',before:source?.damage,after:result?.damage},
    {label:'Block',before:source?.armor,after:result?.armor},
    {label:'Heal',before:source?.healing,after:result?.healing},
    {label:'Cooldown',before:source?.cooldown,after:result?.cooldown},
    {label:'Stamina',before:source?.staminaCost,after:result?.staminaCost},
    {label:'Mana',before:source?.manaCost,after:result?.manaCost},
  ].filter(row=>row.before!==undefined&&row.after!==undefined&&row.before!==row.after).slice(0,3);
  return <section className="play-forge" aria-label="Olympian Forge">
    <small>OLYMPIAN FORGE</small>
    <h2>Fuse matching items</h2>
    {choice && definition && source && result ? <>
      <div className="play-forge-preview" data-forge-item={definition.id}>
        {art && <img src={asset(art)} alt="" draggable={false}/>}
        <div><strong>{definition.name}</strong><div><span>2 × {tierLabel(choice.inputTier)}</span> <b aria-hidden="true">→</b> <span>1 × {tierLabel(choice.outputTier)}</span></div></div>
        {choices.length>1&&<div className="play-forge-pages" aria-label="Matching item choices">
          <button type="button" onClick={()=>setIndex(at-1)} aria-label="Previous forge choice">‹</button>
          <span>{at+1}/{choices.length}</span>
          <button type="button" onClick={()=>setIndex(at+1)} aria-label="Next forge choice">›</button>
        </div>}
      </div>
      {statRows.length>0&&<dl className="play-forge-changes">{statRows.map(row=><div key={row.label}><dt>{row.label}</dt><dd>{row.before} → <strong>{row.after}</strong></dd></div>)}</dl>}
      <div className="play-actions"><button type="button" data-forge-fuse onClick={()=>onFuse(choice)}>Fuse 2 → 1 · Free</button><button type="button" className="play-overlay-secondary" onClick={onLeave}>Leave forge</button></div>
    </> : <>
      <p className="play-forge-instructions">Bring two unenchanted copies of the same item and tier.</p>
      <button type="button" className="play-overlay-secondary" onClick={onLeave}>Leave forge</button>
    </>}
  </section>;
}
