import React, { useEffect, useRef, useState } from 'react';
import {
  ahead, bypassEncounter, canBypassEncounter, charonCheckpoint, charonOffers, chooseFirstRoute, encounterResolved, encounterStartingHp, firstRouteStep, collectFloorCache, createFloorProgress, createFloorStartBoard, enemyLootOptions, finishFloor, floorActors,
  createHeroStartBoard, expeditionHeroes, floorContent, floorEncounters, floorMap, floorStart, getHeroStartKits, initialFloorBoard, markCheckpoint,
  placeEnemyLoot, purchaseCharonOffer, recordEncounterDefeat, recordEncounterVictory, resolveEncounterLoot, sealedForkCells, simulateFloorEncounter, tierLabel, type ExpeditionHeroId, type FloorProgress,
} from '../../../autobattler/run/play04';
import { applyCommand, type Cell, type InventoryCommand, type Rotation } from '../../../autobattler/inventory';
import type { BattleEvent, BattleResult } from '../../../autobattler/combat';
import { formatMilli } from '../fixtureReplay';
import { Board, inventoryItemTooltip } from './Board';
import { makeInventoryBoardView } from '../inventoryPresentation';
import { itemBoardArtworkPath } from '../itemArtwork';
import { setTransparentDragImage } from './dragImage';
import { deriveItemCombatCues } from './itemCombatCues';
import { deriveCombatVfx, deriveTerminalCombatVfx, latestCombatVfxPerTarget, type CombatVfxCue } from './combatVfx';
import { deriveMinotaurHudCue } from './minotaurCue';
import { deriveCombatResources, type CombatResourceState } from './combatResources';
import { ItemInfoPeek } from './ItemInfo';
import { ExpeditionForge, type ForgeChoice } from './ExpeditionForge';
import { fuseAtForge, listFusionPairs } from '../../../autobattler/run/expeditionFusion';
import { World, asset } from './World';
import { getEnemyVisualPath } from '../../../data/assetRegistry';
import './expedition-ui-art.css';
import { awardResolvedBattleXp, createHeroProgress, deriveExpeditionStats, expeditionMaxHpMilli, HERO_PROGRESSION_TUNING, xpRequiredForNextLevel, type HeroProgress } from '../../../autobattler/run/heroProgression';
import './play.css';
import './expedition-hud.css';
import './expedition-forge.css';

type Phase = 'hero-select' | 'start-kit' | 'explore' | 'battle' | 'loot' | 'shop' | 'forge' | 'defeat' | 'gameover' | 'complete' | 'battle-problem';
type Motion = 'Forward' | 'Back' | 'Turn left' | 'Turn right';
const motions: Motion[] = ['Turn left','Forward','Turn right','Back'];
const keys: Record<string,Motion> = { w:'Forward', ArrowUp:'Forward', s:'Back', ArrowDown:'Back',
  a:'Turn left', ArrowLeft:'Turn left', d:'Turn right', ArrowRight:'Turn right' };
const motionGlyph: Record<Motion,string> = {'Turn left':'↶','Forward':'↑','Turn right':'↷','Back':'↓'};
const facingName = ['East','South','West','North'];
const facingGlyph = ['→','↓','←','↑'];
const safeRoute = new Set(['3,4','3,3','4,3','5,3','6,3','7,3','7,4']);
const riskRoute = new Set(['3,6','3,7','4,7','5,7','6,7','7,7','7,6']);
type Hold = { timeout?: number; interval?: number; key?: string };

function CombatResourceReadout({state,combatantId,staminaRegen,manaRegen}: {
  state?: CombatResourceState; combatantId: string; staminaRegen: number; manaRegen: number;
}) {
  if (!state) return null;
  const meter = (resource: 'stamina'|'mana', current: number, max: number, regen: number, glyph: string) =>
    <span className={`play-combat-resource ${resource}`} key={resource} data-resource={resource} data-current={current} data-max={max}
      title={`${resource === 'stamina' ? 'Stamina' : 'Mana'} ${formatMilli(current)} / ${formatMilli(max)} · regenerates ${formatMilli(regen)} per second`}>
      <b aria-hidden="true">{glyph}</b><span className="play-combat-resource-values">{resource === 'stamina' ? 'STA' : 'MANA'} {formatMilli(current)}/{formatMilli(max)}</span>
      <span className="play-combat-resource-track" role="progressbar" aria-label={`${resource === 'stamina' ? 'Stamina' : 'Mana'}: ${formatMilli(current)} of ${formatMilli(max)}`}
        aria-valuemin={0} aria-valuemax={max} aria-valuenow={current}><i style={{width:`${Math.max(0,Math.min(100,current/max*100))}%`}}/></span>
      <small aria-hidden="true">+{formatMilli(regen)}/s</small>
    </span>;
  return <div className="play-combat-resources" data-combatant-id={combatantId} aria-label={`Live battle resources for ${combatantId}`}>
    {meter('stamina',state.stamina,state.maxStamina,staminaRegen,'ϟ')}
    {state.mana !== undefined && state.maxMana !== undefined && meter('mana',state.mana,state.maxMana,manaRegen,'✧')}
  </div>;
}

function isFormTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || Boolean(target.closest('input,textarea,select,[contenteditable="true"]')));
}

function cueText(event: BattleEvent): string | undefined {
  if (event.type === 'damage') return undefined;
  if (event.type === 'statusApplied') {
    const status = String(event.data.status ?? 'status').toUpperCase();
    const stacks = Number(event.data.stacksAdded ?? 0);
    return `${status} ×${stacks}`;
  }
  if (event.type === 'statusTick') {
    if (event.data.healing === true) return 'REGEN';
    if (event.data.status === 'poison') return 'POISON TICK';
    return `${String(event.data.status ?? 'STATUS').toUpperCase()} TICK`;
  }
  if (event.type === 'armorGained') return `GUARD · +${formatMilli(Number(event.data.amountMilli ?? 0))} ARMOR`;
  if (event.type === 'healing') {
    const amount = Number(event.data.effectiveHealingMilli ?? 0);
    return amount > 0 ? `HEAL · +${formatMilli(amount)} HP` : undefined;
  }
  return undefined;
}

function Expedition({restart,onExit}: {restart: () => void; onExit: () => void}) {
  const root = useRef<HTMLElement>(null);
  const [position,setPosition] = useState(floorStart);
  const [facing,setFacing] = useState(0);
  const [board,setBoard] = useState(initialFloorBoard);
  const [progress,setProgress] = useState<FloorProgress>(createFloorProgress);
  const [hp,setHp] = useState(64_000);
  const [phase,setPhase] = useState<Phase>('hero-select');
  const [shopPage,setShopPage] = useState(0);
  const [compactView,setCompactView] = useState<'world'|'pack'|'enemy'|'enemy-build'>('world');
  const [startKitId,setStartKitId] = useState('');
  const [heroId,setHeroId] = useState<ExpeditionHeroId>('hoplite');
  const [heroProgress,setHeroProgress] = useState<HeroProgress>(() => createHeroProgress('hoplite'));
  const [selected,select] = useState('');
  const [message,tell] = useState('');
  const [battle,setBattle] = useState<BattleResult>();
  const [settledCombatCue,setSettledCombatCue] = useState<{encounterId:string; cue:CombatVfxCue}>();
  const [elapsed,setElapsed] = useState(0);
  const [currentEnemyId,setCurrentEnemyId] = useState<string>();
  const [pendingLootId,setPendingLootId] = useState<string>();
  const [lootSelection,setLootSelection] = useState<string>();
  const [rearrangingLootPack,setRearrangingLootPack] = useState(false);
  const placingLoot = phase === 'loot' && Boolean(lootSelection) && !rearrangingLootPack;
  const [lootRotation,setLootRotation] = useState<Rotation>(0);
  const [lootHoverCell,setLootHoverCell] = useState<Cell>();
  const [draggingLootId,setDraggingLootId] = useState<string>();
  const [dragLootHoverCell,setDragLootHoverCell] = useState<Cell>();
  const [draggingPackId,setDraggingPackId] = useState<string>();
  const [packHoverCell,setPackHoverCell] = useState<Cell>();
  const lootHeading = useRef<HTMLHeadingElement>(null);
  const [activeCacheId,setActiveCacheId] = useState<string>();
  const [heroDetails,setHeroDetails] = useState(false);
  const [xpFeedback,setXpFeedback] = useState<{battleId:string;xp:number;levelsGained:number}>();
  const [hoveredItem,setHoveredItem] = useState<string>();
  const hold = useRef<Hold>();
  const motionPointer = useRef<number>();
  const suppressLootDragClick = useRef(false);
  const cancelledLootDrag = useRef(false);
  const activeLootDragId = useRef<string>();
  const activePackDragId = useRef<string>();
  const battleSettled = useRef(false);
  const battleSequence = useRef(0);
  const currentBattleId = useRef('');
  const defeatTimer = useRef<number>();
  const settledCueTimer = useRef<number>();
  const xpFeedbackTimer = useRef<number>();
  const stagedPlacements = useRef(new Map<string,{anchor:Cell;rotation:Rotation}>());
  const preBattleHp = useRef(64_000);
  const retryCounts = useRef(new Map<string,number>());
  const [teleportToken,setTeleportToken] = useState(0);
  const positionRef = useRef(position); positionRef.current = position;
  const facingRef = useRef(facing); facingRef.current = facing;
  const phaseRef = useRef(phase); phaseRef.current = phase;
  const progressRef = useRef(progress); progressRef.current = progress;
  const heroProgressRef = useRef(heroProgress); heroProgressRef.current = heroProgress;
  const boardRef = useRef(board); boardRef.current = board;
  const hoveredRef = useRef(hoveredItem); hoveredRef.current = hoveredItem;
  const next = ahead(position,facing);
  const nextEnemy = floorEncounters.find(enemy => enemy.x === next.x && enemy.y === next.y && !encounterResolved(progress,enemy.id));
  const currentEnemy = currentEnemyId ? floorEncounters.find(candidate => candidate.id === currentEnemyId) : undefined;
  const selectedHero = expeditionHeroes.find(candidate => candidate.id === heroId) ?? expeditionHeroes[0];
  const heroDerivedStats = deriveExpeditionStats(heroProgress,floorContent.ruleset);
  const damageBonusForItem = (definitionId:string,tier:number,stats=heroDerivedStats) => {
    const attackStyle=floorContent.getBattleItem(definitionId)?.tiers.find(entry=>entry.tier===tier)?.attackStyle;
    return attackStyle==='melee'?stats.meleeDamageBonusMilli
      :attackStyle==='ranged'?stats.rangedDamageBonusMilli
        :attackStyle==='spell'?stats.spellDamageBonusMilli:0;
  };
  const heroMaxHp = expeditionMaxHpMilli(heroProgress);
  const nextLevelXp = xpRequiredForNextLevel(heroProgress.level);
  const panelEnemy = phase === 'explore' ? nextEnemy :
    (phase === 'battle' || phase === 'battle-problem' || phase === 'loot') ? currentEnemy : undefined;
  const activeCache = floorActors.find(actor => actor.id === activeCacheId && actor.kind === 'cache' && 'requiresClear' in actor &&
    progress.cleared.includes(actor.requiresClear) && !progress.collected.includes(actor.id));
  const standingCache = floorActors.find(actor => actor.kind === 'cache' && actor.x === position.x && actor.y === position.y &&
    'requiresClear' in actor && progress.cleared.includes(actor.requiresClear) && !progress.collected.includes(actor.id));
  const nearCharon = Math.abs(position.x - 9) + Math.abs(position.y - 4) === 1;
  const atForge = position.x === charonCheckpoint.x && position.y === charonCheckpoint.y;
  const exitInReach = next.x === 14 && next.y === 5;
  const sealedCells = sealedForkCells(progress.firstRoute);
  const atFork = position.x === 3 && position.y === 5;
  const editable = phase === 'explore' || phase === 'loot' || phase === 'shop';

  function updateProgress(nextProgress: FloorProgress) {
    progressRef.current = nextProgress;
    setProgress(nextProgress);
  }
  function updateHeroProgress(nextProgress: HeroProgress) {
    heroProgressRef.current = nextProgress;
    setHeroProgress(nextProgress);
  }
  function changePhase(nextPhase: Phase) {
    if (phaseRef.current !== nextPhase) setCompactView('world');
    phaseRef.current = nextPhase;
    setPhase(nextPhase);
  }
  function announce(text: string) { tell(text); }
  function stopHold() {
    const current = hold.current;
    if (!current) return;
    if (current.timeout !== undefined) window.clearTimeout(current.timeout);
    if (current.interval !== undefined) window.clearInterval(current.interval);
    hold.current = undefined;
  }
  function move(motion: Motion): boolean {
    if (phaseRef.current !== 'explore') return false;
    if (motion === 'Turn left' || motion === 'Turn right') {
      clearSettledCombatCue();
      facingRef.current = (facingRef.current + (motion === 'Turn left' ? 3 : 1)) % 4;
      setFacing(facingRef.current);
      tell('');
      return true;
    }
    const tile = ahead(positionRef.current,facingRef.current,motion === 'Forward' ? 1 : -1);
    const tileType = floorMap[tile.y]?.[tile.x];
    if (tileType !== 0) {
      if (tileType === 3) announce(progressRef.current.cleared.includes('floor-guardian') ? 'The Bronze Gatekeeper’s seal is broken. Interact with the exit.' : 'The floor exit is sealed by its guardian.');
      else announce('Stone blocks the way.');
      return false;
    }
    const routeStep = firstRouteStep(progressRef.current,positionRef.current,tile);
    if (routeStep !== 'allowed') { announce(routeStep === 'choose' ? 'Choose a passage at the fork first.' : 'Your chosen passage leads onward.'); return false; }
    const blockingEnemy = floorEncounters.find(candidate => candidate.x === tile.x && candidate.y === tile.y && !encounterResolved(progressRef.current,candidate.id));
    if (blockingEnemy) { announce(`${blockingEnemy.name} blocks the passage. Face it and choose Fight.`); return false; }
    const blockingCharon = tile.x === 9 && tile.y === 4;
    if (blockingCharon) { announce('Charon waits beside the crossing. Face him and choose Talk.'); return false; }
    clearSettledCombatCue();
    positionRef.current = tile;
    setPosition(tile);
    updateProgress(markCheckpoint(progressRef.current,tile));
    const cache = floorActors.find(actor => actor.kind === 'cache' && actor.x === tile.x && actor.y === tile.y &&
      'requiresClear' in actor && progressRef.current.cleared.includes(actor.requiresClear) && !progressRef.current.collected.includes(actor.id));
    setActiveCacheId(cache?.id);
    tell(cache ? 'A drachma cache glints on the floor. Collect it once.' : '');
    return true;
  }
  function beginHold(motion: Motion, key?: string) {
    stopHold();
    if (!move(motion)) return;
    const current: Hold = {key};
    current.timeout = window.setTimeout(() => {
      if (hold.current !== current) return;
      current.interval = window.setInterval(() => { if (!move(motion)) stopHold(); },190);
    },250);
    hold.current = current;
  }
  function rotateItem(id: string) {
    if (!editable) return;
    const placement = boardRef.current.placements.find(candidate => candidate.instanceId === id);
    if (!placement) {
      if (!boardRef.current.stagingIds.includes(id)) return;
      const parked = stagedPlacements.current.get(id) ?? {anchor:{x:0,y:0},rotation:0 as Rotation};
      stagedPlacements.current.set(id,{...parked,rotation:((parked.rotation + 1) % 4) as Rotation});
      select(id);
      announce(`${floorContent.inventoryRegistry.get(boardRef.current.instances.find(item => item.instanceId === id)?.definitionId ?? '')?.name ?? 'Item'} will return rotated.`);
      return;
    }
    const result = applyCommand(boardRef.current,{type:'Rotate',instanceId:id,rotation:((placement.rotation + 1) % 4) as Rotation},floorContent.inventoryRegistry,floorContent.inventoryRules);
    if (!result.ok) { announce(result.diagnostic); return; }
    boardRef.current = result.state;
    setBoard(result.state); select(id);
    announce(`${floorContent.inventoryRegistry.get(boardRef.current.instances.find(item => item.instanceId === id)?.definitionId ?? '')?.name ?? 'Item'} rotated.`);
  }
  function command(cmd: InventoryCommand) {
    if (!editable) return false;
    const result = applyCommand(boardRef.current,cmd,floorContent.inventoryRegistry,floorContent.inventoryRules);
    if (!result.ok) { announce(result.diagnostic); return false; }
    boardRef.current = result.state;
    setBoard(result.state);
    return true;
  }
  function finishLootChoice(nextProgress: FloorProgress, announcement: string): boolean {
    if (phaseRef.current !== 'loot' || !pendingLootId || nextProgress === progressRef.current) return false;
    clearSettledCombatCue();
    updateProgress(nextProgress);
    setPendingLootId(undefined); setLootSelection(undefined); setRearrangingLootPack(false); setLootRotation(0); setLootHoverCell(undefined);
    setCurrentEnemyId(undefined); setBattle(undefined); select(''); changePhase('explore');
    announce(announcement);
    return true;
  }
  function skipLoot() {
    if (phaseRef.current !== 'loot' || !pendingLootId) return;
    const encounter = floorEncounters.find(candidate => candidate.id === pendingLootId);
    const nextProgress = resolveEncounterLoot(progressRef.current,pendingLootId);
    const amount = encounter?.rewardDrachmas ?? 0;
    finishLootChoice(nextProgress,encounter?.id === 'floor-guardian'
      ? 'Gatekeeper defeated. The Bronze Seal remains a separate floor-progress flag; no item taken.'
      : `No item taken. +${amount} guaranteed Drachmas stay in your purse.`);
  }
  function chooseLootItem(sourceInstanceId: string) {
    if (phaseRef.current !== 'loot' || !pendingLootId || progressRef.current.claimedLoot.includes(pendingLootId)) return;
    const encounter = floorEncounters.find(candidate => candidate.id === pendingLootId);
    const option = encounter && enemyLootOptions(encounter).find(candidate => candidate.sourceInstanceId === sourceInstanceId);
    if (!option) return;
    setLootSelection(sourceInstanceId); setRearrangingLootPack(false); setLootRotation(0); setLootHoverCell(undefined); select('');
    announce(`${option.definition.name} selected. Choose a pack tile to place it.`);
  }
  function dropLootItem(sourceInstanceId: string,cell: Cell) {
    if (!activeLootDragId.current || activeLootDragId.current !== sourceInstanceId) return;
    activeLootDragId.current = undefined;
    suppressLootDragClick.current = false;
    setDraggingLootId(undefined); setDragLootHoverCell(undefined);
    if (cancelledLootDrag.current || phaseRef.current !== 'loot' || !pendingLootId) return;
    const encounter = floorEncounters.find(candidate => candidate.id === pendingLootId);
    const option = encounter && enemyLootOptions(encounter).find(candidate => candidate.sourceInstanceId === sourceInstanceId);
    if (!option) return;
    // Tray drags preview the option's canonical orientation (0), so commit
    // the same rotation even if a separate click-placement was rotated.
    const placement = placeEnemyLoot(progressRef.current,boardRef.current,pendingLootId,sourceInstanceId,cell,0);
    if (!placement.ok) { chooseLootItem(sourceInstanceId); announce(`${placement.diagnostic} The loot remains available.`); return; }
    boardRef.current = placement.board; setBoard(placement.board);
    finishLootChoice(placement.progress,`${option.definition.name} placed. Guaranteed currency was collected separately.`);
  }
  function beginPackDrag(instanceId: string) {
    activePackDragId.current = instanceId;
    setDraggingPackId(instanceId); setPackHoverCell(undefined); select(instanceId);
    if (phaseRef.current === 'loot') setRearrangingLootPack(true);
  }
  function endPackDrag(instanceId: string) {
    if (activePackDragId.current !== instanceId) return;
    activePackDragId.current = undefined;
    setDraggingPackId(undefined); setPackHoverCell(undefined);
    if (selected === instanceId) select('');
  }
  function dropPackItem(sourceInstanceId: string,cell: Cell) {
    if (!activePackDragId.current || activePackDragId.current !== sourceInstanceId) return;
    activePackDragId.current = undefined;
    setDraggingPackId(undefined); setPackHoverCell(undefined); select('');
    if (!editable) return;
    const result = applyCommand(boardRef.current,{type:'Move',instanceId:sourceInstanceId,anchor:cell},floorContent.inventoryRegistry,floorContent.inventoryRules);
    if (!result.ok) { announce(result.diagnostic); return; }
    boardRef.current = result.state; setBoard(result.state);
    announce('Pack rearranged.');
  }
  function hoverLootDrop(cell: Cell | undefined) { setDragLootHoverCell(cell); }
  function endLootDrag(instanceId: string) {
    if (activeLootDragId.current !== instanceId) return;
    activeLootDragId.current = undefined;
    setDraggingLootId(current => current === instanceId ? undefined : current);
    setDragLootHoverCell(undefined);
    cancelledLootDrag.current = false;
  }
  function returnToLootChoices() {
    if (phaseRef.current !== 'loot') return;
    setLootSelection(undefined); setRearrangingLootPack(false); setLootRotation(0); setLootHoverCell(undefined); select('');
    announce('Choose one item from the enemy pack.');
  }
  function rotateLootItem() {
    if (phaseRef.current !== 'loot' || !placingLoot) return;
    setLootRotation(value => ((value + 1) % 4) as Rotation);
  }
  function parkSelectedItem() {
    if (phaseRef.current !== 'loot' || !selected || boardRef.current.stagingIds.includes(selected)) return;
    const placement = boardRef.current.placements.find(candidate => candidate.instanceId === selected);
    if (!placement) return;
    const result = applyCommand(boardRef.current,{type:'Board-to-Staging',instanceId:selected},floorContent.inventoryRegistry,floorContent.inventoryRules);
    if (!result.ok) { announce(result.diagnostic); return; }
    stagedPlacements.current.set(selected,{anchor:placement.anchor,rotation:placement.rotation});
    boardRef.current = result.state; setBoard(result.state);
    select('');
    announce('Item moved to inactive staging. Your enemy loot remains available.');
  }
  function restoreStagedAt(instanceId: string, cell: Cell): boolean {
    const parked = stagedPlacements.current.get(instanceId) ?? {anchor:cell,rotation:0 as Rotation};
    const restored = applyCommand(boardRef.current,{type:'Staging-to-Board',instanceId,anchor:cell,rotation:parked.rotation},floorContent.inventoryRegistry,floorContent.inventoryRules);
    if (!restored.ok) { announce(restored.diagnostic); return false; }
    stagedPlacements.current.delete(instanceId);
    boardRef.current = restored.state; setBoard(restored.state); select('');
    announce(phaseRef.current === 'loot' ? 'Item returned from staging. Any selected enemy loot is still waiting.' : 'Item returned from staging.');
    return true;
  }
  function chooseStartKit(id: string) {
    if (phaseRef.current !== 'start-kit') return;
    const kit = getHeroStartKits(heroId).find(candidate => candidate.id === id);
    if (!kit) return;
    try {
      const startBoard = createFloorStartBoard(kit.id, heroId);
      boardRef.current = startBoard;
      setBoard(startBoard);
    } catch (error) { announce(error instanceof Error ? error.message : String(error)); return; }
    setStartKitId(kit.id);
    changePhase('explore');
    const itemName = kit.item ? floorContent.inventoryRegistry.get(kit.item.definitionId)?.name : undefined;
    announce(itemName ? `${itemName} ready. Choose your passage.` : 'Challenge start chosen. Choose your passage.');
  }
  function chooseHero(id: ExpeditionHeroId) {
    if (phaseRef.current !== 'hero-select') return;
    const hero = expeditionHeroes.find(candidate => candidate.id === id);
    if (!hero) return;
    const initialHeroProgress = createHeroProgress(id);
    setHeroId(id);
    updateHeroProgress(initialHeroProgress);
    setHp(expeditionMaxHpMilli(initialHeroProgress));
    setXpFeedback(undefined);
    setStartKitId(id);
    const startBoard = id === 'hoplite' ? initialFloorBoard : createHeroStartBoard(id);
    boardRef.current = startBoard;
    setBoard(startBoard);
    changePhase('start-kit');
    announce(`${hero.name} selected. Choose an optional floor kit.`);
  }
  function choose(cell: Cell,id?: string) {
    const currentPhase = phaseRef.current;
    if (!['explore','loot','shop'].includes(currentPhase)) return;
    if (currentPhase === 'loot' && pendingLootId) {
      if (placingLoot) {
        const encounter = floorEncounters.find(candidate => candidate.id === pendingLootId);
        const option = encounter && lootSelection && enemyLootOptions(encounter).find(candidate => candidate.sourceInstanceId === lootSelection);
        if (!option) return;
        const placement = placeEnemyLoot(progressRef.current,boardRef.current,pendingLootId,option.sourceInstanceId,cell,lootRotation);
        if (!placement.ok) { announce(`${placement.diagnostic} The item is still selected.`); return; }
        boardRef.current = placement.board; setBoard(placement.board);
        finishLootChoice(placement.progress,`${option.definition.name} placed. Guaranteed currency was collected separately.`);
        return;
      }
      const selectedStaged = boardRef.current.stagingIds.includes(selected);
      if (id) {
        if (selected !== id) { select(id); tell(''); }
        else { select(''); tell(''); }
        return;
      }
      if (selectedStaged) {
        restoreStagedAt(selected,cell);
        return;
      }
      if (selected) {
        if (command({type:'Move',instanceId:selected,anchor:cell})) { select(''); tell('Pack rearranged. Enemy loot remains available.'); }
        return;
      }
      return;
    }
    if (selected && boardRef.current.stagingIds.includes(selected)) {
      if (id) { select(id); tell(''); return; }
      restoreStagedAt(selected,cell);
      return;
    }
    if (id && selected !== id) {
      select(id);
      tell('');
    } else if (!selected) {
      select(id ?? '');
      if (id) tell('');
    } else if (command({type:'Move',instanceId:selected,anchor:cell})) { select(''); tell(''); }
  }
  function clearSettledCombatCue() {
    if (settledCueTimer.current !== undefined) window.clearTimeout(settledCueTimer.current);
    settledCueTimer.current = undefined;
    setSettledCombatCue(undefined);
  }
  function startBattle(enemyId: string, attempt: number) {
    stopHold();
    clearSettledCombatCue();
    battleSettled.current = false;
    updateProgress({ ...progressRef.current, checkpoint: positionRef.current });
    preBattleHp.current = Math.max(1,Math.min(expeditionMaxHpMilli(heroProgressRef.current),hp));
    currentBattleId.current = `${enemyId}:${++battleSequence.current}`;
    setCurrentEnemyId(enemyId);
    try {
      const result = simulateFloorEncounter(boardRef.current,preBattleHp.current,enemyId,attempt,heroId,heroProgressRef.current,progressRef.current);
      setBattle(result); setElapsed(0); select(''); changePhase('battle');
    } catch (error) {
      setHp(preBattleHp.current); setBattle(undefined); setElapsed(0); select(''); changePhase('battle-problem');
      announce(`Simulator stopped: ${error instanceof Error ? error.message : String(error)}. No result was recorded.`);
    }
  }
  function fight() {
    if (phaseRef.current !== 'explore' || !nextEnemy) return;
    startBattle(nextEnemy.id,retryCounts.current.get(nextEnemy.id) ?? 0);
  }
  function passLostEncounter() {
    if (phaseRef.current !== 'explore' || !nextEnemy) return;
    const previous = progressRef.current;
    const passed = bypassEncounter(previous,nextEnemy.id);
    if (passed === previous) return;
    updateProgress(passed);
    announce("Ariadne leads you past. No spoils, no second Thread spent.");
  }
  function retryBattle() {
    if (phaseRef.current !== 'battle-problem' || !currentEnemyId) return;
    const attempt = (retryCounts.current.get(currentEnemyId) ?? 0) + 1;
    retryCounts.current.set(currentEnemyId,attempt);
    startBattle(currentEnemyId,attempt);
  }
  function openForge() {
    if (phaseRef.current !== 'explore' || !atForge) return;
    clearSettledCombatCue(); stopHold(); select(''); changePhase('forge'); tell('');
  }
  function fuseForgeChoice(choice: ForgeChoice) {
    if (phaseRef.current !== 'forge' || !atForge) return;
    const fused = fuseAtForge(boardRef.current,choice.keepId,choice.consumeId);
    if (!fused.ok) { tell(fused.diagnostic); return; }
    boardRef.current = fused.state;
    setBoard(fused.state);
    stagedPlacements.current.delete(choice.consumeId);
    select('');
    tell(`${floorContent.inventoryRegistry.get(choice.definitionId)?.name ?? 'Item'} upgraded to ${tierLabel(choice.outputTier)}.`);
  }
  function openCharon() {
    if (phaseRef.current !== 'explore' || !nearCharon) return;
    clearSettledCombatCue(); stopHold(); select(''); changePhase('shop'); tell('Charon offers fixed wares for this run.');
  }
  function buyCharon(offerId: string) {
    if (phaseRef.current !== 'shop') return;
    const purchase = purchaseCharonOffer(progressRef.current,boardRef.current,offerId);
    if (!purchase.ok) {
      const reasons = {
        'already-purchased':'This offer has already been bought.',
        'insufficient-drachmas':'Not enough Drachmas for this offer.',
        'no-room':'Make room in your pack before buying.',
        'offer-closed':'Clear one route encounter before trading.',
      };
      announce(reasons[purchase.reason]);
      return;
    }
    boardRef.current = purchase.board; setBoard(purchase.board); updateProgress(purchase.progress);
    const offer=charonOffers.find(entry=>entry.id===offerId)!; select(offer.item.instanceId); announce(`${offer.name} added to your pack.`);
  }
  function collectCache() {
    const cache = activeCache ?? standingCache;
    if (!cache || phaseRef.current !== 'explore') return;
    const nextProgress = collectFloorCache(progressRef.current,cache.id);
    if (nextProgress === progressRef.current) return;
    updateProgress(nextProgress); setActiveCacheId(undefined); tell(`+${cache.id === 'south-cache' ? 16 : 8} Drachmas collected.`);
  }
  function finishAtExit() {
    if (phaseRef.current !== 'explore' || !exitInReach || !progressRef.current.cleared.includes('floor-guardian')) return;
    updateProgress(finishFloor(progressRef.current)); changePhase('complete'); setBattle(undefined); select('');
  }
  function interact() {
    if (phaseRef.current !== 'explore') return;
    if (activeCache || standingCache) { collectCache(); return; }
    if (nearCharon) { openCharon(); return; }
    if (exitInReach && progressRef.current.cleared.includes('floor-guardian')) { finishAtExit(); return; }
  }
  function returnFromBattleProblem() {
    setBattle(undefined); setCurrentEnemyId(undefined); changePhase('explore'); announce('No result was recorded. Adjust the build or try again.');
  }
  function focusPack() {
    const target = root.current?.querySelector<HTMLButtonElement>('.play-pack .play-board button:not([data-item-id])') ??
      root.current?.querySelector<HTMLButtonElement>('.play-pack .play-board button');
    target?.focus();
  }

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      const game = root.current;
      const withinGame = Boolean(game && (game.contains(document.activeElement) || game.matches(':hover')));
      const internalDragActive = Boolean(activePackDragId.current || activeLootDragId.current);
      if ((!withinGame && !internalDragActive) || isFormTarget(event.target) || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (event.key === 'Escape' && (selected || lootSelection || internalDragActive)) {
        event.preventDefault(); select('');
        if (activeLootDragId.current || draggingLootId) cancelledLootDrag.current = true;
        activePackDragId.current = undefined; activeLootDragId.current = undefined;
        setDraggingPackId(undefined); setPackHoverCell(undefined); setDraggingLootId(undefined); setDragLootHoverCell(undefined);
        if (phaseRef.current === 'loot' && (lootSelection || draggingLootId)) { setLootSelection(undefined); setRearrangingLootPack(false); setLootHoverCell(undefined); announce('Drag cancelled. Enemy loot remains available.'); }
        else announce('Drag cancelled. Your pack is unchanged.');
        return;
      }
      const motion = keys[event.key];
      if (motion && phaseRef.current === 'explore') {
        event.preventDefault();
        if (!event.repeat) beginHold(motion,event.key);
        return;
      }
      if (event.key.toLowerCase() === 'r' && event.key.length === 1 && editable) {
        if (placingLoot) { event.preventDefault(); rotateLootItem(); return; }
        const focused = document.activeElement instanceof HTMLElement
          ? document.activeElement.closest<HTMLElement>('.play-pack .play-board [data-item-id], .play-staging [data-staged-item-id]')?.dataset.itemId ??
            document.activeElement.closest<HTMLElement>('.play-staging [data-staged-item-id]')?.dataset.stagedItemId : undefined;
        const target = focused || hoveredRef.current;
        if (target) { event.preventDefault(); rotateItem(target); }
      }
      if (event.key.toLowerCase() === 'e' && event.key.length === 1 && (phaseRef.current === 'explore' || phaseRef.current === 'shop')) {
        if (phaseRef.current === 'shop') { changePhase('explore'); tell(''); }
        else interact();
      }
    };
    const release = (event: KeyboardEvent) => { if (hold.current?.key === event.key) stopHold(); };
    const releaseAll = () => stopHold();
    window.addEventListener('keydown',listener);
    window.addEventListener('keyup',release);
    window.addEventListener('blur',releaseAll);
    return () => { window.removeEventListener('keydown',listener); window.removeEventListener('keyup',release); window.removeEventListener('blur',releaseAll); };
  });
  useEffect(() => { if (phase !== 'explore') stopHold(); },[phase]);
  useEffect(() => { window.dispatchEvent(new Event('motm:item-info-close-all')); },[phase,compactView]);
  useEffect(() => {
    if (phase !== 'loot') return;
    const focusAtSchedule = document.activeElement;
    const frame = window.requestAnimationFrame(() => {
      const focusedNow = document.activeElement;
      if (focusedNow !== focusAtSchedule && focusedNow !== document.body) return;
      lootHeading.current?.focus({preventScroll:true});
    });
    return () => window.cancelAnimationFrame(frame);
  },[phase,lootSelection]);
  useEffect(() => () => {
    stopHold();
    if (defeatTimer.current !== undefined) window.clearTimeout(defeatTimer.current);
    if (settledCueTimer.current !== undefined) window.clearTimeout(settledCueTimer.current);
    if (xpFeedbackTimer.current !== undefined) window.clearTimeout(xpFeedbackTimer.current);
  },[]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => tell(''),2800);
    return () => window.clearTimeout(timer);
  },[message]);
  useEffect(() => {
    if (phase !== 'battle' || !battle) return;
    const started = performance.now();
    const timer = window.setInterval(() => {
      if (battleSettled.current) return;
      // Replay the resolved battle at real time so hits and cooldowns are readable.
      // Only the presentation cursor changes; the precomputed timeline is untouched.
      const time = Math.min(battle.durationMs,performance.now() - started);
      setElapsed(time);
      if (time < battle.durationMs) return;
      window.clearInterval(timer);
      battleSettled.current = true;
      const winner = battle.outcome.type === 'victory' ? battle.outcome.winnerId : undefined;
      const enemyId = currentEnemyId;
      const loserId = winner === heroId ? enemyId : winner ? heroId : undefined;
      const loserHp = loserId ? battle.finalStates.find(actor => actor.combatantId === loserId)?.hpMilli : undefined;
      const finalCue = deriveTerminalCombatVfx(battle.events,winner,loserId,loserHp);
      if (winner && enemyId && finalCue) {
        if (settledCueTimer.current !== undefined) window.clearTimeout(settledCueTimer.current);
        setSettledCombatCue({encounterId:enemyId,cue:finalCue});
        const eventId = finalCue.event.eventId;
        settledCueTimer.current = window.setTimeout(() => {
          setSettledCombatCue(current => current?.cue.event.eventId === eventId ? undefined : current);
          settledCueTimer.current = undefined;
        },900);
      }
      const combatHp = battle.finalStates.find(actor => actor.combatantId === heroId)?.hpMilli ?? 0;
      const enemyHp = enemyId ? battle.finalStates.find(actor => actor.combatantId === enemyId)?.hpMilli ?? 0 : 0;
      const adjudication = battle.outcome.type === 'victory'
        ? battle.outcome.reason === 'minotaur-relative-hp'
          ? 'Minotaur adjudication after mutual knockout: both fighters reached 0 HP; the side with more relative HP immediately before the batch wins.'
          : battle.outcome.reason === 'minotaur-seed-tiebreak'
            ? 'Minotaur adjudication after mutual knockout: both fighters reached 0 HP; the battle seed decides the exact tie.'
            : ''
        : '';
      if (battle.outcome.type === 'simulationError' || battle.outcome.type === 'draw' || battle.outcome.type === 'timeout') {
        setHp(Math.max(1,Math.min(expeditionMaxHpMilli(heroProgressRef.current),preBattleHp.current))); changePhase('battle-problem');
        tell(battle.outcome.type === 'simulationError' ? `Simulator stopped: ${battle.outcome.diagnostic}` : 'The battle ended without a winner; no Thread node was spent.');
        return;
      }
      const xpAward = awardResolvedBattleXp(heroProgressRef.current,currentBattleId.current,battle.outcome);
      if (xpAward.status === 'awarded') {
        updateHeroProgress(xpAward.progress);
        setXpFeedback({battleId:currentBattleId.current,xp:xpAward.awardedXp,levelsGained:xpAward.levelsGained});
        if (xpFeedbackTimer.current !== undefined) window.clearTimeout(xpFeedbackTimer.current);
        const awardedBattleId = currentBattleId.current;
        xpFeedbackTimer.current = window.setTimeout(() => {
          setXpFeedback(current => current?.battleId === awardedBattleId ? undefined : current);
          xpFeedbackTimer.current = undefined;
        },5_000);
      }
      const resolvedHeroProgress = xpAward.progress;
      const resolvedMaxHp = expeditionMaxHpMilli(resolvedHeroProgress);
      const xpSummary = xpAward.status === 'awarded'
        ? ` · +${xpAward.awardedXp} XP${xpAward.levelsGained ? ` · Level ${resolvedHeroProgress.level}!` : ''}`
        : '';
      if (winner === heroId && enemyId) {
        setHp(resolvedMaxHp);
        const defeated = floorEncounters.find(candidate => candidate.id === enemyId);
        if (defeated) updateProgress(recordEncounterVictory(progressRef.current,defeated));
        const lootOptions = defeated ? enemyLootOptions(defeated) : [];
        if (defeated && lootOptions.length > 0) {
          setPendingLootId(enemyId); setLootSelection(undefined); setRearrangingLootPack(false); setLootRotation(0); select(''); changePhase('loot');
          tell(`Victory${xpSummary} · +${defeated.rewardDrachmas} guaranteed Drachmas. Choose one item from the enemy pack.${adjudication ? ` ${adjudication}` : ''}`);
        } else {
          if (defeated) updateProgress(resolveEncounterLoot(progressRef.current,defeated.id));
          setCurrentEnemyId(undefined); setBattle(undefined); changePhase('explore');
          tell(`${enemyId === 'floor-guardian' ? `The Bronze Gatekeeper falls${xpSummary}. The floor exit is open.` : `Victory${xpSummary} · +${defeated?.rewardDrachmas ?? 0} Drachmas. Full HP restored.`}${adjudication ? ` ${adjudication}` : ''}`);
        }
      } else if (winner === enemyId && currentEnemy) {
        setHp(Math.max(0,Math.min(resolvedMaxHp,combatHp)));
        const loss = recordEncounterDefeat(progressRef.current,currentEnemy,battle);
        updateProgress(loss.progress);
        setBattle(undefined); setCurrentEnemyId(undefined);
        if (loss.ended) {
          changePhase('gameover');
          tell(`Ariadne’s Thread is gone. This run has ended${xpSummary}.${adjudication ? ` ${adjudication}` : ''}`);
        } else {
          changePhase('defeat');
          tell(`Defeat${xpSummary} · one Thread node lost. Returning to the last safe point with ${loss.progress.threads} left.${adjudication ? ` ${adjudication}` : ''}`);
          defeatTimer.current = window.setTimeout(() => {
            positionRef.current = progressRef.current.checkpoint;
            setPosition(progressRef.current.checkpoint);
            setTeleportToken(token => token + 1);
            setHp(expeditionMaxHpMilli(heroProgressRef.current)); setBattle(undefined); setCurrentEnemyId(undefined); setActiveCacheId(undefined);
            changePhase('explore');
            tell(currentEnemy.route === 'guardian' ? 'Full HP restored. The Gatekeeper keeps its wounds.' : 'Full HP restored. Retry or let Ariadne guide you past.');
          },1000);
        }
      }
      if (winner !== heroId && battle.outcome.type === 'victory') {
        const targetHp = battle.finalStates.find(actor => actor.combatantId === heroId)?.hpMilli ?? 0;
        setHp(Math.max(0,Math.min(resolvedMaxHp,targetHp)));
      }
      if (winner === heroId && currentEnemyId) {
        const endedEncounter = floorEncounters.find(candidate => candidate.id === currentEnemyId);
        if (endedEncounter?.id === 'floor-guardian') setHp(resolvedMaxHp);
      }
      if (winner && enemyHp > 0 && winner === heroId) {
        // R2B may report a terminal batch before a display projection reaches zero; the board state remains authoritative.
      }
    },60);
    return () => window.clearInterval(timer);
  },[phase,battle,currentEnemyId,heroId]);
  function useFightCell(cell: Cell,id?: string) {
    choose(cell,id);
  }

  const events = battle?.events.filter(event => event.timeMs <= elapsed) ?? [];
  const minotaurCue = phase === 'battle' ? deriveMinotaurHudCue(events) : undefined;
  function liveHp(id: string, start: number) {
    if (progress.cleared.includes(id)) return 0;
    if ((phase === 'defeat' || phase === 'gameover' || phase === 'battle-problem') && battle) return battle.finalStates.find(actor => actor.combatantId === id)?.hpMilli ?? start;
    const hits = events.filter(event => event.targetCombatantId === id && typeof event.data.hpAfterBatchMilli === 'number');
    return phase === 'battle' && hits.length ? Number(hits[hits.length - 1].data.hpAfterBatchMilli) : start;
  }
  const acts = events.filter(event => event.type === 'activation').slice(-3);
  const heroActivation = [...events].reverse().find(event => event.type === 'activation' && event.source && 'combatantId' in event.source && event.source.combatantId === heroId)?.source;
  const heroCombatCues = phase === 'battle' && battle ? deriveItemCombatCues(events,heroId,elapsed) : new Map();
  const enemyCombatCues = phase === 'battle' && battle && currentEnemyId ? deriveItemCombatCues(events,currentEnemyId,elapsed) : new Map();
  const heroCombatResources = phase === 'battle' ? deriveCombatResources(events,heroId) : undefined;
  const enemyCombatResources = phase === 'battle' && currentEnemyId ? deriveCombatResources(events,currentEnemyId) : undefined;
  const liveVfx = phase === 'battle'
    ? latestCombatVfxPerTarget(deriveCombatVfx(events).filter(cue => elapsed - cue.event.timeMs <= 2_250))
    : [];
  const worldVfx = latestCombatVfxPerTarget([...liveVfx,...(settledCombatCue ? [settledCombatCue.cue] : [])]);
  const damageCues = new Map(deriveCombatVfx(events).map(cue => [cue.event.eventId,cue]));
  const cues = events.flatMap(event => {
    const text = event.type === 'damage' ? damageCues.get(event.eventId)?.label : cueText(event);
    return text ? [{event,text}] : [];
  }).slice(-3);
  const selectedPlacement = board.placements.find(placement => placement.instanceId === selected);
  const heroHp = formatMilli(phase === 'battle' ? Math.max(0,liveHp(heroId,hp)) : hp);
  const heroCritChance = `${(heroDerivedStats.criticalChanceBps / 100).toFixed(heroDerivedStats.criticalChanceBps % 100 ? 1 : 0)}%`;
  const critBaseMultiplier = (floorContent.ruleset.criticalStrikes?.baseDamageMultiplierBps ?? 10_000) / 100;
  const critBonus = heroDerivedStats.criticalDamageBonusMilli;
  const critDamageLabel = `${critBaseMultiplier}%${critBonus > 0 ? ` + ${formatMilli(critBonus)}` : ''}`;
  const hpTooltip = `${selectedHero.name} · ${heroHp} / ${formatMilli(heroMaxHp)} HP\nLevel ${heroProgress.level} · ${heroProgress.xpIntoLevel}/${nextLevelXp} XP to next\nSTR ${heroProgress.attributes.strength} · +${formatMilli(heroDerivedStats.meleeDamageBonusMilli)} melee / +${formatMilli(heroDerivedStats.criticalDamageBonusMilli)} critical damage\nDEX ${heroProgress.attributes.dexterity} · +${formatMilli(heroDerivedStats.rangedDamageBonusMilli)} ranged / ${heroCritChance} critical chance\nINT ${heroProgress.attributes.intelligence} · +${formatMilli(heroDerivedStats.spellDamageBonusMilli)} spell damage / ${formatMilli(heroDerivedStats.maxManaMilli ?? 0)} max Mana\nVIT ${heroProgress.attributes.vitality} · ${formatMilli(heroDerivedStats.maxHpMilli)} max HP / ${formatMilli(heroDerivedStats.maxStaminaMilli)} max Stamina`;
  const dropEncounter = pendingLootId ? floorEncounters.find(candidate => candidate.id === pendingLootId) : undefined;
  const lootOptions = dropEncounter ? enemyLootOptions(dropEncounter) : [];
  const chosenLoot = lootOptions.find(option => option.sourceInstanceId === lootSelection);

  const lootPreviewResult = placingLoot && chosenLoot && lootHoverCell
    ? applyCommand(board,{type:'Place',instance:chosenLoot.instance,anchor:lootHoverCell,rotation:lootRotation},floorContent.inventoryRegistry,floorContent.inventoryRules)
    : undefined;
  const lootPreview = placingLoot && chosenLoot && lootHoverCell ? {
    instance:chosenLoot.instance,definition:chosenLoot.definition,anchor:lootHoverCell,rotation:lootRotation,valid:Boolean(lootPreviewResult?.ok),kind:'loot' as const,
  } : undefined;
  const draggedLootOption = lootOptions.find(option => option.sourceInstanceId === draggingLootId);
  const draggedLootResult = draggedLootOption && dragLootHoverCell
    ? applyCommand(board,{type:'Place',instance:draggedLootOption.instance,anchor:dragLootHoverCell,rotation:0},floorContent.inventoryRegistry,floorContent.inventoryRules)
    : undefined;
  const draggedLootPreview = draggedLootOption && dragLootHoverCell ? {
    instance:draggedLootOption.instance,definition:draggedLootOption.definition,anchor:dragLootHoverCell,rotation:0 as Rotation,valid:Boolean(draggedLootResult?.ok),kind:'drag' as const,
  } : undefined;
  const draggedPackView = draggingPackId ? makeInventoryBoardView(board,floorContent.inventoryRegistry).items.find(item => item.instance.instanceId === draggingPackId) : undefined;
  const draggedPackResult = draggedPackView && packHoverCell
    ? applyCommand(board,{type:'Move',instanceId:draggingPackId!,anchor:packHoverCell},floorContent.inventoryRegistry,floorContent.inventoryRules)
    : undefined;
  const draggedPackPreview = draggedPackView && packHoverCell ? {
    instance:draggedPackView.instance,definition:draggedPackView.definition,anchor:packHoverCell,rotation:draggedPackView.placement.rotation,valid:Boolean(draggedPackResult?.ok),kind:'drag' as const,
  } : undefined;
  const activePreview = lootPreview ?? draggedLootPreview ?? draggedPackPreview;
  const stagedItems = board.stagingIds.flatMap(instanceId => {
    const instance = board.instances.find(item => item.instanceId === instanceId);
    const definition = instance ? floorContent.inventoryRegistry.get(instance.definitionId) : undefined;
    return instance && definition ? [{instance,definition}] : [];
  });
  const enemyReserveItems = panelEnemy?.inventory.stagingIds.flatMap(instanceId => {
    const instance = panelEnemy.inventory.instances.find(item => item.instanceId === instanceId);
    const definition = instance ? floorContent.inventoryRegistry.get(instance.definitionId) : undefined;
    return instance && definition ? [{instance,definition,lootable:panelEnemy.lootableInstanceIds.includes(instanceId)}] : [];
  }) ?? [];
  const opponentArt = panelEnemy && getEnemyVisualPath(panelEnemy.sprite);
  const targetHp = panelEnemy ? progress.cleared.includes(panelEnemy.id) ? 0 : liveHp(panelEnemy.id,encounterStartingHp(panelEnemy,progress)) : undefined;
  const fightVisible = phase === 'explore' && Boolean(nextEnemy);
  const merchantVisible = phase === 'explore' && nearCharon;
  const cacheVisible = phase === 'explore' && Boolean(activeCache || standingCache);
  const exitVisible = phase === 'explore' && exitInReach;
  const routeVisible = phase === 'explore' && atFork;
  const contextVisible = (phase !== 'explore' && phase !== 'loot') || fightVisible || merchantVisible || cacheVisible || exitVisible || routeVisible || (phase === 'explore' && atForge);
  const northEncounter = floorEncounters.find(candidate => candidate.id === 'north-raider');
  const northLoot = northEncounter ? enemyLootOptions(northEncounter).find(option => option.definition.id === 'bronze_xiphos') : undefined;
  const northLootLabel = northLoot ? `${tierLabel(northLoot.instance.tier)} ${northLoot.definition.name}` : 'enemy gear';
  const southEncounter = floorEncounters.find(candidate => candidate.id === 'south-gateward');
  const southLoot = southEncounter ? enemyLootOptions(southEncounter) : [];
  const southLootLabel = southLoot.map(option => option.definition.name).join(' or ') || 'enemy gear';

  return <main className="play01 play04" style={{'--expedition-frame': `url("${asset('assets/maze/ui/bronze-plaque.png')}")`} as React.CSSProperties} ref={root} tabIndex={-1} onClickCapture={event => {
    const pointerId = (event.nativeEvent as PointerEvent).pointerId;
    if (motionPointer.current !== undefined && pointerId === motionPointer.current) {
      motionPointer.current = undefined;
      if (!(event.target instanceof Element) || !event.target.closest('[data-motion]')) { event.preventDefault(); event.stopPropagation(); }
    }
  }} data-floor-phase={phase} data-route-choice={routeVisible ? progress.firstRoute ? "locked" : "pending" : undefined} data-start-gear={startKitId}
    data-loot-placement={phase === 'loot' && Boolean(lootSelection) ? 'true' : undefined} data-teleport-token={teleportToken} data-combat-time={phase === 'battle' ? elapsed : undefined}
    data-hero-id={heroId} data-hero-level={heroProgress.level} data-hero-xp={heroProgress.xpIntoLevel} data-hero-xp-next={nextLevelXp}
    data-hero-attributes={`${heroProgress.attributes.strength},${heroProgress.attributes.dexterity},${heroProgress.attributes.intelligence},${heroProgress.attributes.vitality}`}
    data-hero-current-hp={phase === 'battle' ? Math.max(0,liveHp(heroId,hp)) : hp}
    data-hero-max-hp={heroMaxHp} data-hero-max-stamina={heroDerivedStats.maxStaminaMilli} data-hero-max-mana={heroDerivedStats.maxManaMilli}
    data-hero-melee-bonus={heroDerivedStats.meleeDamageBonusMilli} data-hero-ranged-bonus={heroDerivedStats.rangedDamageBonusMilli} data-hero-spell-bonus={heroDerivedStats.spellDamageBonusMilli}
    data-hero-critical-chance-bps={heroDerivedStats.criticalChanceBps} data-hero-critical-damage-bonus={heroDerivedStats.criticalDamageBonusMilli}
    data-last-xp-award={xpFeedback?.xp} data-last-level-gain={xpFeedback?.levelsGained || undefined}
    data-hero-activation={heroActivation && 'definitionId' in heroActivation ? heroActivation.definitionId : undefined} data-checkpoint={`${progress.checkpoint.x},${progress.checkpoint.y}`} data-drachmas={progress.drachmas} data-threads={progress.threads}
    data-cleared={progress.cleared.join(',')} data-passed={progress.bypassedEncounters.join(',')} data-claimed={progress.claimedLoot.join(',')} data-collected={progress.collected.join(',')} data-purchases={progress.purchases.join(',')}>
    <header className="play04-header">
      <div><small>FLOOR 1 / PALACE FOUNDATIONS</small><h1>The Gatekeeper’s Floor</h1><p>Ariadne’s Thread · reach Charon, then break the seal.</p></div>
      <div className="play04-header-actions">
        <div className="thread-track" role="img" aria-label={`Ariadne’s Thread · ${progress.threads} of 5 attempts remain`}>
          <span className="thread-track-label">THREAD</span>
          {Array.from({length:5},(_,index) => <span className={`thread-node${index < progress.threads ? ' available' : ' spent'}`} key={index} aria-hidden="true">{index < progress.threads ? '◇' : '·'}</span>)}
          <strong>{progress.threads}/5</strong>
        </div>
        <button onClick={onExit}>Main menu</button>
      </div>
    </header>
    <nav className="play-compact-nav" aria-label="Expedition views">{(phase === 'battle' ? (['world','pack','enemy-build','enemy'] as const) : (['world','pack','enemy'] as const)).map(view => <button type="button" key={view} aria-pressed={compactView === view} onClick={() => setCompactView(view)}>{view === 'world' ? 'World' : view === 'pack' ? 'Pack' : view === 'enemy-build' ? 'Enemy build' : 'Enemy & map'}</button>)}</nav>
    {phase === 'hero-select' && <section className="play-hero-select" aria-labelledby="play-hero-select-title">
      <div className="play-hero-select-heading"><small>CHOOSE YOUR HERO</small><h2 id="play-hero-select-title">Choose a starting build</h2></div>
      <div className="play-hero-choice-grid">{expeditionHeroes.map(hero => <article className="play-hero-choice" key={hero.id} data-hero-choice-card={hero.id}>
        <div className="play-hero-choice-main"><img className="play-hero-choice-portrait" src={asset(hero.portrait)} alt={`${hero.name} portrait`} draggable={false}/>
          <div><h3>{hero.name}</h3><p>{hero.role}</p></div></div>
        <div className="play-hero-starter-items" aria-label={`${hero.name} starting equipment`}>
          {hero.starterItems.map((item,index) => { const definition=floorContent.inventoryRegistry.get(item.definitionId); if(!definition)return null; const instance={instanceId:`preview-${hero.id}-${index+1}`,definitionId:item.definitionId,tier:item.tier}; const art=itemBoardArtworkPath(definition.iconAssetId??definition.id); const previewStats=deriveExpeditionStats(createHeroProgress(hero.id),floorContent.ruleset); return <ItemInfoPeek key={instance.instanceId} definition={definition} instance={instance} attackDamageBonusMilli={damageBonusForItem(definition.id,item.tier,previewStats)} className="play-hero-starter-peek"><div className="play-hero-starter-item" data-start-hero-item={definition.id}>
            {art?<img src={asset(art)} alt="" draggable={false}/>:<span aria-hidden="true">◇</span>}<span>{definition.name} · T{item.tier}</span>
          </div></ItemInfoPeek>; })}
        </div>
        <button type="button" className="play-hero-choice-button" data-hero-choice={hero.id} onClick={() => chooseHero(hero.id)}>Choose {hero.name}</button>
      </article>)}</div>
    </section>}
    <div className="play-layout" data-compact-view={compactView}>
      <aside className="play-pack">
        <img className="play-portrait" data-hero-portrait={heroId} src={asset(selectedHero.portrait)} alt={`${selectedHero.name} portrait`}/>
        <h2>{selectedHero.name}</h2>
        <button className={`play-hero-stats${heroDetails ? ' details-open' : ''}`} type="button" aria-label={hpTooltip}
          aria-pressed={heroDetails} data-tooltip={hpTooltip} data-tooltip-align="left" title={hpTooltip} onClick={() => setHeroDetails(open => !open)}>
          <span aria-hidden="true">♥</span> {heroHp} / {formatMilli(heroMaxHp)} HP <span className="play-progression-readout">· LV {heroProgress.level} · XP {heroProgress.xpIntoLevel}/{nextLevelXp}</span>
        </button>
        <section className="play-hero-attributes" aria-label="Hero attributes">
          <div className="play-hero-stat-block">
            <h3>Base Stats</h3>
            <dl className="play-hero-base-grid">
              <div><dt><abbr title="Strength">STR</abbr></dt><dd data-hero-stat="strength">{heroProgress.attributes.strength}</dd></div>
              <div><dt><abbr title="Dexterity">DEX</abbr></dt><dd data-hero-stat="dexterity">{heroProgress.attributes.dexterity}</dd></div>
              <div><dt><abbr title="Intelligence">INT</abbr></dt><dd data-hero-stat="intelligence">{heroProgress.attributes.intelligence}</dd></div>
              <div><dt><abbr title="Vitality">VIT</abbr></dt><dd data-hero-stat="vitality">{heroProgress.attributes.vitality}</dd></div>
            </dl>
          </div>
          <div className="play-hero-stat-block">
            <h3>Secondary Stats</h3>
            <dl className="play-hero-derived-grid">
              <div><dt>Melee</dt><dd data-hero-derived="melee">+{formatMilli(heroDerivedStats.meleeDamageBonusMilli)}</dd></div>
              <div><dt>Ranged</dt><dd data-hero-derived="ranged">+{formatMilli(heroDerivedStats.rangedDamageBonusMilli)}</dd></div>
              <div><dt>Spell</dt><dd data-hero-derived="spell">+{formatMilli(heroDerivedStats.spellDamageBonusMilli)}</dd></div>
              <div><dt>Crit chance</dt><dd data-hero-derived="crit-chance">{heroCritChance}</dd></div>
              <div><dt>Crit damage</dt><dd data-hero-derived="crit-damage">{critDamageLabel}</dd></div>
            </dl>
          </div>
        </section>
        {phase === 'battle' && <CombatResourceReadout state={heroCombatResources} combatantId={heroId} staminaRegen={floorContent.ruleset.staminaRegenerationPerSecondMilli} manaRegen={floorContent.ruleset.manaRegenerationPerSecondMilli ?? 0}/>}
        <hr/><h3>Your pack</h3>
        <Board state={board} selected={selected} combatCues={heroCombatCues} attackDamageBonuses={{melee:heroDerivedStats.meleeDamageBonusMilli,ranged:heroDerivedStats.rangedDamageBonusMilli,spell:heroDerivedStats.spellDamageBonusMilli}} preview={activePreview} onCell={editable ? useFightCell : undefined} onDragItem={editable ? beginPackDrag : undefined} onDragItemEnd={editable ? endPackDrag : undefined} onLootDragHover={hoverLootDrop} onDropPackItem={editable ? dropPackItem : undefined} onDropLoot={editable ? dropLootItem : undefined} onRotate={editable && !placingLoot ? rotateItem : undefined} onRotatePreview={placingLoot ? rotateLootItem : undefined} onItemHover={setHoveredItem} onCellHover={placingLoot ? setLootHoverCell : draggingPackId ? setPackHoverCell : undefined}/>
        {stagedItems.length > 0 && <section className="play-staging" aria-label="Staged items, inactive in combat">
          <div className="play-staging-heading"><strong>STAGING</strong><span>Inactive · tap an item, then a pack tile</span></div>
          <div className="play-staging-items">{stagedItems.map(({instance,definition}) => {
            const art = itemBoardArtworkPath(definition.iconAssetId ?? definition.id);
            return <ItemInfoPeek key={instance.instanceId} definition={definition} instance={instance} attackDamageBonusMilli={damageBonusForItem(definition.id,instance.tier)} className="play-staging-peek"><button type="button" data-staged-item-id={instance.instanceId}
              disabled={!editable || placingLoot} aria-pressed={selected === instance.instanceId} aria-label={`Return ${definition.name}, Tier ${instance.tier}, from staging to the pack`}
              onClick={() => { select(instance.instanceId); announce(`${definition.name} selected. Choose a pack tile to return it.`); }}>
              {art ? <img src={asset(art)} alt="" draggable={false}/> : <span aria-hidden="true">◇</span>}
              <span>{definition.name} · T{instance.tier}</span>
            </button></ItemInfoPeek>;
          })}</div>
        </section>}
        {editable && selected && <>
          <div className="play-selected-actions">
            <button className="play-touch-rotate" type="button" aria-label="Rotate selected item" onClick={() => rotateItem(selected)}>Rotate ↻</button>
            {phase === 'loot' && selectedPlacement && <button type="button" className="play-stage-selected" onClick={parkSelectedItem}>Park inactive</button>}
          </div>
        </>}
        {phase === 'battle' && <p className="play-lock">▣ Pack locked during battle</p>}
        {phase === 'shop' && <p className="play-pack-hint">Move or rotate gear before the next fight.</p>}
        {phase === 'loot' && <p className="play-pack-hint">Choose one enemy item. Make room in your pack if needed.</p>}
      </aside>
      <section className="play-center">
        <div className="play-scene">
          <World position={position} facing={facing} cleared={progress.cleared} bypassed={progress.bypassedEncounters} chosenRoute={progress.firstRoute} collected={progress.collected} teleportToken={teleportToken}
            animatedActorId={phase === 'battle' ? currentEnemyId : phase === 'explore' ? (nextEnemy?.id ?? (merchantVisible ? 'charon' : undefined)) : undefined}
            hitEventId={phase === 'battle' && currentEnemyId ? worldVfx.find(cue=>cue.event.targetCombatantId === currentEnemyId && Number(cue.event.data.effectiveHpDamageMilli) > 0)?.event.eventId : undefined}/>
          {minotaurCue && <div className={`play-minotaur-cue ${minotaurCue.phase}`} data-minotaur-phase={minotaurCue.phase}
            data-event-id={minotaurCue.eventId} data-event-time-ms={minotaurCue.eventTimeMs}
            data-pulse={minotaurCue.pulse} role="status" aria-live="polite" aria-atomic="true">
            <img className="play-minotaur-mark" src={asset('assets/maze/props/bull_relief.png')} alt="" draggable={false}/>
            <span className="play-minotaur-copy"><strong>{minotaurCue.phase === 'warning' ? 'MINOTAUR · WARNING' : minotaurCue.phase === 'appears' ? 'MINOTAUR · ARRIVES' : 'MINOTAUR · PRESSURE'}</strong>
              <small>{minotaurCue.phase === 'warning'
                ? `Intervention in ${Math.max(0,Math.ceil(((minotaurCue.appearsAtMs ?? elapsed) - elapsed) / 1000))}s`
                : minotaurCue.phase === 'appears'
                  ? 'The Labyrinth begins to press'
                  : `Pulse ${minotaurCue.pulse ?? 0} · ${formatMilli(minotaurCue.damageMilli ?? 0)} true damage each`}</small></span>
          </div>}
          {worldVfx.length > 0 && <div className="play-world-vfx" aria-hidden="true" data-vfx-count={worldVfx.length}>
            {worldVfx.map(({event,kind,asset:assetName,label,projectile}) => <div key={event.eventId}
              className={`play-world-vfx-cue ${kind}${event.data.criticalHit===true?' critical':''}${event.targetCombatantId === heroId ? ' to-hero' : ' to-enemy'}${settledCombatCue?.cue.event.eventId === event.eventId ? ' is-final' : ''}`}
              data-event-id={event.eventId} data-vfx-kind={kind} data-vfx-asset={assetName} data-critical={event.data.criticalHit===true||undefined} data-source-id={event.source && 'definitionId' in event.source ? event.source.definitionId : event.source && 'systemId' in event.source ? event.source.systemId : ''}
              data-target-id={event.targetCombatantId} data-time-ms={event.timeMs} data-final={settledCombatCue?.cue.event.eventId === event.eventId || undefined} title={label}>
              {projectile && <span className="play-arrow-projectile" data-projectile-source={event.source && 'definitionId' in event.source ? event.source.definitionId : ''}
                style={{backgroundImage:`url("${asset('assets/maze/hands/offhand_bow_draw.png')}")`}}/>}
              <img src={asset(`/assets/maze/vfx/${assetName}`)} alt="" draggable={false}/><span className="play-vfx-label">{label}</span>
            </div>)}
          </div>}
          <span className="play-compass" aria-label={`Facing ${facingName[facing]}; tile ${position.x}, ${position.y}`}>
            <span aria-hidden="true">{facingGlyph[facing]}</span> {facingName[facing]} · {position.x},{position.y}
          </span>
          {phase === 'battle' && cues.length > 0 && <div className="play-cues" aria-label="Battle events" aria-live="off">
            {cues.map(({event,text}) => <div key={event.eventId} className={`${event.targetCombatantId === heroId ? 'to-hero' : 'to-enemy'}${event.type === 'damage' ? ' text-damage-cue' : ''}`} data-event-id={event.eventId}>
              <span>{event.targetCombatantId === heroId ? '←' : '→'}</span> {text}
            </div>)}
          </div>}
        </div>
        <div className="play-controls" aria-label="Labyrinth movement">
          {motions.map(motion => <button key={motion} type="button" data-motion={motion.toLowerCase().replace(/ /g,'-')}
            disabled={phase !== 'explore'} aria-label={motion} title={motion}
            onPointerDown={event => {
              if (phase !== 'explore') return;
              event.preventDefault(); motionPointer.current = event.pointerId; event.currentTarget.setPointerCapture(event.pointerId); beginHold(motion);
            }}
            onPointerUp={() => stopHold()} onPointerCancel={() => { motionPointer.current = undefined; stopHold(); }} onLostPointerCapture={() => stopHold()}
            onClick={event => { if (event.detail === 0) move(motion); }}><span aria-hidden="true">{motionGlyph[motion]}</span></button>)}
          {merchantVisible && <button type="button" className="play-interact" onClick={openCharon}>Talk · E</button>}
          {exitVisible && progress.cleared.includes('floor-guardian') && <button type="button" className="play-interact" onClick={finishAtExit}>Exit · E</button>}
        </div>
        {contextVisible && <div className={`play-overlay${phase === 'battle' ? ' battle-overlay' : ''}`}>
          {phase === 'start-kit' && <><small>PREPARE BEFORE THE FORK</small><h2>Choose starting gear</h2><p>Take one extra item, or keep your current kit for a tougher start.</p>
            <div className="play-start-kits">{getHeroStartKits(heroId).map(kit => {
              const itemName = kit.item ? floorContent.inventoryRegistry.get(kit.item.definitionId)?.name ?? 'Gear' : heroId === 'hoplite' ? 'Bronze Kopis only' : 'Base gear only';
              const itemTier = kit.item ? ` · ${tierLabel(kit.item.tier)}` : '';
              const art = kit.item && itemBoardArtworkPath(kit.item.definitionId);
              return <button key={kit.id} type="button" data-start-kit={kit.id} onClick={() => chooseStartKit(kit.id)}>
                <strong className="play-start-kit-title">{art && <img className="play-start-kit-art" src={asset(art)} alt="" draggable={false}/>}<span>{itemName}{itemTier}</span></strong><span>{kit.description}</span>
              </button>;
            })}</div>
          </>}
          {phase === 'explore' && fightVisible && <><small>VISIBLE ENCOUNTER</small><h2>{nextEnemy?.name}</h2>
            {nextEnemy && encounterStartingHp(nextEnemy,progress) < nextEnemy.hp && <p>The Gatekeeper carries its wounds into the rematch.</p>}
            {nextEnemy && canBypassEncounter(progress,nextEnemy.id) && <p>Pass without spoils. The defeat already spent a Thread.</p>}
            <div className="play-actions"><button onClick={fight}>Fight</button>
              {nextEnemy && canBypassEncounter(progress,nextEnemy.id) && <button className="play-overlay-secondary" onClick={passLostEncounter}>Slip past with Ariadne</button>}
            </div></>}
          {phase === 'explore' && atForge && <><small>SAFE POINT</small><h2>Olympian Forge</h2><button type="button" onClick={openForge}>Open forge</button></>}
          {phase === 'forge' && <ExpeditionForge choices={listFusionPairs(board)} getDamageBonus={damageBonusForItem} onFuse={fuseForgeChoice}
            onLeave={()=>{changePhase('explore'); tell(''); root.current?.focus({preventScroll:true});}}/>}
          {phase === 'explore' && merchantVisible && <><small>CHARON’S CROSSING</small><h2>Charon the Ferryman</h2><p>Fixed offers · Drachmas only · no rerolls.</p><button onClick={openCharon}>Talk to Charon</button></>}
          {phase === 'explore' && cacheVisible && <><small>FLOOR CACHE</small><h2>{(activeCache ?? standingCache)?.id === 'south-cache' ? 'Risk-route Drachmas' : 'Safe-route Drachmas'}</h2><p>A one-time floor cache. Backtracking cannot claim it twice.</p><button onClick={collectCache}>Collect Drachmas</button></>}
          {phase === 'explore' && exitVisible && <><small>FLOOR EXIT</small><h2>{progress.cleared.includes('floor-guardian') ? 'The sealed descent' : 'Bronze seal intact'}</h2><p>{progress.cleared.includes('floor-guardian') ? 'The Gatekeeper is defeated. Finish Floor 1.' : 'Defeat the Bronze Gatekeeper to open this exit.'}</p>{progress.cleared.includes('floor-guardian') && <button onClick={finishAtExit}>Finish Floor</button>}</>}
          {phase === 'explore' && routeVisible && <>
            {!progress.firstRoute ? <>
              <small>THE FORK</small>
              <h2>Choose a passage</h2>
              <p><strong>North · safer passage</strong> — a raider carrying {northLootLabel} and a small purse.</p>
              <p><strong>South · riskier treasury</strong> — a tougher Gateward carrying {southLootLabel} and more Drachmas.</p>
              <div className="play-actions"><button type="button" onClick={() => { updateProgress(chooseFirstRoute(progressRef.current,'north')); announce('North passage chosen.'); }}>North · safer</button><button type="button" onClick={() => { updateProgress(chooseFirstRoute(progressRef.current,'south')); announce('South passage chosen.'); }}>South · riskier</button></div>
            </> : <span className="route-hint">ROUTE LOCKED · {progress.firstRoute === 'north' ? 'NORTH' : 'SOUTH'} — continue onward to Charon; both paths rejoin there.</span>}
          </>}
          {phase === 'battle' && <><small>R2B SIMULATION</small><h2>{currentEnemy?.name} · {(elapsed / 1000).toFixed(1)}s</h2>{acts.map(event => {
            const src = event.source && 'combatantId' in event.source ? event.source : undefined;
            return <div key={event.eventId} data-activation-source={src?.definitionId}>{src?.combatantId === heroId ? selectedHero.name : currentEnemy?.name} · {floorContent.inventoryRegistry.get(src?.definitionId ?? '')?.name ?? 'An item'}</div>;
          })}</>}
          {phase === 'shop' && <><small>CHARON’S MARKET</small><h2 className="play-charon-title"><img className="play-charon-portrait" data-charon-portrait src={asset('assets/maze/characters/charon/charon_portrait.png')} alt="" draggable={false}/>Charon · {progress.drachmas} ◈</h2>
            <div className="play-charon-offers">{charonOffers.map((offer,index)=>{const definition=floorContent.inventoryRegistry.get(offer.item.definitionId);if(!definition)return null;const art=itemBoardArtworkPath(definition.iconAssetId ?? definition.id);const sold=progress.purchases.includes(offer.id);return <div key={offer.id} className="play-charon-offer-page" data-offer-id={offer.id} data-active={index===shopPage}><ItemInfoPeek definition={definition} instance={offer.item} attackDamageBonusMilli={damageBonusForItem(definition.id,offer.item.tier)} className="play-charon-peek"><button type="button" disabled={sold||progress.drachmas<offer.cost} onClick={()=>buyCharon(offer.id)}>{art&&<img src={asset(art)} alt=""/>}<span>{offer.name} · {sold?'Sold':`Buy · ${offer.cost} ◈`}</span></button></ItemInfoPeek></div>})}</div>
            <div className="play-charon-nav"><button type="button" onClick={()=>setShopPage((shopPage+charonOffers.length-1)%charonOffers.length)} aria-label="Previous offer">‹</button><span>{shopPage+1} / {charonOffers.length}</span><button type="button" onClick={()=>setShopPage((shopPage+1)%charonOffers.length)} aria-label="Next offer">›</button><button className="play-overlay-secondary" onClick={() => { changePhase('explore'); tell(''); }}>Leave Charon</button></div></>}
          {phase === 'defeat' && <><small>THREAD FRAYED · {progress.threads} NODES REMAIN</small><h2>Defeat</h2><p>Returning to safe point {progress.checkpoint.x},{progress.checkpoint.y} with full HP. Cleared encounters, claimed loot and paid Drachmas remain.</p></>}
          {phase === 'gameover' && <><small>NO THREAD NODES REMAIN</small><h2>Run ended</h2><p>Nothing from this run changes FPS saves. Start a fresh floor to try again.</p><button onClick={restart}>Restart Floor 1</button></>}
          {phase === 'complete' && <><small>GUARDIAN DEFEATED · EXIT REACHED</small><h2>Floor 1 Complete</h2><p>The Bronze Gatekeeper’s seal is broken. This run is complete.</p><button onClick={restart}>Play Floor 1 again</button></>}
          {phase === 'battle-problem' && <><small>NO THREAD LOST · HP RESTORED</small><h2>Battle stopped</h2><p>{message}</p><button onClick={retryBattle}>Retry battle</button><button className="play-overlay-secondary" onClick={returnFromBattleProblem}>Adjust build</button></>}
        </div>}
        {phase === 'loot' && dropEncounter && <section className="play-loot-tray" aria-label={`Loot from ${dropEncounter.name}`}>
          <div className="play-loot-tray-heading"><div><small>ENEMY PACK · CHOOSE ONE</small><h2 ref={lootHeading} tabIndex={-1}>{chosenLoot ? 'Place item' : 'Loot'}</h2></div>
            <div className="play-loot-guarantee" aria-label={`Guaranteed reward: ${dropEncounter.rewardDrachmas} Drachmas`}><span aria-hidden="true">◈</span><strong>+{dropEncounter.rewardDrachmas}</strong><span>guaranteed Drachmas</span></div>
          </div>
          {!chosenLoot ? <>
            <div className="play-loot-options" role="group" aria-label={`Lootable items carried by ${dropEncounter.name}`}>
              {lootOptions.map(option => {
                const art = itemBoardArtworkPath(option.definition.iconAssetId ?? option.definition.id);
                const tooltip = inventoryItemTooltip(option.definition,option.instance);
                return <ItemInfoPeek key={option.sourceInstanceId} definition={option.definition} instance={option.instance} attackDamageBonusMilli={damageBonusForItem(option.definition.id,option.instance.tier)} className="play-loot-peek"><button type="button" draggable data-loot-option={option.sourceInstanceId}
                  aria-label={`Choose ${tooltip}. Carried in enemy ${option.sourceLocation}.`}
                  onClick={() => {if(suppressLootDragClick.current){suppressLootDragClick.current=false;return;}chooseLootItem(option.sourceInstanceId);}}
                  onDragStart={event=>{suppressLootDragClick.current=true;cancelledLootDrag.current=false;activeLootDragId.current=option.sourceInstanceId;event.dataTransfer.effectAllowed='copy';event.dataTransfer.setData('application/x-motm-loot-item',option.sourceInstanceId);setTransparentDragImage(event.dataTransfer);setDraggingLootId(option.sourceInstanceId);setDragLootHoverCell(undefined);}}
                  onDragEnd={()=>{endLootDrag(option.sourceInstanceId);window.setTimeout(()=>{suppressLootDragClick.current=false;},0);}}>
                  {art ? <img src={asset(art)} alt="" draggable/> : <span className="play-loot-sigil" aria-hidden="true">◇</span>}
                  <span className="play-loot-item-copy"><strong>{option.definition.name}</strong><small>{tierLabel(option.instance.tier)}</small></span>
                  <span className="play-loot-select" aria-hidden="true">Choose</span>
                </button></ItemInfoPeek>;
              })}
            </div>
            <div className="play-loot-tray-footer"><span>Currency is already credited · caches and the Bronze Seal are separate</span><button type="button" className="play-overlay-secondary" onClick={skipLoot}>Skip item</button></div>
          </> : <>
            <div className="play-loot-place-row">
              <ItemInfoPeek definition={chosenLoot.definition} instance={chosenLoot.instance} attackDamageBonusMilli={damageBonusForItem(chosenLoot.definition.id,chosenLoot.instance.tier)} className="play-loot-selected-peek"><div className="play-loot-selected">
                {itemBoardArtworkPath(chosenLoot.definition.iconAssetId ?? chosenLoot.definition.id) &&
                  <img src={asset(itemBoardArtworkPath(chosenLoot.definition.iconAssetId ?? chosenLoot.definition.id)!)} alt="" draggable={false}/>}
                <div><small>FROM {dropEncounter.name.toUpperCase()}</small><strong>{chosenLoot.definition.name}</strong><span>{tierLabel(chosenLoot.instance.tier)} · {chosenLoot.sourceLocation}</span></div>
              </div></ItemInfoPeek>
              <div className="play-loot-actions">
                {placingLoot && <button type="button" className="play-loot-touch-rotate" aria-label={`Rotate ${chosenLoot.definition.name}`} onClick={rotateLootItem}>Rotate ↻</button>}
                <button type="button" aria-pressed={rearrangingLootPack} onClick={() => {
                  setRearrangingLootPack(!rearrangingLootPack);
                  setLootHoverCell(undefined);
                  select('');
                }}>{rearrangingLootPack ? 'Resume loot placement' : 'Make room in pack'}</button>
                <button type="button" onClick={focusPack}>Focus pack</button>
                <button type="button" className="play-overlay-secondary" onClick={returnToLootChoices}>Back</button>
                <button type="button" className="play-overlay-secondary" onClick={skipLoot}>Skip item</button>
              </div>
            </div>
            <div className={`play-loot-preview-status${lootPreview ? lootPreview.valid ? ' valid' : ' invalid' : ''}`} role="status" aria-live="polite">
              {rearrangingLootPack ? 'Move or park your gear. Your loot is still reserved.' : lootPreview ? lootPreview.valid ? 'Valid placement' : 'Does not fit here' : 'Choose a pack tile · R or right-click rotates'}
            </div>
          </>}
        </section>}
        <p className="play-status" role="status" aria-live="polite">{message}</p>
      </section>
      <aside className="play-enemy">
        <div className="play-resources"><span aria-label={`${progress.threads} Ariadne's Thread nodes remain`}>◇ {progress.threads}/5</span><span aria-label={`${progress.drachmas} Drachmas`}>◈ {progress.drachmas} Drachmas</span></div>
        {panelEnemy ? <section className="play-opponent" data-opponent-id={panelEnemy.id} aria-label={`Opponent: ${panelEnemy.name}`}>
          <small>{progress.cleared.includes(panelEnemy.id) ? 'CLEARED' : `AHEAD · ${floorEncounters.indexOf(panelEnemy) + 1} / ${floorEncounters.length}`}</small>
          <h2>{opponentArt && <img className="play-opponent-art" data-opponent-art={panelEnemy.id} src={asset(opponentArt)} alt="" draggable={false}/>}<span>{panelEnemy.name}</span></h2><strong>{targetHp === undefined ? '' : formatMilli(targetHp)}{targetHp === undefined ? '' : ' HP'}</strong>
          {phase === 'battle' && <CombatResourceReadout state={enemyCombatResources} combatantId={panelEnemy.id} staminaRegen={floorContent.ruleset.staminaRegenerationPerSecondMilli} manaRegen={floorContent.ruleset.manaRegenerationPerSecondMilli ?? 0}/>}
          <h3>Enemy pack</h3>
          <Board state={panelEnemy.inventory} lootableInstanceIds={panelEnemy.lootableInstanceIds} combatCues={enemyCombatCues}/>
        {enemyReserveItems.length > 0 && <section className="play-enemy-reserve" aria-label={`${panelEnemy.name} reserve gear`}>
          <small>RESERVE · CARRIED GEAR</small>
          <div>{enemyReserveItems.map(({instance,definition,lootable}) => {
            const art = itemBoardArtworkPath(definition.iconAssetId ?? definition.id);
            return <ItemInfoPeek key={instance.instanceId} definition={definition} instance={instance} className="play-enemy-reserve-peek"><div data-enemy-reserve-item-id={instance.instanceId} data-lootable={lootable ? 'true' : undefined}
              aria-label={`${definition.name}, Tier ${instance.tier}${lootable ? ', lootable after victory' : ', not lootable'}`}>
              {art ? <img src={asset(art)} alt="" draggable={false}/> : <span aria-hidden="true">◇</span>}
              <span><strong>{definition.name}</strong><small>Tier {instance.tier}{lootable ? ' · LOOTABLE' : ' · BOUND'}</small></span>
            </div></ItemInfoPeek>;
          })}</div>
        </section>}
        </section> : <p className="play-opponent-hint">No encounter in reach.</p>}
        <hr/><h3>Floor map</h3>
        <div className="play-map" role="grid" aria-label="Floor 1 map: north safe passage, south riskier treasury, forge, Charon, guardian and exit">
          {floorMap.flatMap((row,y) => row.map((tile,x) => {
            const key = `${x},${y}`;
            const sealed = sealedCells.some(cell=>cell.x===x && cell.y===y);
            const forge = x === charonCheckpoint.x && y === charonCheckpoint.y;
            const foe = floorEncounters.find(candidate => candidate.x === x && candidate.y === y && !encounterResolved(progress,candidate.id));
            const actor = floorActors.find(candidate => candidate.x === x && candidate.y === y &&
              (candidate.kind === 'charon' || (candidate.kind === 'cache' && (!('requiresClear' in candidate) || progress.cleared.includes(candidate.requiresClear)) && !progress.collected.includes(candidate.id))));
            const routeClass = safeRoute.has(key) ? 'safe-route' : riskRoute.has(key) ? 'risk-route' : '';
            const text = position.x === x && position.y === y ? facingGlyph[facing] : sealed ? '▥' : forge ? '⚒' : foe ? foe.route === 'guardian' ? '♜' : '◆' : actor?.kind === 'charon' ? '♟' : actor?.kind === 'cache' ? '◈' : tile === 3 ? '⇩' : '';
            const description = tile === 1 ? 'Wall' : tile === 3 ? 'Floor exit' : sealed ? 'Closed portcullis' : forge ? 'Olympian Forge' : foe ? foe.name : actor?.name ?? (routeClass === 'safe-route' ? 'Safer route' : routeClass === 'risk-route' ? 'Riskier route' : 'Passage');
            return <span key={key} data-map-cell={key} className={`${tile === 1 ? 'wall' : ''} ${sealed ? 'map-portcullis' : ''} ${forge ? 'map-forge' : ''} ${routeClass} ${tile === 3 ? 'floor-exit' : ''} ${foe ? 'map-foe' : ''} ${actor?.kind === 'charon' ? 'map-charon' : ''} ${actor?.kind === 'cache' ? 'map-cache' : ''} ${position.x === x && position.y === y ? 'map-player' : ''}`}
              title={`${description} · ${x},${y}`} aria-label={`${description} · tile ${x},${y}`}>{text}</span>;
          }))}
        </div>
        <div className="play-map-legend"><span><i className="safe-key"/> North · safer</span><span><i className="risk-key"/> South · riskier</span><span>⚒ Forge · ♟ Charon · ♜ Guardian · ⇩ Exit</span></div>
        <p className="play-route-note"><strong>Safe point:</strong> entrance, then Charon’s crossing. A lost Thread returns you with full HP.</p>
      </aside>
    </div>
  </main>;
}

export default function Demo({onExit}: {onExit: () => void}) {
  const [run,setRun] = useState(0);
  return <Expedition key={run} restart={() => setRun(value => value + 1)} onExit={onExit}/>;
}
