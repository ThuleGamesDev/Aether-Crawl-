import {
  applyCommand,
  createInventoryState,
  validateInventoryState,
  type InventoryState,
  type Rotation,
} from '../../autobattler/inventory';
import { FIXTURE_CONTENT, R2A_FIXTURE_CONTENT } from '../../autobattler/content';
import {
  createBattleSpec,
  createDefaultBaseCombatantStats,
  resolveCombatantSnapshot,
} from '../../autobattler/build';
import { simulateBattle } from '../../autobattler/combat';
import type { BattleEvent, BattleResult, EventSource } from '../../autobattler/combat';
import type { CombatantSnapshot, ContentRegistry } from '../../autobattler/content';

export const HERO_COMBATANT_ID = 'preview-hoplite';
export const ENEMY_COMBATANT_ID = 'preview-bronze-gateward';

type InventoryFixture = Readonly<{
  instanceId: string;
  definitionId: string;
  x?: number;
  y?: number;
  rotation?: Rotation;
  tier?: number;
}>;

const HERO_PLACEMENTS: readonly InventoryFixture[] = Object.freeze([
  { instanceId: 'aspis', definitionId: 'bronze_aspis', x: 0, y: 0, rotation: 0 },
  { instanceId: 'lyre', definitionId: 'healing_lyre', x: 2, y: 0, rotation: 0 },
  { instanceId: 'cuirass', definitionId: 'linen_cuirass', x: 4, y: 1, rotation: 1 },
  { instanceId: 'dory', definitionId: 'dory', x: 2, y: 1, rotation: 0 },
  { instanceId: 'xiphos', definitionId: 'bronze_xiphos', x: 0, y: 2, rotation: 0 },
  { instanceId: 'wand', definitionId: 'ember_wand', x: 1, y: 2, rotation: 0 },
  { instanceId: 'kopis', definitionId: 'bronze_kopis', x: 3, y: 3, rotation: 1 },
  { instanceId: 'wind-bell', definitionId: 'wind_bell', x: 4, y: 4, rotation: 1 },
]);

const HERO_STAGING: readonly InventoryFixture[] = Object.freeze([
  { instanceId: 'cinder-charm', definitionId: 'cinder_charm', x: 5, y: 0 },
  { instanceId: 'ambrosia', definitionId: 'ambrosia_flask', x: 3, y: 2 },
  { instanceId: 'aeolus-token', definitionId: 'aeolus_token', x: 4, y: 2 },
  { instanceId: 'restorative-draught', definitionId: 'restorative_draught', x: 5, y: 3 },
]);

const ENEMY_PLACEMENTS: readonly InventoryFixture[] = Object.freeze([
  { instanceId: 'gateward-dory', definitionId: 'dory', x: 0, y: 0, rotation: 0, tier: 2 },
  { instanceId: 'gateward-kopis', definitionId: 'bronze_kopis', x: 1, y: 4, rotation: 1, tier: 2 },
  { instanceId: 'gateward-aspis', definitionId: 'bronze_aspis', x: 2, y: 0, rotation: 0, tier: 1 },
  { instanceId: 'gateward-ember', definitionId: 'ember_wand', x: 4, y: 0, rotation: 0, tier: 1 },
]);

export interface FixtureReplay {
  readonly content: ContentRegistry;
  readonly heroInventory: InventoryState;
  readonly enemyInventory: InventoryState;
  readonly hero: CombatantSnapshot;
  readonly enemy: CombatantSnapshot;
  readonly battleResult: BattleResult;
}

export interface FixtureInventories {
  readonly content: ContentRegistry;
  readonly heroInventory: InventoryState;
  readonly enemyInventory: InventoryState;
}

function requireValue<T>(result: { ok: true; value: T } | { ok: false; code: string; diagnostic: string }, label: string): T {
  if (!result.ok) throw new Error(`${label}: ${result.code} — ${result.diagnostic}`);
  return result.value;
}

function buildInventory(
  content: ContentRegistry,
  placements: readonly InventoryFixture[],
  staged: readonly InventoryFixture[],
  lockedCells: readonly Readonly<{ x: number; y: number }>[] = [],
): InventoryState {
  let state = createInventoryState();
  for (const item of [...placements, ...staged]) {
    const placed = applyCommand(state, {
      type: 'Place',
      instance: { instanceId: item.instanceId, definitionId: item.definitionId, tier: item.tier ?? 1 },
      anchor: { x: item.x ?? 0, y: item.y ?? 0 },
      rotation: item.rotation ?? 0,
    }, content.inventoryRegistry, content.inventoryRules);
    if (!placed.ok) throw new Error(`Fixture placement ${item.instanceId}: ${placed.code} — ${placed.diagnostic}`);
    state = placed.state;
  }
  for (const item of staged) {
    const stagedResult = applyCommand(state, { type: 'Board-to-Staging', instanceId: item.instanceId },
      content.inventoryRegistry, content.inventoryRules);
    if (!stagedResult.ok) throw new Error(`Fixture staging ${item.instanceId}: ${stagedResult.code} — ${stagedResult.diagnostic}`);
    state = stagedResult.state;
  }
  if (lockedCells.length) {
    const locked = new Set(lockedCells.map(cell => `${cell.x},${cell.y}`));
    state = requireValue(validateInventoryState({
      ...state,
      unlockedCells: state.unlockedCells.filter(cell => !locked.has(`${cell.x},${cell.y}`)),
    }, content.inventoryRegistry, content.inventoryRules), 'Fixture board lock layout');
  }
  return state;
}

/** Creates the canonical R1C0 inventory fixture without running a battle. */
export function createFixtureInventories(): FixtureInventories {
  const content = requireValue(FIXTURE_CONTENT, 'R1B fixture content');
  const heroInventory = buildInventory(content, HERO_PLACEMENTS, HERO_STAGING, [{ x: 5, y: 0 }, { x: 5, y: 3 }]);
  const enemyInventory = buildInventory(content, ENEMY_PLACEMENTS, []);
  return Object.freeze({ content, heroInventory, enemyInventory });
}

/** Creates a compact deterministic R2A studio setup with an active, inspectable storm rule. */
export function createR2aStudioInventories(): FixtureInventories {
  const content = requireValue(R2A_FIXTURE_CONTENT, 'R2A fixture content');
  const heroInventory = buildInventory(content, [
    { instanceId: 'storm-xiphos', definitionId: 'thunderforged_xiphos', x: 0, y: 0, rotation: 0 },
    { instanceId: 'relay-north', definitionId: 'aeolus_relay', x: 1, y: 0 },
    { instanceId: 'relay-center', definitionId: 'aeolus_relay', x: 1, y: 1 },
    { instanceId: 'hero-aspis', definitionId: 'bronze_aspis', x: 3, y: 0 },
    { instanceId: 'hero-ember', definitionId: 'ember_wand', x: 4, y: 2, rotation: 0 },
  ], [
    { instanceId: 'hero-standard', definitionId: 'war_standard', x: 1, y: 3 },
    { instanceId: 'hero-laurel', definitionId: 'laurel_of_apollo', x: 2, y: 0 },
    { instanceId: 'ambrosia', definitionId: 'ambrosia_flask', x: 5, y: 4 },
    { instanceId: 'restorative-draught', definitionId: 'restorative_draught', x: 5, y: 3 },
  ]);
  const enemyInventory = buildInventory(content, ENEMY_PLACEMENTS, []);
  return Object.freeze({ content, heroInventory, enemyInventory });
}

export function createFixtureReplay(): FixtureReplay {
  const { content, heroInventory, enemyInventory } = createFixtureInventories();
  const defaultStats = createDefaultBaseCombatantStats(content.ruleset);
  const hero = requireValue(resolveCombatantSnapshot({
    combatantId: HERO_COMBATANT_ID, baseStats: defaultStats, inventory: heroInventory,
  }, content), 'Hoplite fixture build');
  const enemy = requireValue(resolveCombatantSnapshot({
    combatantId: ENEMY_COMBATANT_ID,
    baseStats: { ...defaultStats, maxHpMilli: 82_000, startingHpMilli: 82_000, maxStaminaMilli: 55_000, startingStaminaMilli: 55_000 },
    inventory: enemyInventory,
  }, content), 'Bronze Gateward fixture build');
  const spec = requireValue(createBattleSpec(0x4d4f544d, hero, enemy, content), 'Fixture battle spec');
  const battleResult = requireValue(simulateBattle(spec, content), 'Fixture battle simulation');
  return Object.freeze({ content, heroInventory, enemyInventory, hero, enemy, battleResult });
}

let cachedReplay: FixtureReplay | undefined;

/** The production preview builds and simulates its immutable fixture once per lazy module load. */
export function getFixtureReplay(): FixtureReplay {
  cachedReplay ??= createFixtureReplay();
  return cachedReplay;
}

export interface ReplayStatus {
  readonly key: string;
  readonly status: string;
  readonly stacks: number;
  readonly expiresAtMs?: number;
  readonly kind: 'status' | 'modifier';
}

export interface ReplayCombatantFrame {
  readonly combatantId: string;
  readonly hpMilli: number;
  readonly maxHpMilli: number;
  readonly staminaMilli: number;
  readonly maxStaminaMilli: number;
  readonly armorMilli: number;
  readonly statuses: readonly ReplayStatus[];
}

export interface ItemTimerFrame {
  readonly dueAtMs: number;
  readonly durationMs: number;
}

export interface ReplayFrame {
  readonly timeMs: number;
  readonly combatants: Readonly<Record<string, ReplayCombatantFrame>>;
  readonly itemTimers: Readonly<Record<string, ItemTimerFrame>>;
  readonly eventBatch: readonly BattleEvent[];
}

function sourceKey(source?: EventSource): string {
  if (!source || !('combatantId' in source)) return 'system';
  return `${source.combatantId}:${source.itemInstanceId ?? source.definitionId ?? 'source'}:${source.effectId ?? ''}`;
}

function startingFrame(snapshots: readonly CombatantSnapshot[]): ReplayFrame {
  const combatants: Record<string, ReplayCombatantFrame> = {};
  snapshots.forEach(snapshot => {
    const stats = snapshot.resolvedStats;
    combatants[snapshot.combatantId] = {
      combatantId: snapshot.combatantId,
      hpMilli: 0,
      maxHpMilli: stats.maxHpMilli,
      staminaMilli: 0,
      maxStaminaMilli: stats.maxStaminaMilli,
      armorMilli: 0,
      statuses: [],
    };
  });
  return { timeMs: 0, combatants, itemTimers: {}, eventBatch: [] };
}

function applyEventBatch(previous: ReplayFrame, events: readonly BattleEvent[]): ReplayFrame {
  const combatants: Record<string, ReplayCombatantFrame> = { ...previous.combatants };
  const timers: Record<string, ItemTimerFrame> = { ...previous.itemTimers };
  const mutableStatuses = new Map<string, ReplayStatus>();
  Object.values(combatants).forEach(combatant => combatant.statuses.forEach(status => mutableStatuses.set(status.key, status)));

  for (const event of events) {
    const actorId = event.targetCombatantId ?? (event.source && 'combatantId' in event.source ? event.source.combatantId : undefined);
    if (event.type === 'combatantStart' && event.source && 'combatantId' in event.source) {
      const id = event.source.combatantId;
      const old = combatants[id];
      if (old) combatants[id] = {
        ...old,
        hpMilli: Number(event.data.hpMilli ?? old.hpMilli),
        maxHpMilli: Number(event.data.maxHpMilli ?? old.maxHpMilli),
        staminaMilli: Number(event.data.staminaMilli ?? old.staminaMilli),
        maxStaminaMilli: Number(event.data.maxStaminaMilli ?? old.maxStaminaMilli),
        armorMilli: Number(event.data.armorMilli ?? old.armorMilli),
      };
    }
    if (actorId && combatants[actorId]) {
      const old = combatants[actorId];
      if (event.type === 'resourceChanged' || event.type === 'regeneration') {
        combatants[actorId] = { ...old, staminaMilli: Number(event.data.staminaMilli ?? old.staminaMilli) };
      } else if (event.type === 'damage' || event.type === 'healing') {
        const absorbed = Number(event.data.armorAbsorbedMilli ?? 0);
        combatants[actorId] = {
          ...old,
          hpMilli: Number(event.data.hpAfterBatchMilli ?? old.hpMilli),
          armorMilli: Math.max(0, old.armorMilli - absorbed),
        };
      } else if (event.type === 'armorGained') {
        combatants[actorId] = { ...old, armorMilli: Number(event.data.armorMilli ?? old.armorMilli) };
      }
    }

    if (event.type === 'itemTimerScheduled' && event.source && 'itemInstanceId' in event.source && event.source.itemInstanceId) {
      const dueAtMs = Number(event.data.dueAtMs);
      const durationMs = Math.max(1, Number(event.data.cooldownMs ?? dueAtMs - event.timeMs));
      timers[event.source.itemInstanceId] = { dueAtMs, durationMs };
    }
    if (event.type === 'statusApplied' && event.targetCombatantId) {
      const key = `${event.targetCombatantId}:${sourceKey(event.source)}:${String(event.data.status ?? 'status')}`;
      mutableStatuses.set(key, {
        key, status: String(event.data.status ?? 'Effect'), stacks: Number(event.data.stacksTotal ?? event.data.stacksAdded ?? 1),
        expiresAtMs: Number(event.data.expiresAtMs), kind: 'status',
      });
    } else if (event.type === 'statusTick' && event.targetCombatantId) {
      const key = `${event.targetCombatantId}:${sourceKey(event.source)}:${String(event.data.status ?? 'status')}`;
      const current = mutableStatuses.get(key);
      if (current) {
        const nextStacks = Number(event.data.stacksBefore ?? current.stacks) - 1;
        if (nextStacks > 0) mutableStatuses.set(key, { ...current, stacks: nextStacks });
        else mutableStatuses.delete(key);
      }
    } else if (event.type === 'statusExpired' && event.targetCombatantId) {
      const key = `${event.targetCombatantId}:${sourceKey(event.source)}:${String(event.data.status ?? 'status')}`;
      mutableStatuses.delete(key);
    }
    if (event.type === 'modifierApplied' && event.targetCombatantId) {
      const key = `${event.targetCombatantId}:${sourceKey(event.source)}:modifier`;
      mutableStatuses.set(key, {
        key, status: 'Haste', stacks: 1, expiresAtMs: Number(event.data.expiresAtMs), kind: 'modifier',
      });
    } else if (event.type === 'modifierExpired' && event.targetCombatantId) {
      const key = `${event.targetCombatantId}:${sourceKey(event.source)}:modifier`;
      mutableStatuses.delete(key);
    }
  }

  for (const [combatantId, combatant] of Object.entries(combatants)) {
    combatants[combatantId] = {
      ...combatant,
      statuses: [...mutableStatuses.values()].filter(status => status.key.startsWith(`${combatantId}:`)),
    };
  }
  return { timeMs: events[0]?.timeMs ?? previous.timeMs, combatants, itemTimers: timers, eventBatch: events };
}

export function buildReplayTimeline(result: BattleResult, snapshots: readonly CombatantSnapshot[]): readonly ReplayFrame[] {
  const frames: ReplayFrame[] = [startingFrame(snapshots)];
  let index = 0;
  while (index < result.events.length) {
    const timeMs = result.events[index].timeMs;
    const batch: BattleEvent[] = [];
    while (index < result.events.length && result.events[index].timeMs === timeMs) batch.push(result.events[index++]);
    frames.push(applyEventBatch(frames[frames.length - 1], batch));
  }
  return Object.freeze(frames);
}

export function deriveReplayFrame(timeline: readonly ReplayFrame[], timeMs: number, durationMs: number): ReplayFrame {
  const target = Math.max(0, Math.min(timeMs, durationMs));
  let current = timeline[0];
  for (let index = 1; index < timeline.length; index++) {
    if (timeline[index].timeMs > target) break;
    current = timeline[index];
  }
  return { ...current, timeMs: target };
}

export function formatMilli(valueMilli: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(valueMilli / 1_000);
}

export function advanceReplayTime(timeMs: number, elapsedMs: number, speed: 1 | 2 | 4, durationMs: number): number {
  return Math.max(0, Math.min(durationMs, timeMs + Math.max(0, elapsedMs) * speed));
}

export function getOutcomeLabel(result: BattleResult): string {
  switch (result.outcome.type) {
    case 'victory': return result.outcome.winnerId === HERO_COMBATANT_ID ? 'Victory' : 'Defeat';
    case 'draw': return 'Draw';
    case 'timeout': return 'Timeout';
    case 'simulationError': return 'Simulation Error';
  }
}
