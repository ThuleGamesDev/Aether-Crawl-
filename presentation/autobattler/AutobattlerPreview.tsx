import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  type BattleEvent,
  type ItemBattleStats,
} from '../../autobattler/combat';
import type {
  BattleEffect,
  BattleItemTier,
  CombatantSnapshot,
  InventoryItemDefinition,
} from '../../autobattler/content';
import type { InventoryRegistry, ItemInstance } from '../../autobattler/inventory';
import { classPortraits, getEnemyVisualPath } from '../../data/assetRegistry';
import { resolveAssetUrl } from '../../services/assetUrl';
import { itemArtworkPath } from './itemArtwork';
import {
  advanceReplayTime,
  buildReplayTimeline,
  deriveReplayFrame,
  ENEMY_COMBATANT_ID,
  formatMilli,
  getFixtureReplay,
  getOutcomeLabel,
  HERO_COMBATANT_ID,
  type ItemTimerFrame,
  type ReplayCombatantFrame,
  type ReplayFrame,
  type ReplayStatus,
} from './fixtureReplay';
import {
  makeFootprintPreview,
  makeInventoryBoardView,
  type BoardItemView,
  type InventoryBoardView,
} from './inventoryPresentation';
import { makeItemTooltipData } from './itemTooltipData';
import './autobattler.css';

type MobileTab = 'battle' | 'inventory' | 'details';
const RARITY_TONE: Record<string, string> = {
  common: '#b28a5d', uncommon: '#69aaa8', rare: '#aa83df', epic: '#df9550', mythic: '#e5c46e',
};
const AFFINITY_MARK: Record<string, string> = {
  storm: 'ϟ', fire: '♨', earth: '⛰', water: '≈', nature: '❧', spirit: '◉', light: '✦', war: '⚔',
};

function romanTier(tier: number): string {
  return ['I', 'II', 'III', 'IV', 'V'][tier - 1] ?? String(tier);
}

function formatBattleTime(value: number): string {
  const totalSeconds = Math.floor(Math.max(0, value) / 1_000);
  return `${String(Math.floor(totalSeconds / 60)).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

function ItemArtwork({ definitionId, name, className = '' }: { definitionId: string; name: string; className?: string }) {
  const path = itemArtworkPath(definitionId);
  return <img
    className={`ab-item-art ${className}`}
    src={path ? resolveAssetUrl(path) : undefined}
    alt={name}
    draggable={false}
    loading="eager"
    decoding="async"
  />;
}

export function RarityIndicator({ rarity, compact = false }: { rarity: string; compact?: boolean }) {
  return <span className={`ab-rarity ${compact ? 'is-compact' : ''}`} style={{ '--rarity-tone': RARITY_TONE[rarity] ?? RARITY_TONE.common } as React.CSSProperties}>
    <i aria-hidden="true" />{!compact && <span>{rarity}</span>}
  </span>;
}

export function AffinityIndicator({ affinity, compact = false }: { affinity: string; compact?: boolean }) {
  return <span className={`ab-affinity ${compact ? 'is-compact' : ''}`} title={`${affinity} affinity`} aria-label={`${affinity} affinity`}>
    <b aria-hidden="true">{AFFINITY_MARK[affinity] ?? '◇'}</b>{!compact && <span>{affinity}</span>}
  </span>;
}

function TierIndicator({ tier }: { tier: number }) {
  return <span className="ab-tier-indicator" aria-label={`Tier ${tier}`}>{romanTier(tier)}</span>;
}

export function InventoryItem({
  item,
  boardItem,
  isArtworkCell,
  isSelected,
  onSelect,
  onHover,
  onLeave,
}: {
  item: ItemInstance;
  boardItem?: BoardItemView;
  isArtworkCell: boolean;
  isSelected: boolean;
  onSelect: (instanceId: string) => void;
  onHover?: (instanceId: string | null) => void;
  onLeave?: () => void;
}) {
  const name = boardItem?.definition.name ?? item.definitionId.replace(/_/g, ' ');
  const rarity = boardItem?.definition.rarity ?? 'common';
  const affinity = boardItem?.definition.affinities[0];
  return <button
    type="button"
    className={`ab-inventory-item rarity-${rarity} ${isSelected ? 'is-selected' : ''} ${isArtworkCell ? 'has-artwork' : 'is-footprint-cell'}`}
    style={{ '--rarity-tone': RARITY_TONE[rarity] ?? RARITY_TONE.common } as React.CSSProperties}
    data-item-id={item.instanceId}
    aria-label={`${name}, tier ${item.tier}, ${rarity}${isArtworkCell ? ', select item details' : ', footprint cell'}`}
    aria-pressed={isSelected}
    onClick={() => onSelect(item.instanceId)}
    onMouseEnter={() => onHover?.(item.instanceId)}
    onMouseLeave={onLeave}
    onFocus={() => onHover?.(item.instanceId)}
    onBlur={onLeave}
    title={`${name} · Tier ${item.tier}`}
  >
    {isArtworkCell && boardItem && <>
      <ItemArtwork definitionId={item.definitionId} name={name} />
      <TierIndicator tier={item.tier} />
      <RarityIndicator rarity={rarity} compact />
      {affinity && <span className="ab-item-affinity" aria-label={`${affinity} affinity`}>{AFFINITY_MARK[affinity] ?? '◇'}</span>}
    </>}
    {!isArtworkCell && <span className="ab-footprint-etch" aria-hidden="true" />}
  </button>;
}

export function ItemFootprintPreview({
  definition,
  rotation = 0,
}: {
  definition: InventoryItemDefinition;
  rotation?: 0 | 1 | 2 | 3;
}) {
  const preview = makeFootprintPreview(definition, rotation);
  const totalCells = preview.width * preview.height;
  return <div
    className="ab-footprint-preview"
    role="img"
    aria-label={`${definition.name} footprint, ${definition.footprint.length} cells, ${rotation * 90} degree rotation${preview.markers.length ? `, ${preview.markers.length} geometric markers` : ''}`}
    style={{ gridTemplateColumns: `repeat(${preview.width}, minmax(12px, 22px))`, gridTemplateRows: `repeat(${preview.height}, minmax(12px, 22px))` }}
  >
    {Array.from({ length: totalCells }, (_, index) => {
      const x = index % preview.width;
      const y = Math.floor(index / preview.width);
      const cellX = x - preview.offsetX;
      const cellY = y - preview.offsetY;
      const isItem = preview.cells.some(cell => cell.x === cellX && cell.y === cellY);
      const isMarker = preview.markers.some(cell => cell.x === cellX && cell.y === cellY);
      return <span key={`${x}:${y}`} className={`${isItem ? 'is-item-cell' : ''} ${isMarker ? 'is-marker-cell' : ''}`} />;
    })}
    {preview.markers.some(marker => marker.x < 0 || marker.y < 0 || marker.x >= preview.width - preview.offsetX || marker.y >= preview.height - preview.offsetY) &&
      <span className="ab-marker-caption">Markers extend beyond the footprint</span>}
  </div>;
}

export function InventoryBoard({
  view,
  selectedItemId,
  onSelect,
  onHover,
  onLeave,
}: {
  view: InventoryBoardView;
  selectedItemId: string | null;
  onSelect: (instanceId: string) => void;
  onHover: (instanceId: string | null) => void;
  onLeave: () => void;
}) {
  const itemViews = new Map(view.items.map(item => [item.instance.instanceId, item]));
  const instanceById = new Map(view.items.map(item => [item.instance.instanceId, item.instance]));
  const artworkCells = new Map<string, string>();
  view.items.forEach(item => {
    const artworkCellIndex = Math.floor((item.occupiedCells.length - 1) / 2);
    const artworkCell = item.occupiedCells[artworkCellIndex];
    if (artworkCell) artworkCells.set(`${artworkCell.x},${artworkCell.y}`, item.instance.instanceId);
  });
  const allBoardCells = Array.from({ length: view.width * view.height }, (_, index) => ({
    x: index % view.width,
    y: Math.floor(index / view.width),
  }));
  const boardCell = (x: number, y: number) => (
    <div key={`cell-${x}-${y}`} className={`ab-board-cell ${view.unlockedCells.has(`${x},${y}`) ? 'is-unlocked' : 'is-locked'}`} style={{ gridColumn: x + 1, gridRow: y + 1 }} aria-hidden="true">
      {!view.unlockedCells.has(`${x},${y}`) && <span>·</span>}
    </div>
  );
  return <div className="ab-board-wrap">
    <div className="ab-board-topline"><span>Hoplite inventory</span><span>{view.width}×{view.height} · {view.unlockedCells.size} open cells</span></div>
    <div className="ab-inventory-board" role="group" aria-label="Six by five inventory board">
      {allBoardCells.map(cell => boardCell(cell.x, cell.y))}
      {[...view.markerOwners].flatMap(([key, owners]) => {
        const [x, y] = key.split(',').map(Number);
        return [<span key={`marker-${key}`} className="ab-board-marker" style={{ gridColumn: x + 1, gridRow: y + 1 }} title={`Geometric marker from ${owners.join(', ')}`} aria-label="Geometric marker" />];
      })}
      {view.items.flatMap(boardItem => boardItem.occupiedCells.map((cell, index) => {
        const id = boardItem.instance.instanceId;
        const key = `${cell.x},${cell.y}`;
        const item = instanceById.get(id)!;
        return <span key={`item-wrap-${id}-${key}`} className="ab-board-item-slot" style={{ gridColumn: cell.x + 1, gridRow: cell.y + 1 }}>
          <InventoryItem
            item={item}
            boardItem={boardItem}
            isArtworkCell={artworkCells.get(key) === id}
            isSelected={selectedItemId === id}
            onSelect={onSelect}
            onHover={onHover}
            onLeave={onLeave}
          />
          {index === 0 && <span className="ab-board-item-sr">{boardItem.definition.name}</span>}
        </span>;
      }))}
      {view.items.length === 0 && <span className="ab-board-empty">Place an item to see its shape.</span>}
    </div>
    <div className="ab-board-legend"><span><i className="is-open" /> Open</span><span><i className="is-locked" /> Sealed</span><span><i className="is-marker" /> Geometry marker</span></div>
  </div>;
}

export function StagingArea({
  view,
  registry,
  capacity,
  selectedItemId,
  onSelect,
}: {
  view: InventoryBoardView;
  registry: InventoryRegistry;
  capacity: number;
  selectedItemId: string | null;
  onSelect: (instanceId: string) => void;
}) {
  const slots = Array.from({ length: capacity }, (_, index) => view.stagedItems[index]);
  return <section className="ab-staging" aria-label="Staging area">
    <div className="ab-section-title"><h3>Staging area</h3><span>{view.stagedItems.length}/{capacity} · dormant</span></div>
    <div className="ab-staging-slots">
      {slots.map((item, index) => {
        if (!item) return <div key={`empty-${index}`} className="ab-staging-slot is-empty" aria-label={`Empty staging slot ${index + 1}`}><span>◇</span></div>;
        const registryItem = registry.get(item.definitionId);
        const rarity = registryItem?.rarity ?? 'common';
        const name = registryItem?.name ?? item.definitionId.replace(/_/g, ' ');
        return <button
          key={item.instanceId}
          className={`ab-staging-slot rarity-${rarity} ${selectedItemId === item.instanceId ? 'is-selected' : ''}`}
          type="button"
          style={{ '--rarity-tone': RARITY_TONE[rarity] } as React.CSSProperties}
          aria-label={`${name}, tier ${item.tier}, staged`}
          aria-pressed={selectedItemId === item.instanceId}
          onClick={() => onSelect(item.instanceId)}
        >
          <ItemArtwork definitionId={item.definitionId} name={name} />
          <span className="ab-stage-name">{name}</span>
          <TierIndicator tier={item.tier} />
        </button>;
      })}
    </div>
    <p className="ab-note">Staged items do not activate in this battle fixture.</p>
  </section>;
}

export function ResourceBars({
  frame,
  label,
}: {
  frame: ReplayCombatantFrame;
  label: string;
}) {
  const hp = Math.max(0, Math.min(100, frame.hpMilli / Math.max(1, frame.maxHpMilli) * 100));
  const stamina = Math.max(0, Math.min(100, frame.staminaMilli / Math.max(1, frame.maxStaminaMilli) * 100));
  const armor = Math.max(0, Math.min(100, frame.armorMilli / Math.max(1, frame.maxHpMilli) * 100));
  return <div className="ab-resource-bars" aria-label={`${label} resources`}>
    <div className="ab-resource-line hp-line"><div><span>HP</span><strong>{formatMilli(frame.hpMilli)}<i>/</i>{formatMilli(frame.maxHpMilli)}</strong></div><span className="ab-meter"><i style={{ width: `${hp}%` }} /></span></div>
    <div className="ab-resource-line stamina-line"><div><span>Stamina</span><strong>{formatMilli(frame.staminaMilli)}<i>/</i>{formatMilli(frame.maxStaminaMilli)}</strong></div><span className="ab-meter"><i style={{ width: `${stamina}%` }} /></span></div>
    <div className="ab-resource-line armor-line"><div><span>Armor</span><strong>{formatMilli(frame.armorMilli)}</strong></div><span className="ab-meter"><i style={{ width: `${armor}%` }} /></span></div>
    <div className="ab-status-row" aria-label={`${label} active status effects`}>
      {frame.statuses.length ? frame.statuses.map(status => <StatusChip key={status.key} status={status} />) : <span className="ab-status-empty">No active effects</span>}
    </div>
  </div>;
}

function StatusChip({ status }: { status: ReplayStatus }) {
  return <span className={`ab-status-chip ${status.kind === 'modifier' ? 'is-modifier' : ''}`}>{status.status}{status.stacks > 1 ? ` ×${status.stacks}` : ''}</span>;
}

export function HeroPresentation({
  snapshot,
  frame,
}: {
  snapshot: CombatantSnapshot;
  frame: ReplayCombatantFrame;
}) {
  return <article className="ab-combatant-card hero-card">
    <div className="ab-portrait-frame hero-portrait">
      <img src={resolveAssetUrl(classPortraits.PALADIN)} alt="Hoplite hero portrait" draggable={false} />
      <span className="ab-class-mark">ΑΣ</span>
    </div>
    <div className="ab-combatant-info">
      <div className="ab-combatant-kicker">Fixture build · R1B simulator</div>
      <h2>Hoplite</h2>
      <p className="ab-combatant-subtitle">Athena’s Vanguard <span>LV 8</span></p>
      <ResourceBars frame={frame} label="Hoplite" />
    </div>
    <span className="ab-combatant-id">{snapshot.activeItems.length} active items · {snapshot.inventory.stagingIds.length} staged</span>
  </article>;
}

export function EnemyPresentation({
  snapshot,
  frame,
}: {
  snapshot: CombatantSnapshot;
  frame: ReplayCombatantFrame;
}) {
  return <article className="ab-combatant-card enemy-card">
    <div className="ab-portrait-frame enemy-portrait">
      <img src={resolveAssetUrl(getEnemyVisualPath('bronze_gateward') ?? '/assets/maze/enemies/bronze_gateward.png')} alt="Bronze Gateward battle sprite" draggable={false} />
      <span className="ab-enemy-rank">ELITE</span>
    </div>
    <div className="ab-combatant-info">
      <div className="ab-combatant-kicker">Labyrinth guardian · test build</div>
      <h2>Bronze Gateward</h2>
      <p className="ab-combatant-subtitle">Minoan Automaton <span>LV 7</span></p>
      <ResourceBars frame={frame} label="Bronze Gateward" />
    </div>
    <span className="ab-combatant-id">{snapshot.activeItems.length} active items · fixed seed</span>
  </article>;
}

export function ItemActivationTimer({
  instanceId,
  item,
  timer,
  timeMs,
}: {
  instanceId: string;
  item: InventoryItemDefinition;
  timer?: ItemTimerFrame;
  timeMs: number;
}) {
  const remaining = timer ? Math.max(0, timer.dueAtMs - timeMs) : 0;
  const progress = timer ? Math.max(0, Math.min(1, 1 - remaining / timer.durationMs)) : 0;
  const ready = Boolean(timer && remaining <= 0);
  return <div className={`ab-timer-chip ${ready ? 'is-ready' : ''}`} data-instance-id={instanceId} aria-label={`${item.name}: ${ready ? 'ready' : timer ? `${(remaining / 1_000).toFixed(1)} seconds remaining` : 'waiting for first activation'}`}>
    <span className="ab-timer-art" style={{ '--timer-progress': `${progress * 100}%` } as React.CSSProperties}><ItemArtwork definitionId={item.id} name={item.name} /></span>
    <span><b>{item.name}</b><small>{ready ? 'READY' : timer ? `${(remaining / 1_000).toFixed(1)}s` : 'WAITING'}</small></span>
  </div>;
}

function batchSummary(events: readonly BattleEvent[]): string {
  const meaningful = events.filter(event => ['activation', 'activationRejected', 'damage', 'healing', 'armorGained', 'statusApplied', 'statusTick', 'battleEnd', 'simulationError'].includes(event.type));
  if (!meaningful.length) return 'Waiting for the first event batch';
  const entries = [
    [`${meaningful.filter(event => event.type === 'activation').length}`, 'activations'],
    [`${meaningful.filter(event => event.type === 'damage').length}`, 'hits resolved'],
    [`${meaningful.filter(event => event.type === 'healing').length}`, 'heals'],
    [`${meaningful.filter(event => event.type === 'armorGained').length}`, 'armor gains'],
    [`${meaningful.filter(event => event.type === 'statusApplied' || event.type === 'statusTick').length}`, 'status events'],
  ].filter(([count]) => count !== '0');
  if (meaningful.some(event => event.type === 'simulationError')) return 'Simulator reported a technical error';
  if (meaningful.some(event => event.type === 'battleEnd')) return 'Battle resolved by the deterministic simulator';
  return entries.length ? entries.map(([count, label]) => `${count} ${label}`).join(' · ') : 'Scheduled regeneration / timer batch';
}

export function BattleControls({
  playing,
  speed,
  timeMs,
  durationMs,
  onPlayPause,
  onRestart,
  onSpeedChange,
}: {
  playing: boolean;
  speed: 1 | 2 | 4;
  timeMs: number;
  durationMs: number;
  onPlayPause: () => void;
  onRestart: () => void;
  onSpeedChange: (speed: 1 | 2 | 4) => void;
}) {
  return <div className="ab-battle-controls" aria-label="Replay controls">
    <button className="ab-control-primary" type="button" onClick={onPlayPause} aria-label={playing ? 'Pause replay' : 'Play replay'}>
      <span aria-hidden="true">{playing ? 'Ⅱ' : '▶'}</span>{playing ? 'Pause' : 'Play'}
    </button>
    <button className="ab-control-restart" type="button" onClick={onRestart} aria-label="Restart replay"><span aria-hidden="true">↻</span> Restart</button>
    <div className="ab-speed-controls" role="group" aria-label="Replay speed">
      {([1, 2, 4] as const).map(value => <button key={value} type="button" aria-pressed={speed === value} onClick={() => onSpeedChange(value)}>{value}×</button>)}
    </div>
    <div className="ab-playback-time" aria-live="off"><strong>{formatBattleTime(timeMs)}</strong><i>/</i>{formatBattleTime(durationMs)}</div>
  </div>;
}

export function BattleArena({
  hero,
  enemy,
  content,
  frame,
  timeMs,
  durationMs,
  playing,
  speed,
  timers,
  onPlayPause,
  onRestart,
  onSpeedChange,
}: {
  hero: CombatantSnapshot;
  enemy: CombatantSnapshot;
  content: ReturnType<typeof getFixtureReplay>['content'];
  frame: ReplayFrame;
  timeMs: number;
  durationMs: number;
  playing: boolean;
  speed: 1 | 2 | 4;
  timers: ReadonlyMap<string, ItemTimerFrame>;
  onPlayPause: () => void;
  onRestart: () => void;
  onSpeedChange: (speed: 1 | 2 | 4) => void;
}) {
  const heroFrame = frame.combatants[hero.combatantId];
  const enemyFrame = frame.combatants[enemy.combatantId];
  return <section className="ab-battle-arena" aria-label="Deterministic battle replay" data-duration-ms={durationMs} data-current-time-ms={timeMs}>
    <div className="ab-arena-head"><span>THE LABYRINTH</span><b>FLOOR III</b><span>FIXTURE REPLAY</span></div>
    <div className="ab-arena-duel" style={{ backgroundImage: `linear-gradient(180deg,rgba(10,11,12,.35),rgba(8,8,9,.71)),url("${resolveAssetUrl('/assets/maze/static_art/surfaces/minoan_wall_a.png')}")` }}>
      {heroFrame && <HeroPresentation snapshot={hero} frame={heroFrame} />}
      <div className="ab-vs-mark" aria-hidden="true"><span>VS</span><i /></div>
      {enemyFrame && <EnemyPresentation snapshot={enemy} frame={enemyFrame} />}
    </div>
    <div className="ab-arena-statusline"><span className={playing ? 'is-live' : ''}><i />{playing ? 'Replay in motion' : timeMs >= durationMs ? 'Replay complete' : 'Replay paused'}</span><b>{batchSummary(frame.eventBatch)}</b></div>
    <BattleControls
      playing={playing}
      speed={speed}
      timeMs={timeMs}
      durationMs={durationMs}
      onPlayPause={onPlayPause}
      onRestart={onRestart}
      onSpeedChange={onSpeedChange}
    />
    <div className="ab-timer-rail" aria-label="Item activation timers">
      <div className="ab-section-title"><h3>Activation timers</h3><span>from simulator events</span></div>
      {hero.activeItems.filter(item => item.cooldownMs !== undefined).map(item => {
        const inventoryDefinition = hero.inventory.instances.find(instance => instance.instanceId === item.instanceId);
        const itemDefinition = inventoryDefinition && content.getInventoryDefinition(inventoryDefinition.definitionId);
        if (!itemDefinition) return null;
        return <ItemActivationTimer
          key={item.instanceId}
          instanceId={item.instanceId}
          item={itemDefinition}
          timer={timers.get(item.instanceId)}
          timeMs={timeMs}
        />;
      })}
    </div>
  </section>;
}

function getTier(content: ReturnType<typeof getFixtureReplay>['content'], item: ItemInstance): BattleItemTier | undefined {
  return content.getBattleItem(item.definitionId)?.tiers.find(tier => tier.tier === item.tier);
}

export function ItemTooltip({
  item,
  definition,
  tier,
  rotation,
  onBack,
}: {
  item: ItemInstance | undefined;
  definition: InventoryItemDefinition | undefined;
  tier: BattleItemTier | undefined;
  rotation: 0 | 1 | 2 | 3;
  onBack?: () => void;
}) {
  if (!item || !definition || !tier) return <section className="ab-item-tooltip is-empty"><div className="ab-section-title"><h3>Item details</h3></div><p>Select an item from the board or staging area to inspect its fixture data.</p></section>;
  const data = makeItemTooltipData(definition, tier, rotation);
  const description = tier.effects;
  return <section className="ab-item-tooltip" aria-label={`${definition.name} item details`}>
    <div className="ab-tooltip-header">
      <ItemArtwork definitionId={definition.id} name={definition.name} />
      <div><span className="ab-combatant-kicker">Selected fixture item</span><h3>{definition.name}</h3><div className="ab-rarity-affinities"><RarityIndicator rarity={definition.rarity} />{definition.affinities.map(affinity => <AffinityIndicator key={affinity} affinity={affinity} />)}</div></div>
    </div>
    <div className="ab-tooltip-specs">
      <div><span>Tier</span><strong>{romanTier(data.tier)}</strong></div>
      <div><span>Shape</span><strong>{data.shape}</strong></div>
      {data.damage && <div><span>Damage</span><strong>{data.damage}{data.damageType ? ` ${data.damageType}` : ''}</strong></div>}
      {data.cooldown && <div><span>Cooldown</span><strong>{data.cooldown}</strong></div>}
      {data.initialDelay && <div><span>First delay</span><strong>{data.initialDelay}</strong></div>}
      {data.staminaCost && <div><span>Stamina cost</span><strong>{data.staminaCost}</strong></div>}
      {data.armor && <div><span>Armor</span><strong>{data.armor}</strong></div>}
      {data.healing && <div><span>Healing</span><strong>{data.healing}</strong></div>}
    </div>
    <div className="ab-tooltip-footprint-row"><div><span className="ab-detail-label">Footprint · {data.rotation * 90}°</span><ItemFootprintPreview definition={definition} rotation={data.rotation} /></div>
      <div className="ab-affinity-row"><span className="ab-detail-label">Affinity</span>{definition.affinities.map(affinity => <AffinityIndicator key={affinity} affinity={affinity} />)}</div>
    </div>
    {description.length > 0 && <div className="ab-effect-list"><span className="ab-detail-label">Effects</span>{description.map((effect, index) => <p key={`${effect.id}-${index}`}><i>{effect.trigger}</i>{' · '}{describeFixtureEffect(effect)}</p>)}</div>}
    <div className="ab-trigger-list"><span className="ab-detail-label">Trigger conditions</span>{data.triggerConditions.length ? data.triggerConditions.map(condition => <span key={condition}>{condition}</span>) : <span>Passive content · no activation trigger</span>}</div>
    {data.markerCount > 0 && <p className="ab-preview-note">Geometric markers are displayed as preview data only; this fixture does not enable a synergy rule.</p>}
    {onBack && <button className="ab-back-button" type="button" onClick={onBack}>Return to inventory</button>}
  </section>;
}

function describeFixtureEffect(effect: BattleEffect): string {
  const action = effect.action;
  if (action.type === 'damage') {
    const amount = 'amountMilli' in action ? formatMilli(action.amountMilli) : `${formatMilli(action.minAmountMilli)}–${formatMilli(action.maxAmountMilli)}`;
    return `Deal ${amount} ${action.damageType} damage to the ${action.target}`;
  }
  if (action.type === 'heal') return `Restore ${formatMilli(action.amountMilli)} health to the ${action.target}`;
  if (action.type === 'grantArmor') return `Grant ${formatMilli(action.amountMilli)} armor to the ${action.target}`;
  if (action.type === 'applyStatus') return `Apply ${action.stacks} ${action.status} stack${action.stacks === 1 ? '' : 's'} to the ${action.target}`;
  if (action.type === 'modifyStat') return `Change activation rate by ${(action.amountBps / 100).toFixed(0)}% for ${(action.durationMs / 1_000).toFixed(1)}s`;
  if (action.type === 'gainResource') return `Restore ${formatMilli(action.amountMilli)} ${action.resource} to the ${action.target}`;
  if (action.type === 'removeStatus') return `Remove ${action.stacks === 'all' ? 'all' : action.stacks} ${action.status} stack${action.stacks === 1 ? '' : 's'} from the ${action.target}`;
  if (action.type === 'convertStat') {
    const source = action.source.type === 'ownerArmor' ? 'current armor'
      : action.source.type === 'eventEffectiveHealing' ? 'effective healing'
        : `${action.source.status} stacks`;
    const output = action.output.type === 'damage'
      ? `${action.output.damageType} damage to the ${action.output.target}`
      : `${action.output.type === 'heal' ? 'healing' : 'armor'} to the ${action.output.target}`;
    return `Convert ${source} to ${output} at ${action.numerator}:${action.denominator}`;
  }
  return `Request an extra activation of ${action.select === 'eachMatch' ? 'each matching' : 'the first matching'} ${action.selector.geometry} item`;
}

export function ItemContributionSummary({
  battleResult,
  playerId,
  definitions,
}: {
  battleResult: ReturnType<typeof getFixtureReplay>['battleResult'];
  playerId: string;
  definitions: ReadonlyMap<string, InventoryItemDefinition>;
}) {
  const rows = battleResult.itemStats.filter(stat => stat.combatantId === playerId);
  const total = (key: keyof ItemBattleStats) => rows.reduce((sum, row) => sum + Number(row[key]), 0);
  return <div className="ab-contribution-summary">
    <div className="ab-contribution-totals">
      <div><span>Effective damage</span><strong>{formatMilli(total('effectiveHpDamageMilli'))}</strong></div>
      <div><span>Armor generated</span><strong>{formatMilli(total('armorGeneratedMilli'))}</strong></div>
      <div><span>Healing</span><strong>{formatMilli(total('effectiveHealingMilli'))}</strong></div>
      <div><span>Overkill</span><strong>{formatMilli(total('overkillMilli'))}</strong></div>
      <div><span>Overheal</span><strong>{formatMilli(total('overhealMilli'))}</strong></div>
      <div><span>Activations</span><strong>{total('acceptedActivations')} <i>·</i> {total('failedActivationAttempts')} rejected</strong></div>
    </div>
    <div className="ab-item-contributions" aria-label="Damage and support by item">
      {rows.map(row => {
        const definition = definitions.get(row.definitionId);
        return <div className="ab-contribution-row" key={row.itemInstanceId}>
          <span className="ab-contribution-icon">{definition && <ItemArtwork definitionId={definition.id} name={definition.name} />}</span>
          <span className="ab-contribution-name">{definition?.name ?? row.definitionId}</span>
          <span className="ab-contribution-values">
            <b>{formatMilli(row.rawDamageMilli)} raw</b>
            <b>{formatMilli(row.effectiveHpDamageMilli)} effective</b>
            {row.armorGeneratedMilli > 0 && <b>{formatMilli(row.armorGeneratedMilli)} armor</b>}
            {row.effectiveHealingMilli > 0 && <b>{formatMilli(row.effectiveHealingMilli)} healed</b>}
            <small>{row.acceptedActivations} activations · {row.failedActivationAttempts} rejected · {formatMilli(row.overkillMilli)} overkill · {formatMilli(row.overhealMilli)} overheal</small>
          </span>
        </div>;
      })}
      {!rows.length && <p>No item activations were recorded for this build.</p>}
    </div>
  </div>;
}

export function BattleResultPanel({
  battleResult,
  playerId,
  definitions,
}: {
  battleResult: ReturnType<typeof getFixtureReplay>['battleResult'];
  playerId: string;
  definitions: ReadonlyMap<string, InventoryItemDefinition>;
}) {
  const outcome = battleResult.outcome;
  if (outcome.type === 'simulationError') return <section className="ab-result-panel is-error" aria-label="Simulation error" role="alert">
    <div className="ab-result-heading"><span>SIMULATOR DIAGNOSTIC</span><h3>Simulation Error</h3></div>
    <p>{outcome.code}</p><small>{outcome.diagnostic}</small>
  </section>;
  return <section className={`ab-result-panel result-${outcome.type}`} aria-label="Battle result">
    <div className="ab-result-heading"><span>RECORDED SIMULATOR RESULT</span><h3>{getOutcomeLabel(battleResult)}</h3><b>{formatBattleTime(battleResult.durationMs)}</b></div>
    <ItemContributionSummary battleResult={battleResult} playerId={playerId} definitions={definitions} />
  </section>;
}

function ScreenHeader({
  activeTab,
  onTabChange,
}: {
  activeTab: MobileTab;
  onTabChange: (tab: MobileTab) => void;
}) {
  return <header className="ab-screen-header">
    <a className="ab-brand" href={import.meta.env.BASE_URL || '/'} aria-label="Return to Maze of the Minotaur FPS main menu">
      <span className="ab-brand-mark">Λ</span><span><small>MAZE OF THE</small><strong>MINOTAUR</strong></span>
    </a>
    <div className="ab-header-title"><span>INVENTORY AUTOBATTLER</span><strong>PRODUCTION UI PREVIEW</strong></div>
    <div className="ab-header-right"><span className="ab-preview-badge"><i />TEST BUILD</span><span className="ab-seed-label">SEED 4D4F544D</span></div>
    <nav className="ab-mobile-tabs" aria-label="Preview sections">
      {([['battle', 'Battle'], ['inventory', 'Inventory'], ['details', 'Details']] as const).map(([id, label]) => <button key={id} type="button" aria-current={activeTab === id ? 'page' : undefined} onClick={() => onTabChange(id)}>{label}</button>)}
    </nav>
  </header>;
}

export function AutobattlerShell({ children }: { children: React.ReactNode }) {
  return <main className="ab-shell">{children}</main>;
}

function modeClass(panel: MobileTab, active: MobileTab): string {
  return `ab-panel-${panel} ${panel === active ? 'is-mobile-active' : ''}`;
}

export function AutobattlerPreview() {
  const replay = getFixtureReplay();
  const timeline = useMemo(() => buildReplayTimeline(replay.battleResult, [replay.hero, replay.enemy]), [replay]);
  const boardView = useMemo(() => makeInventoryBoardView(replay.heroInventory, replay.content.inventoryRegistry), [replay]);
  const definitions = useMemo(() => new Map(replay.content.getDefinitionIds().flatMap(id => {
    const definition = replay.content.getInventoryDefinition(id);
    return definition ? [[id, definition] as const] : [];
  })), [replay]);
  const [timeMs, setTimeMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2 | 4>(1);
  const [selectedItemId, setSelectedItemId] = useState<string | null>('xiphos');
  const [hoveredItemId, setHoveredItemId] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileTab>('battle');
  const timeRef = useRef(0);
  const durationMs = replay.battleResult.durationMs;
  const frame = useMemo(() => deriveReplayFrame(timeline, timeMs, durationMs), [timeline, timeMs, durationMs]);
  const displayItemId = hoveredItemId ?? selectedItemId;
  const selectedInstance = displayItemId ? replay.heroInventory.instances.find(item => item.instanceId === displayItemId) : undefined;
  const selectedDefinition = selectedInstance && replay.content.getInventoryDefinition(selectedInstance.definitionId);
  const selectedTier = selectedInstance && getTier(replay.content, selectedInstance);
  const selectedPlacement = selectedInstance && replay.heroInventory.placements.find(placement => placement.instanceId === selectedInstance.instanceId);

  useEffect(() => {
    timeRef.current = timeMs;
  }, [timeMs]);

  useEffect(() => {
    if (!playing) return undefined;
    let request = 0;
    let previous = 0;
    let lastPublish = 0;
    const tick = (now: number) => {
      if (!previous) previous = now;
      const elapsed = Math.max(0, now - previous);
      previous = now;
      const next = advanceReplayTime(timeRef.current, elapsed, speed, durationMs);
      timeRef.current = next;
      if (now - lastPublish >= 40 || next >= durationMs) {
        setTimeMs(next);
        lastPublish = now;
      }
      if (next >= durationMs) {
        setPlaying(false);
        return;
      }
      request = window.requestAnimationFrame(tick);
    };
    request = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(request);
  }, [playing, speed, durationMs]);

  const changeTime = (next: number) => {
    const clamped = Math.max(0, Math.min(next, durationMs));
    timeRef.current = clamped;
    setTimeMs(clamped);
  };
  const togglePlay = () => {
    if (timeRef.current >= durationMs) changeTime(0);
    setPlaying(value => !value);
  };
  const restart = () => {
    changeTime(0);
    setPlaying(true);
  };
  const selectItem = (instanceId: string) => {
    setSelectedItemId(instanceId);
    setHoveredItemId(null);
    setMobileTab('details');
  };
  const speedChange = (nextSpeed: 1 | 2 | 4) => setSpeed(nextSpeed);
  const timerMap = new Map(Object.entries(frame.itemTimers));

  return <AutobattlerShell>
    <ScreenHeader activeTab={mobileTab} onTabChange={setMobileTab} />
    <div className="ab-preview-grid">
      <section className={modeClass('battle', mobileTab)} aria-label="Battle view">
        <BattleArena
          hero={replay.hero}
          enemy={replay.enemy}
          content={replay.content}
          frame={frame}
          timeMs={timeMs}
          durationMs={durationMs}
          playing={playing}
          speed={speed}
          timers={timerMap}
          onPlayPause={togglePlay}
          onRestart={restart}
          onSpeedChange={speedChange}
        />
      </section>
      <section className={modeClass('inventory', mobileTab)} aria-label="Inventory view">
        <div className="ab-inventory-panel">
          <div className="ab-inventory-heading"><div><span>ARTIFACTS & RELICS</span><h2>Inventory</h2></div><strong>FIXTURE · 12 ITEMS</strong></div>
          <InventoryBoard
            view={boardView}
            selectedItemId={selectedItemId}
            onSelect={selectItem}
            onHover={setHoveredItemId}
            onLeave={() => setHoveredItemId(null)}
          />
          <StagingArea
            view={boardView}
            registry={replay.content.inventoryRegistry}
            capacity={replay.content.inventoryRules.stagingCapacity}
            selectedItemId={selectedItemId}
            onSelect={selectItem}
          />
        </div>
      </section>
      <section className={modeClass('details', mobileTab)} aria-label="Item and result details">
        <div className="ab-detail-column">
          <ItemTooltip
            item={selectedInstance}
            definition={selectedDefinition}
            tier={selectedTier}
            rotation={selectedPlacement?.rotation ?? 0}
            onBack={() => setMobileTab('inventory')}
          />
          <BattleResultPanel battleResult={replay.battleResult} playerId={HERO_COMBATANT_ID} definitions={definitions} />
        </div>
      </section>
    </div>
    <footer className="ab-preview-footer"><span>Fixture-only preview · simulator output is immutable during playback.</span><a href={import.meta.env.BASE_URL || '/'}>Return to the FPS menu</a></footer>
  </AutobattlerShell>;
}

export default AutobattlerPreview;
