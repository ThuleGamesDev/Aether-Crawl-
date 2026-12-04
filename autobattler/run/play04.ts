import { TileType } from '../../types';
import { applyCommand, createInventoryState, type Cell, type InventoryItemDefinition, type InventoryState, type ItemInstance, type Rotation } from '../inventory';
import { ContentRegistry, R2B_FIXTURE_CONTENT_INPUT, type BattleItemDefinition, type BattleItemTier } from '../content';
import { createBattleSpec, createDefaultBaseCombatantStats, resolveCombatantSnapshot } from '../build';
import { simulateBattle, type BattleResult } from '../combat';
import { starter } from './play01';
import { createHeroProgress, expeditionBaseStats, type HeroProgress } from './heroProgression';

function value<T>(result: { ok: true; value: T } | { ok: false; diagnostic: string }): T {
  if (!result.ok) throw new Error(result.diagnostic);
  return result.value;
}

export const MINOTAUR_EXPEDITION_RULES = Object.freeze({
  warningLeadMs: 4_000,
  interventionStartMs: 8_000,
  pulseIntervalMs: 2_000,
  basePulseDamageMilli: 1_000,
  pulseDamageIncreaseMilli: 4_000,
  hardStopMs: 20_000,
});
export const EXPEDITION_RESOURCE_RULES = Object.freeze({
  maxManaMilli: 12_000,
  manaRegenerationPerSecondMilli: 3_000,
});
export const EXPEDITION_CRITICAL_RULES = Object.freeze({
  criticalStrikes: Object.freeze({ maximumChanceBps: 5_000, baseDamageMultiplierBps: 15_000 }),
});
const expeditionDefinitionById = new Map(R2B_FIXTURE_CONTENT_INPUT.inventoryDefinitions.map(definition => [definition.id, definition]));
const EXPEDITION_ATTACK_STYLES: Readonly<Record<string, 'melee'|'ranged'|'spell'>> = Object.freeze({
  bronze_xiphos: 'melee', dory: 'melee', bronze_kopis: 'melee',
  thunderstone: 'melee', titans_hammer: 'melee', venom_fang: 'melee', bloodletting_kopis: 'melee',
  ember_wand: 'spell', hephaestus_ember: 'spell',
});
const expeditionBattleItems = R2B_FIXTURE_CONTENT_INPUT.battleItems.map(item => {
  const definition = expeditionDefinitionById.get(item.definitionId);
  if (!definition) return item;
  const attackStyle = EXPEDITION_ATTACK_STYLES[item.definitionId];
  return {
    ...item,
    tiers: item.tiers.map(tier => {
      const withAttackStyle = attackStyle ? { ...tier, attackStyle } : tier;
      if (definition.id === 'cinder_charm' && tier.cooldownMs !== undefined) {
        return { ...withAttackStyle, initialDelayMs: 1_000, cooldownMs: tier.cooldownMs - 800 };
      }
      if (definition.id === 'ember_wand' && tier.cooldownMs !== undefined) {
        return {...withAttackStyle, initialDelayMs: 650, cooldownMs: tier.cooldownMs - 500, staminaCostMilli: 0, manaCostMilli: tier.staminaCostMilli || 5_000,
          effects: tier.effects.map(effect => effect.action.type === 'damage' && 'amountMilli' in effect.action ? {...effect, action: {...effect.action, amountMilli: effect.action.amountMilli + 2_000}} : effect)};
      }
      if (definition.kind === 'spell' && tier.cooldownMs !== undefined) {
        return { ...withAttackStyle, staminaCostMilli: 0, manaCostMilli: tier.staminaCostMilli || 5_000 };
      }
      if ((definition.kind === 'weapon' || definition.kind === 'shield') && tier.cooldownMs !== undefined &&
          (tier.staminaCostMilli ?? 0) === 0) {
        return { ...withAttackStyle, staminaCostMilli: definition.kind === 'shield' ? 4_000 : 3_000 };
      }
      return withAttackStyle;
    }),
  };
});

/** The FPS catalog already contains a real Hunting Bow and transparent game asset.
 *  This R1A/R2B entry makes that same item available as optional Expedition loot. */
const labyrinthBowDefinition: InventoryItemDefinition = {
  id: 'labyrinth_bow', name: 'Hunting Bow', kind: 'weapon', rarity: 'uncommon', affinities: ['nature'],
  iconAssetId: 'labyrinth_bow', footprint: [{x:0,y:0},{x:0,y:1},{x:0,y:2}],
};
const labyrinthBowBattleItem: BattleItemDefinition = {
  definitionId: 'labyrinth_bow',
  tiers: Array.from({length:5},(_,index): BattleItemTier => ({
    tier:index+1, attackStyle:'ranged', cooldownMs:3_200-index*100, initialDelayMs:700, staminaCostMilli:4_000,
    effects:[{id:'arrow-shot',trigger:'onActivate',action:{type:'damage',target:'opponent',damageType:'physical',amountMilli:10_000+index*2_000}}],
  })),
};
export const floorContent = value(ContentRegistry.create({
  ...R2B_FIXTURE_CONTENT_INPUT,
  inventoryDefinitions: [...R2B_FIXTURE_CONTENT_INPUT.inventoryDefinitions,labyrinthBowDefinition],
  battleItems: [...expeditionBattleItems,labyrinthBowBattleItem],
  contentVersion: `${R2B_FIXTURE_CONTENT_INPUT.contentVersion}-play04-starter-balance-v2-play05b4-allstyle-crit-v2`,
  ruleset: { ...R2B_FIXTURE_CONTENT_INPUT.ruleset, ...EXPEDITION_RESOURCE_RULES, ...EXPEDITION_CRITICAL_RULES, minotaurIntervention: MINOTAUR_EXPEDITION_RULES },
}));
export const FLOOR_WIDTH = 15;
export const FLOOR_HEIGHT = 11;
const corridors: readonly Cell[] = [
  { x: 1, y: 5 }, { x: 2, y: 5 }, { x: 3, y: 5 },
  { x: 3, y: 4 }, { x: 3, y: 3 }, { x: 4, y: 3 }, { x: 5, y: 3 }, { x: 6, y: 3 }, { x: 7, y: 3 }, { x: 7, y: 4 }, { x: 7, y: 5 },
  { x: 3, y: 6 }, { x: 3, y: 7 }, { x: 4, y: 7 }, { x: 5, y: 7 }, { x: 6, y: 7 }, { x: 7, y: 7 }, { x: 7, y: 6 },
  { x: 8, y: 5 }, { x: 9, y: 5 }, { x: 10, y: 5 }, { x: 11, y: 5 }, { x: 12, y: 5 }, { x: 13, y: 5 },
  { x: 9, y: 4 }, { x: 10, y: 4 },
];
export const floorMap = Array.from({ length: FLOOR_HEIGHT }, (_, y) => Array.from({ length: FLOOR_WIDTH }, (_, x) =>
  x === 14 && y === 5 ? TileType.EXIT : corridors.some(cell => cell.x === x && cell.y === y) ? TileType.EMPTY : TileType.WALL));
export const floorStart: Cell = { x: 1, y: 5 };
export const charonCheckpoint: Cell = { x: 8, y: 5 };
export const directions = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

function enemyBoard(
  id: string,
  items: readonly { definitionId: string; anchor: Cell; tier?: number }[],
  reserveItems: readonly { definitionId: string; tier?: number }[] = [],
): InventoryState {
  let board = createInventoryState();
  const placeEnemyItem = (instanceId: string, item: { definitionId: string; anchor: Cell; tier?: number }) => {
    const placed = applyCommand(board, {
      type: 'Place', instance: { instanceId, definitionId: item.definitionId, tier: item.tier ?? 1 }, anchor: item.anchor, rotation: 0,
    }, floorContent.inventoryRegistry, floorContent.inventoryRules);
    if (!placed.ok) throw new Error(placed.diagnostic);
    board = placed.state;
  };
  for (const [index,item] of items.entries()) placeEnemyItem(`${id}-${index + 1}`,item);
  for (const [index,item] of reserveItems.entries()) {
    let staged = false;
    for (let y=0;y<5 && !staged;y++) for (let x=0;x<6 && !staged;x++) {
      const instanceId = `${id}-reserve-${index + 1}`;
      const placed = applyCommand(board,{type:'Place',instance:{instanceId,definitionId:item.definitionId,tier:item.tier ?? 1},anchor:{x,y},rotation:0},floorContent.inventoryRegistry,floorContent.inventoryRules);
      if (!placed.ok) continue;
      const parked = applyCommand(placed.state,{type:'Board-to-Staging',instanceId},floorContent.inventoryRegistry,floorContent.inventoryRules);
      if (!parked.ok) throw new Error(parked.diagnostic);
      board = parked.state;
      staged = true;
    }
    if (!staged) throw new Error(`No room to stage ${item.definitionId} for ${id}.`);
  }
  return board;
}

export interface FloorEncounter {
  readonly id: string;
  readonly name: string;
  readonly sprite: string;
  readonly x: number;
  readonly y: number;
  readonly hp: number;
  readonly inventory: InventoryState;
  /** Explicit allowlist of equipped or carried reserve instances that may enter the hero pack. */
  readonly lootableInstanceIds: readonly string[];
  /** Fixed/scripted objects are deliberately kept outside the item-loot choice. */
  readonly excludedScriptRewards: readonly string[];
  readonly rewardDrachmas: number;
  readonly route: 'safe' | 'risk' | 'main' | 'guardian';
}

export const floorEncounters: readonly FloorEncounter[] = [
  { id: 'north-raider', name: 'Labyrinth Raider', sprite: 'labyrinth_raider', x: 5, y: 3, hp: 24_000,
    inventory: enemyBoard('north-raider', [{ definitionId: 'bronze_kopis', anchor: { x: 1, y: 1 } }],[{definitionId:'bronze_xiphos',tier:3},{definitionId:'labyrinth_bow',tier:1}]),
    lootableInstanceIds: ['north-raider-1','north-raider-reserve-1','north-raider-reserve-2'], excludedScriptRewards: ['8 Drachmas are guaranteed currency, not item loot.', 'North cache is a separate one-time pickup.'],
    rewardDrachmas: 8, route: 'safe' },
  { id: 'south-gateward', name: 'Bronze Gateward', sprite: 'bronze_gateward', x: 5, y: 7, hp: 64_000,
    inventory: enemyBoard('south-gateward', [
      { definitionId: 'bronze_xiphos', anchor: { x: 1, y: 0 } },
      { definitionId: 'bronze_kopis', anchor: { x: 3, y: 0 } },
    ],[{definitionId:'venom_fang',tier:3}]),
    lootableInstanceIds: ['south-gateward-1','south-gateward-2','south-gateward-reserve-1'], excludedScriptRewards: ['20 Drachmas are guaranteed currency, not item loot.', 'South cache is a separate one-time pickup.'],
    rewardDrachmas: 20, route: 'risk' },
  { id: 'vault-plunderer', name: 'Tomb Plunderer', sprite: 'tomb_plunderer', x: 10, y: 5, hp: 70_000,
    inventory: enemyBoard('vault-plunderer', [
      { definitionId: 'bronze_xiphos', anchor: { x: 1, y: 0 } },
      { definitionId: 'bronze_kopis', anchor: { x: 3, y: 0 } },
    ],[{definitionId:'ambrosia_flask',tier:2}]),
    lootableInstanceIds: ['vault-plunderer-1','vault-plunderer-2','vault-plunderer-reserve-1'], excludedScriptRewards: ['6 Drachmas are guaranteed currency, not item loot.'],
    rewardDrachmas: 6, route: 'main' },
  { id: 'floor-guardian', name: 'Bronze Gatekeeper', sprite: 'guardian_bronze_gatekeeper', x: 12, y: 5, hp: 80_000,
    inventory: enemyBoard('floor-guardian', [
      { definitionId: 'bronze_kopis', anchor: { x: 0, y: 1 } },
      { definitionId: 'bronze_aspis', anchor: { x: 3, y: 1 } },
    ]), lootableInstanceIds: ['floor-guardian-1','floor-guardian-2'],
    excludedScriptRewards: ['The Bronze Seal is a floor-progression flag, not an item.'], rewardDrachmas: 0, route: 'guardian' },
];

export interface EnemyLootOption {
  readonly sourceInstanceId: string;
  readonly instance: ItemInstance;
  readonly definition: InventoryItemDefinition;
  readonly sourceLocation: 'equipped' | 'reserve';
}

const preservedHeroLootIds: Readonly<Record<string,string>> = {
  'north-raider:north-raider-reserve-1':'north-xiphos',
  'north-raider:north-raider-reserve-2':'north-bow',
  'south-gateward:south-gateward-reserve-1':'south-fang',
  'vault-plunderer:vault-plunderer-reserve-1':'vault-flask',
};

/** Return only explicitly permitted enemy-board items, with a stable hero-owned ID. */
export function enemyLootOptions(encounter: FloorEncounter): readonly EnemyLootOption[] {
  const instances = new Map(encounter.inventory.instances.map(instance => [instance.instanceId, instance]));
  const seen = new Set<string>();
  return encounter.lootableInstanceIds.flatMap(sourceInstanceId => {
    const source = instances.get(sourceInstanceId);
    const definition = source ? floorContent.inventoryRegistry.get(source.definitionId) : undefined;
    const sourceLocation = encounter.inventory.placements.some(placement => placement.instanceId === sourceInstanceId) ? 'equipped'
      : encounter.inventory.stagingIds.includes(sourceInstanceId) ? 'reserve' : undefined;
    if (!source || !definition || !sourceLocation || seen.has(sourceInstanceId)) return [];
    seen.add(sourceInstanceId);
    const heroInstanceId = preservedHeroLootIds[`${encounter.id}:${sourceInstanceId}`] ?? `hero-loot-${encounter.id}-${source.instanceId}`;
    return [{ sourceInstanceId, instance: { ...source, instanceId: heroInstanceId }, definition, sourceLocation }];
  });
}

export function resolveEncounterLoot(progress: FloorProgress, encounterId: string): FloorProgress {
  if (!progress.cleared.includes(encounterId) || !once(progress.claimedLoot, encounterId)) return progress;
  return { ...progress, claimedLoot: [...progress.claimedLoot, encounterId] };
}

export type PlaceEnemyLootResult =
  | { readonly ok: true; readonly progress: FloorProgress; readonly board: InventoryState; readonly instance: ItemInstance }
  | { readonly ok: false; readonly reason: 'not-cleared' | 'already-resolved' | 'not-lootable' | 'invalid-placement'; readonly diagnostic: string };

/** Atomically place one permitted enemy item and resolve that encounter's item choice. */
export function placeEnemyLoot(
  progress: FloorProgress,
  board: InventoryState,
  encounterId: string,
  sourceInstanceId: string,
  anchor: Cell,
  rotation: Rotation,
): PlaceEnemyLootResult {
  if (!progress.cleared.includes(encounterId)) return { ok: false, reason: 'not-cleared', diagnostic: 'Defeat this encounter before claiming its gear.' };
  if (progress.claimedLoot.includes(encounterId)) return { ok: false, reason: 'already-resolved', diagnostic: 'This encounter’s item choice is already resolved.' };
  const encounter = floorEncounters.find(candidate => candidate.id === encounterId);
  const option = encounter && enemyLootOptions(encounter).find(candidate => candidate.sourceInstanceId === sourceInstanceId);
  if (!option) return { ok: false, reason: 'not-lootable', diagnostic: 'That item is not declared lootable from this encounter.' };
  const placed = applyCommand(board, { type: 'Place', instance: option.instance, anchor, rotation }, floorContent.inventoryRegistry, floorContent.inventoryRules);
  if (!placed.ok) return { ok: false, reason: 'invalid-placement', diagnostic: placed.diagnostic };
  const nextProgress = resolveEncounterLoot(progress, encounterId);
  if (nextProgress === progress) return { ok: false, reason: 'already-resolved', diagnostic: 'This encounter’s item choice is already resolved.' };
  return { ok: true, progress: nextProgress, board: placed.state, instance: option.instance };
}

export interface FloorStartKit {
  readonly id: string;
  readonly item?: ItemInstance;
  readonly anchor?: Cell;
  readonly description: string;
}

export type ExpeditionHeroId = 'hoplite' | 'stormcaller' | 'pyromancer';
export interface ExpeditionHeroItem {
  readonly definitionId: string;
  readonly tier: number;
  readonly anchor: Cell;
}
export interface ExpeditionHero {
  readonly id: ExpeditionHeroId;
  readonly name: string;
  readonly role: string;
  readonly portrait: string;
  readonly starterItems: readonly ExpeditionHeroItem[];
}

/** The first Expedition roster uses existing R1A/R2B items as its complete class identity. */
export const expeditionHeroes: readonly ExpeditionHero[] = [
  { id: 'hoplite', name: 'Hoplite', role: 'Warrior · balanced physical start',
    portrait: 'assets/maze/characters/classes/hoplite.png',
    starterItems: [{ definitionId: 'bronze_kopis', tier: 1, anchor: { x: 1, y: 1 } }] },
  { id: 'stormcaller', name: 'Stormcaller', role: 'Storm · linked catalyst and blade',
    portrait: 'assets/maze/characters/classes/stormcaller.png',
    starterItems: [
      { definitionId: 'zeus_conduit', tier: 1, anchor: { x: 0, y: 0 } },
      { definitionId: 'thunderstone', tier: 1, anchor: { x: 2, y: 0 } },
      { definitionId: 'bronze_kopis', tier: 1, anchor: { x: 4, y: 0 } },
    ] },
  { id: 'pyromancer', name: 'Pyromancer', role: 'Fire · magic damage and Burn',
    portrait: 'assets/maze/characters/classes/pyromancer.png',
    starterItems: [
      { definitionId: 'ember_wand', tier: 1, anchor: { x: 0, y: 0 } },
      { definitionId: 'cinder_charm', tier: 1, anchor: { x: 2, y: 0 } },
    ] },
];

/** Build a real 6×5 R1A pack from the selected class's registered starter items. */
export function createHeroStartBoard(heroId: ExpeditionHeroId): InventoryState {
  const hero = expeditionHeroes.find(candidate => candidate.id === heroId);
  if (!hero) throw new Error(`Unknown Expedition hero: ${heroId}`);
  let board = createInventoryState();
  for (const [index, item] of hero.starterItems.entries()) {
    const placed = applyCommand(board, {
      type: 'Place',
      instance: { instanceId: `start-${heroId}-${index + 1}`, definitionId: item.definitionId, tier: item.tier },
      anchor: item.anchor,
      rotation: 0,
    }, floorContent.inventoryRegistry, floorContent.inventoryRules);
    if (!placed.ok) throw new Error(placed.diagnostic);
    board = placed.state;
  }
  return board;
}

// Reuse the canonical R1A items and placement transactions. This is a one-time
// floor setup choice, not a new content catalog or a reward-table change.
export const floorStartKits: readonly FloorStartKit[] = [
  { id: 'xiphos', item: { instanceId: 'start-xiphos', definitionId: 'bronze_xiphos', tier: 2 }, anchor: { x: 2, y: 0 },
    description: 'A straight blade for the safer north passage.' },
  { id: 'aspis', item: { instanceId: 'start-aspis', definitionId: 'bronze_aspis', tier: 2 }, anchor: { x: 3, y: 0 },
    description: 'A shield that makes the first South fight possible, but close.' },
  { id: 'kopis', description: 'Keep the starter Kopis only · challenge start.' },
];

const casterStartKits = {
  stormcaller: [
    { id: 'storm-wind-bell', item: { instanceId: 'start-storm-wind-bell', definitionId: 'wind_bell', tier: 1 }, anchor: { x: 0, y: 3 },
      description: 'Tempo · speed up your linked attacks.' },
    { id: 'storm-xiphos', item: { instanceId: 'start-storm-xiphos', definitionId: 'bronze_xiphos', tier: 1 }, anchor: { x: 5, y: 0 },
      description: 'Extra blade · hits harder, spends more Stamina.' },
    { id: 'storm-base', description: 'Keep your linked starter gear only.' },
  ],
  pyromancer: [
    { id: 'fire-kopis', item: { instanceId: 'start-fire-kopis', definitionId: 'bronze_kopis', tier: 1 }, anchor: { x: 3, y: 0 },
      description: 'Fast blade · attack with Stamina between spells.' },
    { id: 'fire-aspis', item: { instanceId: 'start-fire-aspis', definitionId: 'bronze_aspis', tier: 2 }, anchor: { x: 3, y: 0 },
      description: 'Shield · stay alive while Burn ticks.' },
    { id: 'fire-base', description: 'Keep your fire gear only.' },
  ],
} satisfies Readonly<Record<Exclude<ExpeditionHeroId, 'hoplite'>, readonly FloorStartKit[]>>;

export function getHeroStartKits(heroId: ExpeditionHeroId): readonly FloorStartKit[] {
  return heroId === 'hoplite' ? floorStartKits : casterStartKits[heroId];
}

export function createFloorStartBoard(kitId: string, heroId: ExpeditionHeroId = 'hoplite'): InventoryState {
  const kit = getHeroStartKits(heroId).find(candidate => candidate.id === kitId);
  if (!kit) throw new Error(`Unknown floor start kit for ${heroId}: ${kitId}`);
  const base = heroId === 'hoplite' ? starter : createHeroStartBoard(heroId);
  if (!kit.item || !kit.anchor) return base;
  const placed = applyCommand(base,{type:'Place',instance:kit.item,anchor:kit.anchor,rotation:0},floorContent.inventoryRegistry,floorContent.inventoryRules);
  if (!placed.ok) throw new Error(placed.diagnostic);
  return placed.state;
}

export function tierLabel(tier: number): string {
  const roman = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
  return roman[tier] ? `Tier ${roman[tier]}` : `Tier ${tier}`;
}

export const floorActors = [
  { id: 'charon', kind: 'charon' as const, name: 'Charon', x: 9, y: 4 },
  { id: 'north-cache', kind: 'cache' as const, name: 'Safe-route drachmas', x: 6, y: 3, requiresClear: 'north-raider' },
  { id: 'south-cache', kind: 'cache' as const, name: 'Risk-route drachmas', x: 6, y: 7, requiresClear: 'south-gateward' },
];

export const charonOffer = {
  id: 'charon-bronze-aspis',
  name: 'Bronze Aspis · Tier II',
  cost: 24,
  item: { instanceId: 'charon-aspis', definitionId: 'bronze_aspis', tier: 2 } as const,
};

export const charonOffers = [charonOffer,
  { id: 'charon-venom-fang', name: 'Venom Fang · Tier II', cost: 20, item: { instanceId: 'charon-fang', definitionId: 'venom_fang', tier: 2 } as const },
  { id: 'charon-ambrosia', name: 'Ambrosia Flask · Tier II', cost: 18, item: { instanceId: 'charon-flask', definitionId: 'ambrosia_flask', tier: 2 } as const },
] as const;

/** First-fork choice stays fixed for the duration of an expedition run. */
export type FirstRoute = 'north' | 'south';
export function chooseFirstRoute(progress: FloorProgress, route: FirstRoute): FloorProgress {
  return progress.firstRoute ? progress : { ...progress, firstRoute: route, checkpoint: { x: 3, y: 5 } };
}

const forkPaths: Record<FirstRoute, readonly Cell[]> = {
  north: [{x:3,y:5},{x:3,y:4},{x:3,y:3},{x:4,y:3},{x:5,y:3},{x:6,y:3},{x:7,y:3},{x:7,y:4},{x:7,y:5},{x:8,y:5}],
  south: [{x:3,y:5},{x:3,y:6},{x:3,y:7},{x:4,y:7},{x:5,y:7},{x:6,y:7},{x:7,y:7},{x:7,y:6},{x:7,y:5},{x:8,y:5}],
};
export function sealedForkCells(route?: FirstRoute): readonly Cell[] {
  return route === 'north' ? [{x:3,y:6},{x:7,y:6}]
    : route === 'south' ? [{x:3,y:4},{x:7,y:4}] : [];
}

const sameCell = (a: Cell, b: Cell) => a.x === b.x && a.y === b.y;

/** The forge is usable from its checkpoint and the adjacent Charon stop.
 * This is interaction range only; it doesn't reopen any traversed route. */
export function isForgeInReach(position: Cell): boolean {
  return sameCell(position, charonCheckpoint) || sameCell(position, { x: 9, y: 5 });
}

/** Only forward passage along the chosen fork; teleporting to a checkpoint is separate. */
export function firstRouteStep(progress: FloorProgress, from: Cell, to: Cell): 'allowed' | 'choose' | 'blocked' {
  if (from.y === 5 && (from.x === 1 || from.x === 2 || (from.x >= 8 && from.x <= 13))) {
    return to.y === 5 && to.x === from.x + 1 ? 'allowed' : 'blocked';
  }
  if (!progress.firstRoute) {
    if (sameCell(from,{x:3,y:5})) return (sameCell(to,{x:3,y:4}) || sameCell(to,{x:3,y:6})) ? 'choose' : 'blocked';
    return 'blocked';
  }
  const path = forkPaths[progress.firstRoute];
  const index = path.findIndex(cell => sameCell(cell,from));
  if (index >= 0 && index < path.length - 1) return sameCell(path[index+1],to) ? 'allowed' : 'blocked';
  return 'blocked';
}

export interface FloorProgress {
  readonly firstRoute?: FirstRoute;
  readonly threads: number;
  readonly drachmas: number;
  readonly checkpoint: Cell;
  readonly cleared: readonly string[];
  readonly lostEncounters: readonly string[];
  readonly bypassedEncounters: readonly string[];
  readonly guardianWoundHpMilli?: number;
  readonly claimedLoot: readonly string[];
  readonly collected: readonly string[];
  readonly purchases: readonly string[];
  readonly complete: boolean;
}

export function createFloorProgress(): FloorProgress {
  return { threads: 5, drachmas: 10, checkpoint: floorStart, cleared: [], lostEncounters: [], bypassedEncounters: [], claimedLoot: [], collected: [], purchases: [], complete: false };
}

function once(ids: readonly string[], id: string): boolean { return !ids.includes(id); }

export function markCheckpoint(progress: FloorProgress, cell: Cell): FloorProgress {
  if (cell.x !== charonCheckpoint.x || cell.y !== charonCheckpoint.y) return progress;
  return { ...progress, checkpoint: charonCheckpoint };
}

export function recordEncounterVictory(progress: FloorProgress, enemy: FloorEncounter): FloorProgress {
  if (encounterResolved(progress, enemy.id)) return progress;
  return { ...progress, cleared: [...progress.cleared, enemy.id], drachmas: progress.drachmas + enemy.rewardDrachmas };
}

/** Collect on the vase's own tile, or from the single tile you are facing. */
export function floorCacheInReach(progress: FloorProgress, position: Cell, facing: number) {
  const facingCell = ahead(position, facing);
  return floorActors.find(actor => actor.kind === 'cache' && 'requiresClear' in actor &&
    progress.cleared.includes(actor.requiresClear) && !progress.collected.includes(actor.id) &&
    (sameCell(actor, position) || sameCell(actor, facingCell)));
}

export function collectFloorCache(progress: FloorProgress, cacheId: string): FloorProgress {
  if (!once(progress.collected, cacheId)) return progress;
  const cache = floorActors.find(actor => actor.id === cacheId && actor.kind === 'cache');
  if (!cache || !('requiresClear' in cache) || !cache.requiresClear || !progress.cleared.includes(cache.requiresClear)) return progress;
  const amount = cacheId === 'south-cache' ? 16 : 8;
  return { ...progress, collected: [...progress.collected, cacheId], drachmas: progress.drachmas + amount };
}

function placeInFirstOpenCell(board: InventoryState, item: ItemInstance): { state: InventoryState; anchor: Cell } | undefined {
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) {
    const result = applyCommand(board, { type: 'Place', instance: item, anchor: { x, y }, rotation: 0 }, floorContent.inventoryRegistry, floorContent.inventoryRules);
    if (result.ok) return { state: result.state, anchor: { x, y } };
  }
  return undefined;
}

export type FloorPurchase =
  | { readonly ok: true; readonly progress: FloorProgress; readonly board: InventoryState; readonly anchor: Cell }
  | { readonly ok: false; readonly reason: 'already-purchased' | 'insufficient-drachmas' | 'no-room' | 'offer-closed' };

export function purchaseCharonOffer(progress: FloorProgress, board: InventoryState, offerId: string = charonOffer.id): FloorPurchase {
  const offer = charonOffers.find(entry => entry.id === offerId);
  if (!offer) return { ok: false, reason: 'offer-closed' };
  if (progress.purchases.includes(offer.id)) return { ok: false, reason: 'already-purchased' };
  if (progress.drachmas < offer.cost) return { ok: false, reason: 'insufficient-drachmas' };
  if (!encounterResolved(progress,'north-raider') && !encounterResolved(progress,'south-gateward')) return { ok: false, reason: 'offer-closed' };
  const placed = placeInFirstOpenCell(board, offer.item);
  if (!placed) return { ok: false, reason: 'no-room' };
  return {
    ok: true,
    board: placed.state,
    anchor: placed.anchor,
    progress: { ...progress, drachmas: progress.drachmas - offer.cost, purchases: [...progress.purchases, offer.id] },
  };
}

export type ThreadLoss = { readonly progress: FloorProgress; readonly ended: boolean };
export function loseOneThread(progress: FloorProgress): ThreadLoss {
  if (progress.complete || progress.threads <= 0) return { progress, ended: progress.threads <= 0 };
  const threads = progress.threads - 1;
  return { progress: { ...progress, threads }, ended: threads === 0 };
}

export function encounterResolved(progress: FloorProgress, enemyId: string): boolean {
  return progress.cleared.includes(enemyId) || progress.bypassedEncounters.includes(enemyId);
}

export function canBypassEncounter(progress: FloorProgress, enemyId: string): boolean {
  const enemy = floorEncounters.find(candidate => candidate.id === enemyId);
  return Boolean(enemy && enemy.route !== 'guardian' && progress.threads > 0 && !progress.complete
    && progress.lostEncounters.includes(enemyId) && !encounterResolved(progress,enemyId));
}

export function bypassEncounter(progress: FloorProgress, enemyId: string): FloorProgress {
  return canBypassEncounter(progress,enemyId)
    ? { ...progress, bypassedEncounters: [...progress.bypassedEncounters,enemyId] }
    : progress;
}

/** Only an actual enemy victory consumes the attempt and enables recovery. */
export function recordEncounterDefeat(progress: FloorProgress, enemy: FloorEncounter, battle: BattleResult): ThreadLoss {
  if (battle.outcome.type !== 'victory' || battle.outcome.winnerId !== enemy.id || encounterResolved(progress,enemy.id)) {
    return {progress,ended:progress.threads <= 0};
  }
  const loss = loseOneThread(progress);
  if (loss.progress === progress) return loss;
  const hp = battle.finalStates.find(actor => actor.combatantId === enemy.id)?.hpMilli;
  const guardianWoundHpMilli = enemy.route === 'guardian' && hp !== undefined
    ? Math.max(1000,Math.min(progress.guardianWoundHpMilli ?? enemy.hp,enemy.hp,hp))
    : progress.guardianWoundHpMilli;
  return { ...loss, progress: { ...loss.progress, guardianWoundHpMilli,
    lostEncounters: once(progress.lostEncounters,enemy.id) ? [...progress.lostEncounters,enemy.id] : progress.lostEncounters } };
}

export function encounterStartingHp(enemy: FloorEncounter, progress?: FloorProgress): number {
  return enemy.route === 'guardian' ? progress?.guardianWoundHpMilli ?? enemy.hp : enemy.hp;
}

export function finishFloor(progress: FloorProgress): FloorProgress {
  return progress.cleared.includes('floor-guardian') ? { ...progress, complete: true } : progress;
}

export function ahead(position: Cell, facing: number, step = 1): Cell {
  const [dx, dy] = directions[facing];
  return { x: position.x + dx * step, y: position.y + dy * step };
}

export function simulateFloorEncounter(
  inventory: InventoryState,
  hp: number,
  enemyId: string,
  attempt = 0,
  heroId: ExpeditionHeroId = 'hoplite',
  progression: HeroProgress = createHeroProgress(heroId),
  progress?: FloorProgress,
): BattleResult {
  const enemy = floorEncounters.find(candidate => candidate.id === enemyId);
  if (!enemy) throw new Error(`Unknown floor encounter: ${enemyId}`);
  const seed = 0x504c0000 + floorEncounters.indexOf(enemy) * 101 + attempt * 1009;
  function enemySnapshot(combatantId: string, board: InventoryState, max: number, start: number) {
    return value(resolveCombatantSnapshot({ combatantId, inventory: board, baseStats: {
      ...createDefaultBaseCombatantStats(floorContent.ruleset), maxHpMilli: max, startingHpMilli: start,
    } }, floorContent));
  }
  const heroSnapshot = value(resolveCombatantSnapshot({
    combatantId: heroId,
    inventory,
    baseStats: expeditionBaseStats(progression, floorContent.ruleset, hp),
  }, floorContent));
  const spec = value(createBattleSpec(seed, heroSnapshot, enemySnapshot(enemy.id, enemy.inventory, enemy.hp, encounterStartingHp(enemy,progress)), floorContent));
  return value(simulateBattle(spec, floorContent));
}

export const initialFloorBoard = starter;
