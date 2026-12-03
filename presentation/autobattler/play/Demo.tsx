import React, { useEffect, useRef, useState } from 'react';
import {
  ahead, charonOffer, claimEncounterLoot, collectFloorCache, createFloorProgress, createFloorStartBoard, finishFloor, floorActors,
  floorContent, floorEncounters, floorMap, floorStart, floorStartKits, initialFloorBoard, loseOneThread, markCheckpoint,
  purchaseCharonOffer, recordEncounterVictory, simulateFloorEncounter, tierLabel, type FloorProgress,
} from '../../../autobattler/run/play04';
import { applyCommand, type Cell, type InventoryCommand, type Rotation } from '../../../autobattler/inventory';
import type { BattleEvent, BattleResult } from '../../../autobattler/combat';
import { formatMilli } from '../fixtureReplay';
import { Board, boardItemTooltip } from './Board';
import { makeInventoryBoardView } from '../inventoryPresentation';
import { World, asset } from './World';
import './play.css';

type Phase = 'start-kit' | 'explore' | 'battle' | 'loot' | 'shop' | 'defeat' | 'gameover' | 'complete' | 'battle-problem';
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

function isFormTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || Boolean(target.closest('input,textarea,select,[contenteditable="true"]')));
}

function cueText(event: BattleEvent, events: readonly BattleEvent[]): string | undefined {
  if (event.type === 'damage') {
    const damage = Number(event.data.effectiveHpDamageMilli ?? 0);
    const absorbed = Number(event.data.armorAbsorbedMilli ?? 0);
    if (damage <= 0 && absorbed > 0) return `BLOCK · ${formatMilli(absorbed)} absorbed`;
    if (damage <= 0) return undefined;
    const poisonTick = events.some(candidate => candidate.type === 'statusTick' && candidate.targetCombatantId === event.targetCombatantId &&
      candidate.data.status === 'poison' && candidate.timeMs === event.timeMs);
    const kind = poisonTick ? 'POISON' : event.data.damageType === 'physical' ? 'SLASH'
      : event.data.damageType === 'magic' ? 'SPELL' : 'HIT';
    return `${kind} · −${formatMilli(damage)} HP${absorbed > 0 ? ` · ${formatMilli(absorbed)} blocked` : ''}`;
  }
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
  const [phase,setPhase] = useState<Phase>('start-kit');
  const [startKitId,setStartKitId] = useState('');
  const [selected,select] = useState('');
  const [message,tell] = useState('');
  const [battle,setBattle] = useState<BattleResult>();
  const [elapsed,setElapsed] = useState(0);
  const [currentEnemyId,setCurrentEnemyId] = useState<string>();
  const [pendingLootId,setPendingLootId] = useState<string>();
  const [activeCacheId,setActiveCacheId] = useState<string>();
  const [heroDetails,setHeroDetails] = useState(false);
  const [hoveredItem,setHoveredItem] = useState<string>();
  const hold = useRef<Hold>();
  const battleSettled = useRef(false);
  const defeatTimer = useRef<number>();
  const preBattleHp = useRef(64_000);
  const retryCounts = useRef(new Map<string,number>());
  const [teleportToken,setTeleportToken] = useState(0);
  const positionRef = useRef(position); positionRef.current = position;
  const facingRef = useRef(facing); facingRef.current = facing;
  const phaseRef = useRef(phase); phaseRef.current = phase;
  const progressRef = useRef(progress); progressRef.current = progress;
  const boardRef = useRef(board); boardRef.current = board;
  const hoveredRef = useRef(hoveredItem); hoveredRef.current = hoveredItem;
  const next = ahead(position,facing);
  const nextEnemy = floorEncounters.find(enemy => enemy.x === next.x && enemy.y === next.y && !progress.cleared.includes(enemy.id));
  const playerEnemy = floorEncounters.find(enemy => enemy.x === position.x && enemy.y === position.y && !progress.cleared.includes(enemy.id));
  const enemy = (currentEnemyId && floorEncounters.find(candidate => candidate.id === currentEnemyId)) || nextEnemy || playerEnemy ||
    floorEncounters.find(candidate => !progress.cleared.includes(candidate.id)) || floorEncounters[floorEncounters.length - 1];
  const activeCache = floorActors.find(actor => actor.id === activeCacheId && actor.kind === 'cache' && 'requiresClear' in actor &&
    progress.cleared.includes(actor.requiresClear) && !progress.collected.includes(actor.id));
  const standingCache = floorActors.find(actor => actor.kind === 'cache' && actor.x === position.x && actor.y === position.y &&
    'requiresClear' in actor && progress.cleared.includes(actor.requiresClear) && !progress.collected.includes(actor.id));
  const nearCharon = Math.abs(position.x - 9) + Math.abs(position.y - 4) === 1;
  const exitInReach = next.x === 14 && next.y === 5;
  const atFork = position.x === 3 && position.y === 5;
  const editable = phase === 'explore' || phase === 'loot' || phase === 'shop';
  const currentEnemy = currentEnemyId ? floorEncounters.find(candidate => candidate.id === currentEnemyId) : enemy;

  function updateProgress(nextProgress: FloorProgress) {
    progressRef.current = nextProgress;
    setProgress(nextProgress);
  }
  function changePhase(nextPhase: Phase) {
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
    const blockingEnemy = floorEncounters.find(candidate => candidate.x === tile.x && candidate.y === tile.y && !progressRef.current.cleared.includes(candidate.id));
    if (blockingEnemy) { announce(`${blockingEnemy.name} blocks the passage. Face it and choose Fight.`); return false; }
    const blockingCharon = tile.x === 9 && tile.y === 4;
    if (blockingCharon) { announce('Charon waits beside the crossing. Face him and choose Talk.'); return false; }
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
    if (!placement) return;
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
  function continueAfterLoot(accept: boolean) {
    if (!pendingLootId) return;
    const encounter = floorEncounters.find(candidate => candidate.id === pendingLootId);
    updateProgress(claimEncounterLoot(progressRef.current,pendingLootId));
    setPendingLootId(undefined); setCurrentEnemyId(undefined); setBattle(undefined); select(''); changePhase('explore');
    announce(accept ? `${encounter?.itemDrop ? floorContent.inventoryRegistry.get(encounter.itemDrop.definitionId)?.name : 'Loot'} added to your pack.` : 'Loot declined. You can continue through the cleared tile.');
  }
  function chooseStartKit(id: string) {
    if (phaseRef.current !== 'start-kit') return;
    const kit = floorStartKits.find(candidate => candidate.id === id);
    if (!kit) return;
    try {
      const startBoard = createFloorStartBoard(kit.id);
      boardRef.current = startBoard;
      setBoard(startBoard);
    } catch (error) { announce(error instanceof Error ? error.message : String(error)); return; }
    setStartKitId(kit.id);
    changePhase('explore');
    const itemName = kit.item ? floorContent.inventoryRegistry.get(kit.item.definitionId)?.name : undefined;
    announce(itemName ? `${itemName} ready. Choose your passage.` : 'Challenge start chosen. Choose your passage.');
  }
  function choose(cell: Cell,id?: string) {
    if (!editable) return;
    if (phase === 'loot' && pendingLootId) {
      const encounter = floorEncounters.find(candidate => candidate.id === pendingLootId);
      const item = encounter?.itemDrop;
      if (!item) { continueAfterLoot(false); return; }
      const isPlaced = Boolean(id && boardRef.current.placements.some(placement => placement.instanceId === id));
      if (isPlaced && selected !== id) { select(id ?? ''); tell(''); }
      else if (isPlaced && selected === id) {
        if (command({type:'Move',instanceId:id!,anchor:cell})) { select(''); tell(''); }
      } else if (selected && selected !== item.instanceId) {
        if (command({type:'Move',instanceId:selected,anchor:cell})) { select(''); tell(''); }
      } else if (command({type:'Place',instance:item,anchor:cell,rotation:0})) continueAfterLoot(true);
    } else if (!selected || (id && id !== selected)) {
      select(id ?? '');
      if (id) tell('');
    } else if (command({type:'Move',instanceId:selected,anchor:cell})) { select(''); tell(''); }
  }
  function startBattle(enemyId: string, attempt: number) {
    stopHold();
    battleSettled.current = false;
    preBattleHp.current = Math.max(1,Math.min(64_000,hp));
    setCurrentEnemyId(enemyId);
    try {
      const result = simulateFloorEncounter(boardRef.current,preBattleHp.current,enemyId,attempt);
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
  function retryBattle() {
    if (phaseRef.current !== 'battle-problem' || !currentEnemyId) return;
    const attempt = (retryCounts.current.get(currentEnemyId) ?? 0) + 1;
    retryCounts.current.set(currentEnemyId,attempt);
    startBattle(currentEnemyId,attempt);
  }
  function openCharon() {
    if (phaseRef.current !== 'explore' || !nearCharon) return;
    stopHold(); select(''); changePhase('shop'); tell('Charon keeps one fixed offer for this run.');
  }
  function buyCharon() {
    if (phaseRef.current !== 'shop') return;
    const purchase = purchaseCharonOffer(progressRef.current,boardRef.current);
    if (!purchase.ok) {
      const reasons = {
        'already-purchased':'Charon’s single offer has already been bought.',
        'insufficient-drachmas':'Not enough Drachmas for the Bronze Aspis.',
        'no-room':'Make room in your pack before buying.',
        'offer-closed':'Clear one route encounter before trading.',
      };
      announce(reasons[purchase.reason]);
      return;
    }
    boardRef.current = purchase.board; setBoard(purchase.board); updateProgress(purchase.progress);
    select(charonOffer.item.instanceId); announce('Bronze Aspis added to your pack. The offer is now closed.');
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

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      const game = root.current;
      const withinGame = Boolean(game && (game.contains(document.activeElement) || game.matches(':hover')));
      if (!withinGame || isFormTarget(event.target) || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const motion = keys[event.key];
      if (motion && phaseRef.current === 'explore') {
        event.preventDefault();
        if (!event.repeat) beginHold(motion,event.key);
        return;
      }
      if (event.key.toLowerCase() === 'r' && event.key.length === 1 && editable) {
        const focused = document.activeElement instanceof HTMLElement
          ? document.activeElement.closest<HTMLElement>('.play-pack .play-board [data-item-id]')?.dataset.itemId : undefined;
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
  useEffect(() => () => { stopHold(); if (defeatTimer.current !== undefined) window.clearTimeout(defeatTimer.current); },[]);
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
      const time = Math.min(battle.durationMs,(performance.now() - started) * 2.5);
      setElapsed(time);
      if (time < battle.durationMs) return;
      window.clearInterval(timer);
      battleSettled.current = true;
      const winner = battle.outcome.type === 'victory' ? battle.outcome.winnerId : undefined;
      const enemyId = currentEnemyId;
      const combatHp = battle.finalStates.find(actor => actor.combatantId === 'hoplite')?.hpMilli ?? 0;
      const enemyHp = enemyId ? battle.finalStates.find(actor => actor.combatantId === enemyId)?.hpMilli ?? 0 : 0;
      if (battle.outcome.type === 'simulationError' || battle.outcome.type === 'draw' || battle.outcome.type === 'timeout') {
        setHp(Math.max(1,Math.min(64_000,preBattleHp.current))); changePhase('battle-problem');
        tell(battle.outcome.type === 'simulationError' ? `Simulator stopped: ${battle.outcome.diagnostic}` : 'The battle ended without a winner; no Thread node was spent.');
        return;
      }
      if (winner === 'hoplite' && enemyId) {
        setHp(64_000);
        const defeated = floorEncounters.find(candidate => candidate.id === enemyId);
        if (defeated) updateProgress(recordEncounterVictory(progressRef.current,defeated));
        if (defeated?.itemDrop) {
          setPendingLootId(enemyId); select(defeated.itemDrop.instanceId); changePhase('loot');
          tell(`Victory · +${defeated.rewardDrachmas} Drachmas. Choose a pack cell for the loot.`);
        } else {
          setCurrentEnemyId(undefined); setBattle(undefined); changePhase('explore');
          tell(enemyId === 'floor-guardian' ? 'The Bronze Gatekeeper falls. The floor exit is open.' : `Victory · +${defeated?.rewardDrachmas ?? 0} Drachmas. Full HP restored.`);
        }
      } else if (winner && enemyId) {
        setHp(Math.max(0,combatHp));
        const loss = loseOneThread(progressRef.current);
        updateProgress(loss.progress);
        setBattle(undefined); setCurrentEnemyId(undefined);
        if (loss.ended) {
          changePhase('gameover');
          tell('Ariadne’s Thread is gone. This run has ended.');
        } else {
          changePhase('defeat');
          tell(`Defeat · one Thread node lost. Returning to the last safe point with ${loss.progress.threads} left.`);
          defeatTimer.current = window.setTimeout(() => {
            positionRef.current = progressRef.current.checkpoint;
            setPosition(progressRef.current.checkpoint);
            setTeleportToken(token => token + 1);
            setHp(64_000); setBattle(undefined); setCurrentEnemyId(undefined); setActiveCacheId(undefined);
            changePhase('explore');
            tell(`Returned to the safe point at ${progressRef.current.checkpoint.x},${progressRef.current.checkpoint.y} · full HP.`);
          },1000);
        }
      }
      if (winner !== 'hoplite' && battle.outcome.type === 'victory') {
        const targetHp = battle.finalStates.find(actor => actor.combatantId === 'hoplite')?.hpMilli ?? 0;
        setHp(Math.max(0,targetHp));
      }
      if (winner === 'hoplite' && currentEnemyId) {
        const endedEncounter = floorEncounters.find(candidate => candidate.id === currentEnemyId);
        if (endedEncounter?.id === 'floor-guardian') setHp(64_000);
      }
      if (winner && enemyHp > 0 && winner === 'hoplite') {
        // R2B may report a terminal batch before a display projection reaches zero; the board state remains authoritative.
      }
    },60);
    return () => window.clearInterval(timer);
  },[phase,battle,currentEnemyId]);
  function useFightCell(cell: Cell,id?: string) {
    choose(cell,id);
  }

  const events = battle?.events.filter(event => event.timeMs <= elapsed) ?? [];
  function liveHp(id: string, start: number) {
    if (progress.cleared.includes(id)) return 0;
    if ((phase === 'defeat' || phase === 'gameover' || phase === 'battle-problem') && battle) return battle.finalStates.find(actor => actor.combatantId === id)?.hpMilli ?? start;
    const hits = events.filter(event => event.targetCombatantId === id && typeof event.data.hpAfterBatchMilli === 'number');
    return phase === 'battle' && hits.length ? Number(hits[hits.length - 1].data.hpAfterBatchMilli) : start;
  }
  const acts = events.filter(event => event.type === 'activation').slice(-3);
  const cues = events.flatMap(event => {
    const text = cueText(event,events);
    return text ? [{event,text}] : [];
  }).slice(-3);
  const selectedView = makeInventoryBoardView(board,floorContent.inventoryRegistry).items.find(item => item.instance.instanceId === selected);
  const heroHp = formatMilli(phase === 'battle' ? Math.max(0,liveHp('hoplite',hp)) : hp);
  const hpTooltip = `Hoplite · ${heroHp} / 64 HP · items activate automatically in combat.`;
  const dropEncounter = pendingLootId ? floorEncounters.find(candidate => candidate.id === pendingLootId) : undefined;
  const dropName = dropEncounter?.itemDrop ? floorContent.inventoryRegistry.get(dropEncounter.itemDrop.definitionId)?.name ?? 'Loot' : 'Loot';
  const targetHp = progress.cleared.includes(enemy.id) ? 0 : liveHp(enemy.id,enemy.hp);
  const fightVisible = phase === 'explore' && Boolean(nextEnemy);
  const merchantVisible = phase === 'explore' && nearCharon;
  const cacheVisible = phase === 'explore' && Boolean(activeCache || standingCache);
  const exitVisible = phase === 'explore' && exitInReach;
  const routeVisible = phase === 'explore' && atFork;
  const contextVisible = phase !== 'explore' || fightVisible || merchantVisible || cacheVisible || exitVisible || routeVisible;
  const northDrop = floorEncounters.find(candidate => candidate.id === 'north-raider')?.itemDrop;
  const northDropName = northDrop ? floorContent.inventoryRegistry.get(northDrop.definitionId)?.name ?? 'weapon' : 'weapon';

  return <main className="play01 play04" ref={root} tabIndex={-1} data-floor-phase={phase} data-start-gear={startKitId}
    data-teleport-token={teleportToken}
    data-checkpoint={`${progress.checkpoint.x},${progress.checkpoint.y}`} data-drachmas={progress.drachmas} data-threads={progress.threads}
    data-cleared={progress.cleared.join(',')} data-claimed={progress.claimedLoot.join(',')} data-collected={progress.collected.join(',')} data-purchases={progress.purchases.join(',')}>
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
    <div className="play-layout">
      <aside className="play-pack">
        <img className="play-portrait" src={asset('assets/maze/characters/classes/hoplite.png')} alt="Hoplite portrait"/>
        <h2>Hoplite</h2>
        <button className={`play-hero-stats${heroDetails ? ' details-open' : ''}`} type="button" aria-label={hpTooltip}
          aria-pressed={heroDetails} data-tooltip={hpTooltip} data-tooltip-align="left" title={hpTooltip} onClick={() => setHeroDetails(open => !open)}>
          <span aria-hidden="true">♥</span> {heroHp} / 64 HP
        </button>
        <hr/><h3>Your pack</h3>
        <Board state={board} selected={selected} onCell={editable ? useFightCell : undefined} onRotate={editable ? rotateItem : undefined} onItemHover={setHoveredItem}/>
        {editable && selectedView && <>
          <p className="play-selected-detail">{boardItemTooltip(selectedView)}</p>
          <button className="play-touch-rotate" type="button" aria-label="Rotate selected item" onClick={() => rotateItem(selected)}>Rotate ↻</button>
        </>}
        {phase === 'battle' && <p className="play-lock">▣ Pack locked during battle</p>}
        {phase === 'shop' && <p className="play-pack-hint">Move or rotate gear before the next fight.</p>}
        {phase === 'loot' && <p className="play-pack-hint">Place {dropName} in the pack or decline it.</p>}
      </aside>
      <section className="play-center">
        <div className="play-scene">
          <World position={position} facing={facing} cleared={progress.cleared} collected={progress.collected} teleportToken={teleportToken}/>
          <span className="play-compass" aria-label={`Facing ${facingName[facing]}; tile ${position.x}, ${position.y}`}>
            <span aria-hidden="true">{facingGlyph[facing]}</span> {facingName[facing]} · {position.x},{position.y}
          </span>
          {phase === 'battle' && cues.length > 0 && <div className="play-cues" aria-label="Combat effects" aria-live="off">
            {cues.map(({event,text}) => <div key={event.eventId} className={event.targetCombatantId === 'hoplite' ? 'to-hero' : 'to-enemy'} data-event-id={event.eventId}>
              <span>{event.targetCombatantId === 'hoplite' ? '←' : '→'}</span> {text}
            </div>)}
          </div>}
          {contextVisible && <div className={`play-overlay${phase === 'battle' ? ' battle-overlay' : ''}`}>
            {phase === 'start-kit' && <><small>PREPARE BEFORE THE FORK</small><h2>Choose starting gear</h2><p>The South treasury is winnable from a fresh run with its shield kit, but leaves little margin.</p>
              <div className="play-start-kits">{floorStartKits.map(kit => {
                const itemName = kit.item ? floorContent.inventoryRegistry.get(kit.item.definitionId)?.name ?? 'Gear' : 'Bronze Kopis only';
                const itemTier = kit.item ? ` · ${tierLabel(kit.item.tier)}` : '';
                return <button key={kit.id} type="button" data-start-kit={kit.id} onClick={() => chooseStartKit(kit.id)}>
                  <strong>{itemName}{itemTier}</strong><span>{kit.description}</span>
                </button>;
              })}</div>
            </>}
            {phase === 'explore' && fightVisible && <><small>VISIBLE ENCOUNTER</small><h2>{nextEnemy?.name}</h2><button onClick={fight}>Fight</button></>}
            {phase === 'explore' && merchantVisible && <><small>CHARON’S CROSSING</small><h2>Charon the Ferryman</h2><p>One fixed offer · Drachmas only · no rerolls.</p><button onClick={openCharon}>Talk to Charon</button></>}
            {phase === 'explore' && cacheVisible && <><small>FLOOR CACHE</small><h2>{(activeCache ?? standingCache)?.id === 'south-cache' ? 'Risk-route Drachmas' : 'Safe-route Drachmas'}</h2><p>A one-time floor cache. Backtracking cannot claim it twice.</p><button onClick={collectCache}>Collect Drachmas</button></>}
            {phase === 'explore' && exitVisible && <><small>FLOOR EXIT</small><h2>{progress.cleared.includes('floor-guardian') ? 'The sealed descent' : 'Bronze seal intact'}</h2><p>{progress.cleared.includes('floor-guardian') ? 'The Gatekeeper is defeated. Finish Floor 1.' : 'Defeat the Bronze Gatekeeper to open this exit.'}</p>{progress.cleared.includes('floor-guardian') && <button onClick={finishAtExit}>Finish Floor</button>}</>}
            {phase === 'explore' && routeVisible && <><small>THE FORK</small><h2>Choose a passage</h2><p><strong>North · safer passage</strong> — a raider, {northDrop ? `${tierLabel(northDrop.tier)} ${northDropName}` : northDropName} and a small purse.</p><p><strong>South · riskier treasury</strong> — a tougher Gateward, a Venom Fang and more Drachmas.</p><span className="route-hint">Turn toward a branch and walk it. Both paths rejoin at Charon.</span></>}
            {phase === 'battle' && <><small>R2B SIMULATION</small><h2>{currentEnemy?.name} · {(elapsed / 1000).toFixed(1)}s</h2>{acts.map(event => {
              const src = event.source && 'combatantId' in event.source ? event.source : undefined;
              return <div key={event.eventId}>{src?.combatantId === 'hoplite' ? 'Hoplite' : currentEnemy?.name} · {floorContent.inventoryRegistry.get(src?.definitionId ?? '')?.name ?? 'An item'}</div>;
            })}</>}
            {phase === 'loot' && <><small>ENCOUNTER CLEARED · +{floorEncounters.find(candidate => candidate.id === pendingLootId)?.rewardDrachmas ?? 0} DRACHMAS</small><h2>{dropName}</h2><p>Place the shaped item on your pack. Make room first if needed.</p><button onClick={() => continueAfterLoot(false)}>Decline loot</button></>}
            {phase === 'shop' && <><small>CHARON’S MARKET</small><h2>One fixed offer</h2><p>{charonOffer.name} · {charonOffer.cost} Drachmas</p><p className="shop-balance">Your purse · {progress.drachmas} Drachmas</p>
              {progress.purchases.includes(charonOffer.id) ? <p className="shop-closed">Offer sold · Charon does not restock.</p> :
                <button disabled={progress.drachmas < charonOffer.cost} onClick={buyCharon}>Buy Bronze Aspis · {charonOffer.cost}</button>}
              <button className="play-overlay-secondary" onClick={() => { changePhase('explore'); tell(''); }}>Leave Charon</button></>}
            {phase === 'defeat' && <><small>THREAD FRAYED · {progress.threads} NODES REMAIN</small><h2>Defeat</h2><p>Returning to safe point {progress.checkpoint.x},{progress.checkpoint.y} with full HP. Cleared encounters, claimed loot and paid Drachmas remain.</p></>}
            {phase === 'gameover' && <><small>NO THREAD NODES REMAIN</small><h2>Run ended</h2><p>Nothing from this run changes FPS saves. Start a fresh floor to try again.</p><button onClick={restart}>Restart Floor 1</button></>}
            {phase === 'complete' && <><small>GUARDIAN DEFEATED · EXIT REACHED</small><h2>Floor 1 Complete</h2><p>The Bronze Gatekeeper’s seal is broken. This run is complete.</p><button onClick={restart}>Play Floor 1 again</button></>}
            {phase === 'battle-problem' && <><small>NO THREAD LOST · HP RESTORED</small><h2>Battle stopped</h2><p>{message}</p><button onClick={retryBattle}>Retry battle</button><button className="play-overlay-secondary" onClick={returnFromBattleProblem}>Adjust build</button></>}
          </div>}
        </div>
        <div className="play-controls" aria-label="Labyrinth movement">
          {motions.map(motion => <button key={motion} type="button" data-motion={motion.toLowerCase().replace(/ /g,'-')}
            disabled={phase !== 'explore'} aria-label={motion} title={motion}
            onPointerDown={event => {
              if (phase !== 'explore') return;
              event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); beginHold(motion);
            }}
            onPointerUp={() => stopHold()} onPointerCancel={() => stopHold()} onLostPointerCapture={() => stopHold()}
            onClick={event => { if (event.detail === 0) move(motion); }}><span aria-hidden="true">{motionGlyph[motion]}</span></button>)}
          {merchantVisible && <button type="button" className="play-interact" onClick={openCharon}>Talk · E</button>}
          {exitVisible && progress.cleared.includes('floor-guardian') && <button type="button" className="play-interact" onClick={finishAtExit}>Exit · E</button>}
        </div>
        <p className="play-status" role="status" aria-live="polite">{message}</p>
      </section>
      <aside className="play-enemy">
        <div className="play-resources"><span aria-label={`${progress.threads} Ariadne's Thread nodes remain`}>◇ {progress.threads}/5</span><span aria-label={`${progress.drachmas} Drachmas`}>◈ {progress.drachmas} Drachmas</span></div>
        <small>{progress.cleared.includes(enemy.id) ? 'CLEARED' : `AHEAD · ${floorEncounters.indexOf(enemy) + 1} / ${floorEncounters.length}`}</small>
        <h2>{enemy.name}</h2><strong>{formatMilli(targetHp)} HP</strong><h3>Enemy pack</h3>
        <Board state={enemy.inventory}/><hr/><h3>Floor map</h3>
        <div className="play-map" role="grid" aria-label="Floor 1 map: north safe passage, south riskier treasury, Charon, guardian and exit">
          {floorMap.flatMap((row,y) => row.map((tile,x) => {
            const key = `${x},${y}`;
            const foe = floorEncounters.find(candidate => candidate.x === x && candidate.y === y && !progress.cleared.includes(candidate.id));
            const actor = floorActors.find(candidate => candidate.x === x && candidate.y === y &&
              (candidate.kind === 'charon' || (candidate.kind === 'cache' && (!('requiresClear' in candidate) || progress.cleared.includes(candidate.requiresClear)) && !progress.collected.includes(candidate.id))));
            const routeClass = safeRoute.has(key) ? 'safe-route' : riskRoute.has(key) ? 'risk-route' : '';
            const text = position.x === x && position.y === y ? facingGlyph[facing] : foe ? foe.route === 'guardian' ? '♜' : '◆' : actor?.kind === 'charon' ? '♟' : actor?.kind === 'cache' ? '◈' : tile === 3 ? '⇩' : '';
            const description = tile === 1 ? 'Wall' : tile === 3 ? 'Floor exit' : foe ? foe.name : actor?.name ?? (routeClass === 'safe-route' ? 'Safer route' : routeClass === 'risk-route' ? 'Riskier route' : 'Passage');
            return <span key={key} data-map-cell={key} className={`${tile === 1 ? 'wall' : ''} ${routeClass} ${tile === 3 ? 'floor-exit' : ''} ${foe ? 'map-foe' : ''} ${actor?.kind === 'charon' ? 'map-charon' : ''} ${actor?.kind === 'cache' ? 'map-cache' : ''} ${position.x === x && position.y === y ? 'map-player' : ''}`}
              title={`${description} · ${x},${y}`} aria-label={`${description} · tile ${x},${y}`}>{text}</span>;
          }))}
        </div>
        <div className="play-map-legend"><span><i className="safe-key"/> North · safer</span><span><i className="risk-key"/> South · riskier</span><span>♟ Charon · ♜ Guardian · ⇩ Exit</span></div>
        <p className="play-route-note"><strong>Safe point:</strong> entrance, then Charon’s crossing. A lost Thread returns you with full HP.</p>
      </aside>
    </div>
  </main>;
}

export default function Demo({onExit}: {onExit: () => void}) {
  const [run,setRun] = useState(0);
  return <Expedition key={run} restart={() => setRun(value => value + 1)} onExit={onExit}/>;
}
