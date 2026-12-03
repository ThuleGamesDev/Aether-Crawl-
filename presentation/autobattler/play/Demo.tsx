import React, { useEffect, useRef, useState } from 'react';
import { ahead, content, encounters, loot, map, maxHp, simulateEncounter, starter } from '../../../autobattler/run/play01';
import { applyCommand, type Cell, type InventoryCommand, type Rotation } from '../../../autobattler/inventory';
import type { BattleEvent, BattleResult } from '../../../autobattler/combat';
import { formatMilli } from '../fixtureReplay';
import { Board, boardItemTooltip } from './Board';
import { makeInventoryBoardView } from '../inventoryPresentation';
import { World, asset } from './World';
import './play.css';

type Phase = 'explore' | 'battle' | 'loot' | 'victory' | 'defeat';
type Motion = 'Forward' | 'Back' | 'Turn left' | 'Turn right';
const motions: Motion[] = ['Turn left','Forward','Turn right','Back'];
const keys: Record<string,Motion> = { w:'Forward', ArrowUp:'Forward', s:'Back', ArrowDown:'Back',
  a:'Turn left', ArrowLeft:'Turn left', d:'Turn right', ArrowRight:'Turn right' };
const motionGlyph: Record<Motion,string> = {'Turn left':'↶','Forward':'↑','Turn right':'↷','Back':'↓'};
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
  const [position,setPosition] = useState({x:1,y:1});
  const [facing,setFacing] = useState(0);
  const [index,setIndex] = useState(0);
  const [board,setBoard] = useState(starter);
  const [hp,setHp] = useState(maxHp);
  const [phase,setPhase] = useState<Phase>('explore');
  const [selected,select] = useState('');
  const [message,tell] = useState('');
  const [battle,setBattle] = useState<BattleResult>();
  const [elapsed,setElapsed] = useState(0);
  const [heroDetails,setHeroDetails] = useState(false);
  const [hoveredItem,setHoveredItem] = useState<string>();
  const hold = useRef<Hold>();
  const positionRef = useRef(position); positionRef.current = position;
  const facingRef = useRef(facing); facingRef.current = facing;
  const indexRef = useRef(index); indexRef.current = index;
  const phaseRef = useRef(phase); phaseRef.current = phase;
  const hoveredRef = useRef(hoveredItem); hoveredRef.current = hoveredItem;
  const enemy = encounters[index];
  const next = ahead(position,facing);
  const inReach = next.x===enemy.x && next.y===enemy.y;
  const editable = phase==='explore' || phase==='loot';

  function stopHold() {
    const current = hold.current;
    if (!current) return;
    if (current.timeout !== undefined) window.clearTimeout(current.timeout);
    if (current.interval !== undefined) window.clearInterval(current.interval);
    hold.current = undefined;
  }
  function announce(text: string) { tell(text); }
  function move(motion: Motion): boolean {
    if (phaseRef.current!=='explore') return false;
    if (motion==='Turn left' || motion==='Turn right') {
      facingRef.current = (facingRef.current+(motion==='Turn left'?3:1))%4;
      setFacing(facingRef.current);
      tell('');
      return true;
    }
    const tile = ahead(positionRef.current,facingRef.current,motion==='Forward'?1:-1);
    if (map[tile.y]?.[tile.x]!==0) { announce('Stone blocks the way.'); return false; }
    const target = encounters[indexRef.current];
    if (tile.x===target.x && tile.y===target.y) { announce('The guardian blocks the passage. Face it and choose Fight.'); return false; }
    positionRef.current = tile;
    setPosition(tile);
    tell('');
    return true;
  }
  function beginHold(motion: Motion, key?: string) {
    stopHold();
    if (!move(motion)) return;
    const current: Hold = {key};
    current.timeout = window.setTimeout(() => {
      if (hold.current !== current) return;
      current.interval = window.setInterval(() => {
        if (!move(motion)) stopHold();
      },190);
    },250);
    hold.current = current;
  }
  function rotateItem(id: string) {
    if (phaseRef.current!=='explore' && phaseRef.current!=='loot') return;
    const placement = board.placements.find(candidate => candidate.instanceId===id);
    if (!placement) return;
    const result = applyCommand(board,{type:'Rotate',instanceId:id,rotation:((placement.rotation+1)%4) as Rotation},content.inventoryRegistry,content.inventoryRules);
    if (!result.ok) { announce(result.diagnostic); return; }
    const instance = board.instances.find(candidate => candidate.instanceId===id);
    setBoard(result.state); select(id); announce(`${content.inventoryRegistry.get(instance?.definitionId ?? '')?.name ?? 'Item'} rotated.`);
  }
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      const game = root.current;
      const withinGame = Boolean(game && (game.contains(document.activeElement) || game.matches(':hover')));
      if (!withinGame || isFormTarget(event.target) || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const motion = keys[event.key];
      if (motion && phaseRef.current==='explore') {
        event.preventDefault();
        if (!event.repeat) beginHold(motion,event.key);
        return;
      }
      if (event.key.toLowerCase()==='r' && event.key.length===1 && (phaseRef.current==='explore'||phaseRef.current==='loot')) {
        const focused = document.activeElement instanceof HTMLElement
          ? document.activeElement.closest<HTMLElement>('.play-pack .play-board [data-item-id]')?.dataset.itemId : undefined;
        const target = focused || hoveredRef.current;
        if (target) { event.preventDefault(); rotateItem(target); }
      }
    };
    const release = (event: KeyboardEvent) => { if (hold.current?.key===event.key) stopHold(); };
    const releaseAll = () => stopHold();
    window.addEventListener('keydown',listener);
    window.addEventListener('keyup',release);
    window.addEventListener('blur',releaseAll);
    return () => {
      window.removeEventListener('keydown',listener);
      window.removeEventListener('keyup',release);
      window.removeEventListener('blur',releaseAll);
    };
  });
  useEffect(() => { if (phase!=='explore') stopHold(); },[phase]);
  useEffect(() => () => stopHold(),[]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => tell(''),2600);
    return () => window.clearTimeout(timer);
  },[message]);
  function fight() {
    if (phaseRef.current!=='explore' || !inReach) return;
    phaseRef.current = 'battle';
    stopHold();
    setBattle(simulateEncounter(board,hp,index)); setElapsed(0); select(''); setPhase('battle');
  }
  useEffect(() => {
    if (phase!=='battle' || !battle) return;
    const start = performance.now();
    const timer = window.setInterval(() => {
      const time = Math.min(battle.durationMs,(performance.now()-start)*2);
      setElapsed(time);
      if (time < battle.durationMs) return;
      clearInterval(timer);
      const won = battle.outcome.type==='victory' && battle.outcome.winnerId==='hoplite';
      setHp(won ? maxHp : battle.finalStates.find(actor => actor.combatantId==='hoplite')!.hpMilli);
      if (won) {
        phaseRef.current = index===0?'loot':'victory';
        setPhase(index===0?'loot':'victory');
        if (!index) { select(loot.instanceId); tell('Choose an empty pack cell for the Venom Fang.'); }
      } else { phaseRef.current = 'defeat'; setPhase('defeat'); }
    },80);
    return () => clearInterval(timer);
  },[phase,battle,index]);
  function continuePassage(kept: boolean) {
    select(''); setIndex(1); indexRef.current = 1; phaseRef.current='explore'; setPhase('explore'); setBattle(undefined);
    tell((kept?'Venom Fang equipped. ':'Loot declined. ')+'Follow the passage east, then south.');
  }
  function command(cmd: InventoryCommand) {
    if (!editable) return false;
    const result = applyCommand(board,cmd,content.inventoryRegistry,content.inventoryRules);
    if (!result.ok) { announce(result.diagnostic); return false; }
    setBoard(result.state); return true;
  }
  function choose(cell: Cell,id?: string) {
    if (!editable) return;
    if (phase==='loot') {
      const isPlaced = Boolean(id && board.placements.some(placement => placement.instanceId===id));
      if (isPlaced && selected!==id) { select(id ?? ''); tell(''); }
      else if (isPlaced && selected===id) {
        if (command({type:'Move',instanceId:id!,anchor:cell})) { select(''); tell(''); }
      } else if (selected && selected!==loot.instanceId) {
        if (command({type:'Move',instanceId:selected,anchor:cell})) { select(''); tell(''); }
      } else if (command({type:'Place',instance:loot,anchor:cell,rotation:0})) continuePassage(true);
    } else if (!selected || (id && id!==selected)) {
      select(id ?? '');
      if (id) tell('');
    } else if (command({type:'Move',instanceId:selected,anchor:cell})) { select(''); tell(''); }
  }
  const events = battle?.events.filter(event => event.timeMs<=elapsed) ?? [];
  function liveHp(id: string, start: number) {
    if (phase==='defeat' && battle) return battle.finalStates.find(actor => actor.combatantId===id)?.hpMilli ?? start;
    const hits = events.filter(event => event.targetCombatantId===id && typeof event.data.hpAfterBatchMilli==='number');
    return phase==='battle' && hits.length ? Number(hits[hits.length-1].data.hpAfterBatchMilli) : start;
  }
  const acts = events.filter(event => event.type==='activation').slice(-3);
  const cues = events.flatMap(event => {
    const text = cueText(event,events);
    return text ? [{event,text}] : [];
  }).slice(-3);
  const current = board.placements.find(placement => placement.instanceId===selected);
  const selectedView = makeInventoryBoardView(board,content.inventoryRegistry).items.find(item => item.instance.instanceId===selected);
  const heroHp = formatMilli(liveHp('hoplite',hp));
  const hpTooltip = `Hoplite · ${heroHp} / 64 HP · ${formatMilli(content.ruleset.maxStaminaMilli)} max stamina · items activate automatically in combat.`;
  return <main className="play01" ref={root} tabIndex={-1}>
    <header><div><small>KNOSSOS / LOWER PASSAGE</small><h1>The Gateward’s Passage</h1></div><button onClick={onExit}>Main menu</button></header>
    <div className="play-layout">
      <aside className="play-pack">
        <img className="play-portrait" src={asset('assets/maze/characters/classes/hoplite.png')} alt="Hoplite portrait"/>
        <h2>Hoplite</h2>
        <button className={`play-hero-stats${heroDetails?' details-open':''}`} type="button" aria-label={hpTooltip}
          aria-pressed={heroDetails} data-tooltip={hpTooltip} data-tooltip-align="left" title={hpTooltip} onClick={() => setHeroDetails(open => !open)}>
          <span aria-hidden="true">♥</span> {heroHp} / 64 HP
        </button>
        <hr/><h3>Your pack</h3>
        <Board state={board} selected={selected} onCell={editable?choose:undefined} onRotate={editable?rotateItem:undefined}
          onItemHover={setHoveredItem}/>
        {editable && current && selectedView && <>
          <p className="play-selected-detail">{boardItemTooltip(selectedView)}</p>
          <button className="play-touch-rotate" type="button" aria-label="Rotate selected item" onClick={() => rotateItem(selected)}>
            Rotate ↻
          </button>
        </>}
        {phase==='battle' && <p className="play-lock">▣ Pack locked</p>}
      </aside>
      <section className="play-center">
        <div className="play-scene">
          <World position={position} facing={facing} encounter={phase==='loot'||phase==='victory'?2:index}/>
          <span className="play-compass" aria-label={`Facing ${['East','South','West','North'][facing]}; tile ${position.x}, ${position.y}`}>
            <span aria-hidden="true">{['→','↓','←','↑'][facing]}</span> {['East','South','West','North'][facing]} · {position.x},{position.y}
          </span>
          {phase==='battle' && cues.length>0 && <div className="play-cues" aria-label="Combat effects" aria-live="off">
            {cues.map(({event,text}) => <div key={event.eventId} className={event.targetCombatantId==='hoplite'?'to-hero':'to-enemy'} data-event-id={event.eventId}>
              <span>{event.targetCombatantId==='hoplite'?'←':'→'}</span> {text}
            </div>)}
          </div>}
          {(phase!=='explore'||inReach) && <div className="play-overlay">
            {phase==='explore' && <><h2>{enemy.name}</h2><button onClick={fight}>Fight</button></>}
            {phase==='battle' && <><h2>Battle · {(elapsed/1000).toFixed(1)}s</h2>{acts.map(event => {
              const src = event.source && 'combatantId' in event.source ? event.source : undefined;
              return <div key={event.eventId}>{src?.combatantId==='hoplite'?'Hoplite':enemy.name} · {content.inventoryRegistry.get(src?.definitionId ?? '')?.name ?? 'An item'}</div>;
            })}</>}
            {phase==='loot' && <><small>RAIDER DEFEATED</small><h2>Venom Fang</h2><p>Two cells · strikes and poisons. Tap an empty pack cell to equip.</p><button onClick={() => continuePassage(false)}>Decline loot</button></>}
            {(phase==='victory'||phase==='defeat') && <><h2>{phase==='victory'?'Passage cleared':'Defeat'}</h2><p>{phase==='victory'?'The Bronze Gateward falls. The passage is yours.':enemy.name+' holds the passage.'}</p><button onClick={restart}>Restart demo</button></>}
          </div>}
        </div>
        <div className="play-controls" aria-label="Labyrinth movement">
          {motions.map(motion => <button key={motion} type="button" data-motion={motion.toLowerCase().replace(/ /g,'-')}
            disabled={phase!=='explore'} aria-label={motion} title={motion}
            onPointerDown={event => {
              if (phase!=='explore') return;
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              beginHold(motion);
            }}
            onPointerUp={() => stopHold()}
            onPointerCancel={() => stopHold()}
            onLostPointerCapture={() => stopHold()}
            onClick={event => { if (event.detail===0) move(motion); }}>
            <span aria-hidden="true">{motionGlyph[motion]}</span>
          </button>)}
        </div>
        <p className="play-status" role="status" aria-live="polite">{message}</p>
      </section>
      <aside className="play-enemy">
        <small>ENCOUNTER {index+1} / 2</small><h2>{enemy.name}</h2>
        <strong>{formatMilli(phase==='loot'||phase==='victory'?0:liveHp('guardian',enemy.hp))} HP</strong><h3>Enemy pack</h3>
        <Board state={enemy.inventory}/><hr/><h3>Passage map</h3>
        <div className="play-map" aria-label="Passage map">{map.flatMap((row,y) => row.map((wall,x) =>
          <span key={x+','+y} className={wall?'wall':''}>{position.x===x && position.y===y?['→','↓','←','↑'][facing]:enemy.x===x && enemy.y===y && phase!=='loot' && phase!=='victory'?'◆':''}</span>))}</div>
      </aside>
    </div>
  </main>;
}
export default function Demo({onExit}: {onExit: () => void}) {
  const [run,setRun] = useState(0);
  return <Expedition key={run} restart={() => setRun(run+1)} onExit={onExit}/>;
}
