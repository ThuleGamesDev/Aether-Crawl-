import React, { useEffect, useState } from 'react';
import { ahead, content, encounters, loot, map, maxHp, simulateEncounter, starter } from '../../../autobattler/run/play01';
import { applyCommand, type Cell, type InventoryCommand, type Rotation } from '../../../autobattler/inventory';
import type { BattleResult } from '../../../autobattler/combat';
import { formatMilli } from '../fixtureReplay';
import { Board } from './Board';
import { World, asset } from './World';
import './play.css';

type Phase = 'explore' | 'battle' | 'loot' | 'victory' | 'defeat';
type Motion = 'Forward' | 'Back' | 'Turn left' | 'Turn right';
const motions: Motion[] = ['Turn left','Forward','Turn right','Back'];
const keys: Record<string,Motion> = { w:'Forward', ArrowUp:'Forward', s:'Back', ArrowDown:'Back',
  a:'Turn left', ArrowLeft:'Turn left', d:'Turn right', ArrowRight:'Turn right' };

function Expedition({restart,onExit}: {restart: () => void; onExit: () => void}) {
  const [position,setPosition] = useState({x:1,y:1});
  const [facing,setFacing] = useState(0);
  const [index,setIndex] = useState(0);
  const [board,setBoard] = useState(starter);
  const [hp,setHp] = useState(maxHp);
  const [phase,setPhase] = useState<Phase>('explore');
  const [selected,select] = useState('');
  const [message,tell] = useState('Approach the raider. Select a piece to rearrange your pack.');
  const [battle,setBattle] = useState<BattleResult>();
  const [elapsed,setElapsed] = useState(0);
  const enemy = encounters[index];
  const next = ahead(position,facing);
  const inReach = next.x===enemy.x && next.y===enemy.y;
  const editable = phase==='explore' || phase==='loot';

  function move(motion: Motion) {
    if (phase!=='explore') return;
    if (motion==='Turn left' || motion==='Turn right') {
      setFacing((facing+(motion==='Turn left'?3:1))%4); return;
    }
    const tile = ahead(position,facing,motion==='Forward'?1:-1);
    if (map[tile.y]?.[tile.x]!==0) { tell('Stone blocks the way.'); return; }
    if (tile.x===enemy.x && tile.y===enemy.y) { tell('The guardian holds this tile. Face it and choose Fight.'); return; }
    setPosition(tile); tell('Explore the passage.');
  }
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      const motion = keys[e.key];
      if (motion && !e.altKey && !e.metaKey && !e.ctrlKey) { e.preventDefault(); if (!e.repeat) move(motion); }
    };
    window.addEventListener('keydown',listener); return () => window.removeEventListener('keydown',listener);
  });
  function fight() {
    if (phase!=='explore' || !inReach) return;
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
      setHp(battle.finalStates.find(actor => actor.combatantId==='hoplite')!.hpMilli);
      if (battle.outcome.type==='victory' && battle.outcome.winnerId==='hoplite') {
        setPhase(index===0?'loot':'victory');
        if (!index) { select(loot.instanceId); tell('Choose an empty pack cell for the Venom Fang.'); }
      } else setPhase('defeat');
    },80);
    return () => clearInterval(timer);
  },[phase,battle,index]);
  function continuePassage(kept: boolean) {
    select(''); setIndex(1); setPhase('explore'); setBattle(undefined);
    tell((kept?'Venom Fang equipped. ':'Loot declined. ')+'Follow the passage east, then south.');
  }
  function command(cmd: InventoryCommand) {
    if (!editable) return false;
    const result = applyCommand(board,cmd,content.inventoryRegistry,content.inventoryRules);
    if (!result.ok) { tell(result.diagnostic); return false; }
    setBoard(result.state); return true;
  }
  function choose(cell: Cell,id?: string) {
    if (!editable) return;
    if (phase==='loot') {
      if (command({type:'Place',instance:loot,anchor:cell,rotation:0})) continuePassage(true);
    } else if (!selected || (id && id!==selected)) {
      select(id ?? ''); tell(id?'Choose an empty cell to move this piece, or rotate it.':'Select a piece first.');
    } else if (command({type:'Move',instanceId:selected,anchor:cell})) { select(''); tell('Pack updated.'); }
  }
  const events = battle?.events.filter(e => e.timeMs<=elapsed) ?? [];
  function liveHp(id: string, start: number) {
    const hits = events.filter(e => e.targetCombatantId===id && typeof e.data.hpAfterBatchMilli==='number');
    return phase==='battle' && hits.length ? Number(hits[hits.length-1].data.hpAfterBatchMilli) : start;
  }
  const acts = events.filter(e => e.type==='activation').slice(-3);
  const current = board.placements.find(p => p.instanceId===selected);
  return <main className="play01"><header><div><small>KNOSSOS / LOWER PASSAGE</small><h1>The Gateward’s Passage</h1></div><button onClick={onExit}>Main menu</button></header>
    <div className="play-layout"><aside className="play-pack"><img className="play-portrait" src={asset('assets/maze/characters/classes/hoplite.png')} alt="Hoplite portrait"/>
      <h2>Hoplite</h2><strong>{formatMilli(liveHp('hoplite',hp))} / 64 HP</strong><hr/><h3>Your pack</h3>
      <Board state={board} selected={selected} onCell={editable?choose:undefined}/>
      {phase==='explore' && current && <button onClick={() => command({type:'Rotate',instanceId:selected,rotation:((current.rotation+1)%4) as Rotation})}>Rotate piece</button>}
      {phase==='battle' && <p>Pack locked during battle</p>}</aside>
    <section className="play-center"><div className="play-scene"><World position={position} facing={facing} encounter={phase==='loot'||phase==='victory'?2:index}/>
      <span className="play-compass">{['East','South','West','North'][facing]} · {position.x},{position.y}</span>
      {(phase!=='explore'||inReach) && <div className="play-overlay">
        {phase==='explore' && <><h2>{enemy.name}</h2><button onClick={fight}>Fight</button></>}
        {phase==='battle' && <><h2>Battle · {(elapsed/1000).toFixed(1)}s</h2>{acts.map(e => {
          const src = e.source && 'combatantId' in e.source ? e.source : undefined;
          return <div key={e.eventId}>{(e.timeMs/1000).toFixed(1)}s · {src?.combatantId==='hoplite'?'Hoplite':enemy.name} · {content.inventoryRegistry.get(src?.definitionId ?? '')?.name}</div>;
        })}</>}
        {phase==='loot' && <><small>RAIDER DEFEATED</small><h2>Venom Fang</h2><p>Two vertical cells. Strikes and poisons the target. Tap your pack to equip.</p><button onClick={() => continuePassage(false)}>Decline loot</button></>}
        {(phase==='victory'||phase==='defeat') && <><h2>{phase==='victory'?'Passage cleared':'Defeat'}</h2><p>{phase==='victory'?'The Bronze Gateward falls. The passage is yours.':enemy.name+' holds the passage.'}</p><button onClick={restart}>Restart demo</button></>}
      </div>}</div>
      <div className="play-controls">{motions.map(m => <button key={m} disabled={phase!=='explore'} onClick={() => move(m)}>{m}</button>)}</div>
      <p role="status">{editable?message:phase==='battle'?'Items activate automatically.': 'Expedition ended.'}</p>
    </section>
    <aside className="play-enemy"><small>ENCOUNTER {index+1} / 2</small><h2>{enemy.name}</h2><strong>{formatMilli(phase==='loot'||phase==='victory'?0:liveHp('guardian',enemy.hp))} HP</strong><h3>Enemy pack</h3>
      <Board state={enemy.inventory}/><hr/><h3>Passage map</h3><div className="play-map" aria-label="Passage map">{map.flatMap((row,y) => row.map((wall,x) =>
        <span key={x+','+y} className={wall?'wall':''}>{position.x===x && position.y===y?['→','↓','←','↑'][facing]:enemy.x===x && enemy.y===y && phase!=='loot' && phase!=='victory'?'◆':''}</span>))}</div></aside></div>
  </main>;
}
export default function Demo({onExit}: {onExit: () => void}) {
  const [run,setRun] = useState(0);
  return <Expedition key={run} restart={() => setRun(run+1)} onExit={onExit}/>;
}
