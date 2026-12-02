import type { InventoryItemDefinition } from '../inventory';
import {
  CONTENT_VERSION, DEFAULT_BATTLE_RULESET, DEFAULT_INVENTORY_RULES,
  deepFreeze, type BattleEffect, type BattleItemDefinition, type BattleItemTier, type ContentPackageInput,
} from './model';
import { ContentRegistry } from './registry';

const cell = (x: number, y: number) => ({ x, y });
const shapes = {
  dot: [cell(0, 0)],
  line2: [cell(0, 0), cell(0, 1)],
  line3: [cell(0, 0), cell(0, 1), cell(0, 2)],
  line4: [cell(0, 0), cell(0, 1), cell(0, 2), cell(0, 3)],
  square: [cell(0, 0), cell(1, 0), cell(0, 1), cell(1, 1)],
  elbow: [cell(0, 0), cell(1, 0), cell(0, 1)],
  tee: [cell(0, 0), cell(1, 0), cell(2, 0), cell(1, 1)],
} as const;

const inventoryDefinitions: readonly InventoryItemDefinition[] = [
  { id: 'bronze_xiphos', name: 'Bronze Xiphos', kind: 'weapon', rarity: 'common', affinities: ['war'], footprint: shapes.line3 },
  { id: 'dory', name: 'Dory', kind: 'weapon', rarity: 'uncommon', affinities: ['war'], footprint: shapes.line4 },
  { id: 'bronze_kopis', name: 'Bronze Kopis', kind: 'weapon', rarity: 'common', affinities: ['war'], footprint: shapes.line2 },
  { id: 'ember_wand', name: 'Ember Wand', kind: 'spell', rarity: 'uncommon', affinities: ['fire'], footprint: shapes.line3 },
  { id: 'cinder_charm', name: 'Cinder Charm', kind: 'charm', rarity: 'common', affinities: ['fire'], footprint: shapes.dot },
  { id: 'bronze_aspis', name: 'Bronze Aspis', kind: 'shield', rarity: 'common', affinities: ['earth', 'war'], footprint: shapes.square },
  { id: 'linen_cuirass', name: 'Linen Cuirass', kind: 'armor', rarity: 'common', affinities: ['earth'], footprint: shapes.elbow },
  { id: 'ambrosia_flask', name: 'Ambrosia Flask', kind: 'consumable', rarity: 'uncommon', affinities: ['light'], footprint: shapes.dot },
  { id: 'healing_lyre', name: 'Healing Lyre', kind: 'relic', rarity: 'rare', affinities: ['light', 'nature'], footprint: shapes.tee },
  { id: 'aeolus_token', name: 'Aeolus Token', kind: 'charm', rarity: 'rare', affinities: ['storm'], footprint: shapes.dot },
  { id: 'wind_bell', name: 'Wind Bell', kind: 'catalyst', rarity: 'uncommon', affinities: ['storm'], footprint: shapes.line2 },
  { id: 'restorative_draught', name: 'Restorative Draught', kind: 'consumable', rarity: 'common', affinities: ['nature'], footprint: shapes.dot },
];

const effect = (id: string, trigger: BattleEffect['trigger'], action: BattleEffect['action']): BattleEffect => ({ id, trigger, action });
const repeatedTiers = (records: readonly Omit<BattleItemTier, 'tier'>[]): readonly BattleItemTier[] =>
  records.map((record, index) => ({ ...record, tier: index + 1 }));

const battleItems: readonly BattleItemDefinition[] = [
  {
    definitionId: 'bronze_xiphos',
    tiers: repeatedTiers([
      { cooldownMs: 2_400, initialDelayMs: 2_400, staminaCostMilli: 4_000, effects: [
        effect('strike', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'physical', minAmountMilli: 12_000, maxAmountMilli: 16_000 }),
      ] },
      { cooldownMs: 2_350, initialDelayMs: 2_350, staminaCostMilli: 4_000, effects: [
        effect('strike', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'physical', minAmountMilli: 14_000, maxAmountMilli: 18_000 }),
      ] },
      { cooldownMs: 2_300, initialDelayMs: 2_300, staminaCostMilli: 4_000, effects: [
        effect('strike', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'physical', minAmountMilli: 16_000, maxAmountMilli: 20_000 }),
      ] },
      { cooldownMs: 2_250, initialDelayMs: 2_250, staminaCostMilli: 4_000, effects: [
        effect('strike', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'physical', minAmountMilli: 19_000, maxAmountMilli: 23_000 }),
      ] },
      { cooldownMs: 2_200, initialDelayMs: 2_200, staminaCostMilli: 4_000, effects: [
        effect('strike', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'physical', minAmountMilli: 22_000, maxAmountMilli: 26_000 }),
      ] },
    ]),
  },
  {
    definitionId: 'dory',
    tiers: repeatedTiers([
      { cooldownMs: 3_600, initialDelayMs: 3_600, staminaCostMilli: 6_000, effects: [effect('thrust', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 20_000 })] },
      { cooldownMs: 3_500, initialDelayMs: 3_500, staminaCostMilli: 6_000, effects: [effect('thrust', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 23_000 })] },
      { cooldownMs: 3_400, initialDelayMs: 3_400, staminaCostMilli: 6_000, effects: [effect('thrust', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 26_000 })] },
      { cooldownMs: 3_300, initialDelayMs: 3_300, staminaCostMilli: 6_000, effects: [effect('thrust', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 30_000 })] },
      { cooldownMs: 3_200, initialDelayMs: 3_200, staminaCostMilli: 6_000, effects: [effect('thrust', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 35_000 })] },
    ]),
  },
  {
    definitionId: 'bronze_kopis',
    tiers: repeatedTiers([
      { cooldownMs: 1_200, initialDelayMs: 0, staminaCostMilli: 2_000, effects: [effect('slash', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 8_000 })] },
      { cooldownMs: 1_150, initialDelayMs: 0, staminaCostMilli: 2_000, effects: [effect('slash', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 9_000 })] },
      { cooldownMs: 1_100, initialDelayMs: 0, staminaCostMilli: 2_000, effects: [effect('slash', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 10_000 })] },
      { cooldownMs: 1_050, initialDelayMs: 0, staminaCostMilli: 2_000, effects: [effect('slash', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 11_000 })] },
      { cooldownMs: 1_000, initialDelayMs: 0, staminaCostMilli: 2_000, effects: [effect('slash', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 12_000 })] },
    ]),
  },
  {
    definitionId: 'ember_wand',
    tiers: repeatedTiers([
      { cooldownMs: 3_000, initialDelayMs: 1_000, staminaCostMilli: 5_000, effects: [
        effect('ember', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 7_000 }),
        effect('burn', 'onActivate', { type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 1, damagePerStackMilli: 1_500, tickIntervalMs: 1_000, durationMs: 4_000 }),
      ] },
      { cooldownMs: 2_900, initialDelayMs: 1_000, staminaCostMilli: 5_000, effects: [
        effect('ember', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 8_000 }),
        effect('burn', 'onActivate', { type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 1, damagePerStackMilli: 1_800, tickIntervalMs: 1_000, durationMs: 4_000 }),
      ] },
      { cooldownMs: 2_800, initialDelayMs: 1_000, staminaCostMilli: 5_000, effects: [
        effect('ember', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 9_000 }),
        effect('burn', 'onActivate', { type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 1, damagePerStackMilli: 2_000, tickIntervalMs: 1_000, durationMs: 4_000 }),
      ] },
      { cooldownMs: 2_700, initialDelayMs: 1_000, staminaCostMilli: 5_000, effects: [
        effect('ember', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 10_000 }),
        effect('burn', 'onActivate', { type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 1, damagePerStackMilli: 2_300, tickIntervalMs: 1_000, durationMs: 4_000 }),
      ] },
      { cooldownMs: 2_600, initialDelayMs: 1_000, staminaCostMilli: 5_000, effects: [
        effect('ember', 'onActivate', { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 12_000 }),
        effect('burn', 'onActivate', { type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 1, damagePerStackMilli: 2_500, tickIntervalMs: 1_000, durationMs: 4_000 }),
      ] },
    ]),
  },
  {
    definitionId: 'cinder_charm',
    tiers: repeatedTiers([
      { cooldownMs: 5_000, initialDelayMs: 2_000, effects: [effect('cinder', 'onActivate', { type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 1, damagePerStackMilli: 1_000, tickIntervalMs: 1_000, durationMs: 3_000 })] },
      { cooldownMs: 4_800, initialDelayMs: 2_000, effects: [effect('cinder', 'onActivate', { type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 1, damagePerStackMilli: 1_200, tickIntervalMs: 1_000, durationMs: 3_000 })] },
      { cooldownMs: 4_600, initialDelayMs: 2_000, effects: [effect('cinder', 'onActivate', { type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 2, damagePerStackMilli: 1_200, tickIntervalMs: 1_000, durationMs: 3_000 })] },
      { cooldownMs: 4_400, initialDelayMs: 2_000, effects: [effect('cinder', 'onActivate', { type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 2, damagePerStackMilli: 1_500, tickIntervalMs: 1_000, durationMs: 3_000 })] },
      { cooldownMs: 4_200, initialDelayMs: 2_000, effects: [effect('cinder', 'onActivate', { type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 3, damagePerStackMilli: 1_500, tickIntervalMs: 1_000, durationMs: 3_000 })] },
    ]),
  },
  {
    definitionId: 'bronze_aspis',
    tiers: repeatedTiers([
      { cooldownMs: 3_500, initialDelayMs: 0, effects: [
        effect('guard', 'onActivate', { type: 'grantArmor', target: 'self', amountMilli: 8_000 }),
        effect('brace', 'onDamageTaken', { type: 'grantArmor', target: 'self', amountMilli: 1_000 }),
      ] },
      { cooldownMs: 3_400, initialDelayMs: 0, effects: [
        effect('guard', 'onActivate', { type: 'grantArmor', target: 'self', amountMilli: 10_000 }),
        effect('brace', 'onDamageTaken', { type: 'grantArmor', target: 'self', amountMilli: 1_200 }),
      ] },
      { cooldownMs: 3_300, initialDelayMs: 0, effects: [
        effect('guard', 'onActivate', { type: 'grantArmor', target: 'self', amountMilli: 12_000 }),
        effect('brace', 'onDamageTaken', { type: 'grantArmor', target: 'self', amountMilli: 1_500 }),
      ] },
      { cooldownMs: 3_200, initialDelayMs: 0, effects: [
        effect('guard', 'onActivate', { type: 'grantArmor', target: 'self', amountMilli: 15_000 }),
        effect('brace', 'onDamageTaken', { type: 'grantArmor', target: 'self', amountMilli: 1_800 }),
      ] },
      { cooldownMs: 3_000, initialDelayMs: 0, effects: [
        effect('guard', 'onActivate', { type: 'grantArmor', target: 'self', amountMilli: 18_000 }),
        effect('brace', 'onDamageTaken', { type: 'grantArmor', target: 'self', amountMilli: 2_000 }),
      ] },
    ]),
  },
  {
    definitionId: 'linen_cuirass',
    tiers: repeatedTiers([
      { passiveBonuses: { startingArmorMilli: 12_000 }, effects: [] },
      { passiveBonuses: { startingArmorMilli: 14_000 }, effects: [] },
      { passiveBonuses: { startingArmorMilli: 16_000 }, effects: [] },
      { passiveBonuses: { startingArmorMilli: 18_000 }, effects: [] },
      { passiveBonuses: { startingArmorMilli: 21_000 }, effects: [] },
    ]),
  },
  {
    definitionId: 'ambrosia_flask',
    tiers: repeatedTiers([
      { cooldownMs: 12_000, initialDelayMs: 6_000, effects: [effect('drink', 'onActivate', { type: 'heal', target: 'self', amountMilli: 18_000 })] },
      { cooldownMs: 11_500, initialDelayMs: 6_000, effects: [effect('drink', 'onActivate', { type: 'heal', target: 'self', amountMilli: 22_000 })] },
      { cooldownMs: 11_000, initialDelayMs: 6_000, effects: [effect('drink', 'onActivate', { type: 'heal', target: 'self', amountMilli: 26_000 })] },
      { cooldownMs: 10_500, initialDelayMs: 6_000, effects: [effect('drink', 'onActivate', { type: 'heal', target: 'self', amountMilli: 30_000 })] },
      { cooldownMs: 10_000, initialDelayMs: 6_000, effects: [effect('drink', 'onActivate', { type: 'heal', target: 'self', amountMilli: 35_000 })] },
    ]),
  },
  {
    definitionId: 'healing_lyre',
    tiers: repeatedTiers([
      { cooldownMs: 4_500, initialDelayMs: 1_500, effects: [effect('song', 'onActivate', { type: 'heal', target: 'self', amountMilli: 5_000 })] },
      { cooldownMs: 4_400, initialDelayMs: 1_500, effects: [effect('song', 'onActivate', { type: 'heal', target: 'self', amountMilli: 6_000 })] },
      { cooldownMs: 4_300, initialDelayMs: 1_500, effects: [effect('song', 'onActivate', { type: 'heal', target: 'self', amountMilli: 7_000 })] },
      { cooldownMs: 4_200, initialDelayMs: 1_500, effects: [effect('song', 'onActivate', { type: 'heal', target: 'self', amountMilli: 8_000 })] },
      { cooldownMs: 4_000, initialDelayMs: 1_500, effects: [effect('song', 'onActivate', { type: 'heal', target: 'self', amountMilli: 10_000 })] },
    ]),
  },
  {
    definitionId: 'aeolus_token',
    tiers: repeatedTiers([
      { passiveBonuses: { activationRateBps: 1_000 }, effects: [] },
      { passiveBonuses: { activationRateBps: 1_250 }, effects: [] },
      { passiveBonuses: { activationRateBps: 1_500 }, effects: [] },
      { passiveBonuses: { activationRateBps: 1_800 }, effects: [] },
      { passiveBonuses: { activationRateBps: 2_200 }, effects: [] },
    ]),
  },
  {
    definitionId: 'wind_bell',
    tiers: repeatedTiers([
      { cooldownMs: 9_000, initialDelayMs: 0, staminaCostMilli: 3_000, effects: [effect('haste', 'onActivate', { type: 'modifyStat', target: 'self', stat: 'activationRateBps', amountBps: 2_500, durationMs: 5_000, stacking: 'refresh' })] },
      { cooldownMs: 8_500, initialDelayMs: 0, staminaCostMilli: 3_000, effects: [effect('haste', 'onActivate', { type: 'modifyStat', target: 'self', stat: 'activationRateBps', amountBps: 3_000, durationMs: 5_500, stacking: 'refresh' })] },
      { cooldownMs: 8_000, initialDelayMs: 0, staminaCostMilli: 3_000, effects: [effect('haste', 'onActivate', { type: 'modifyStat', target: 'self', stat: 'activationRateBps', amountBps: 3_500, durationMs: 6_000, stacking: 'refresh' })] },
      { cooldownMs: 7_500, initialDelayMs: 3_000, staminaCostMilli: 3_000, effects: [effect('haste', 'onActivate', { type: 'modifyStat', target: 'self', stat: 'activationRateBps', amountBps: 4_000, durationMs: 6_000, stacking: 'refresh' })] },
      { cooldownMs: 7_000, initialDelayMs: 3_000, staminaCostMilli: 3_000, effects: [effect('haste', 'onActivate', { type: 'modifyStat', target: 'self', stat: 'activationRateBps', amountBps: 5_000, durationMs: 7_000, stacking: 'refresh' })] },
    ]),
  },
  {
    definitionId: 'restorative_draught',
    tiers: repeatedTiers([
      { cooldownMs: 8_000, initialDelayMs: 4_000, effects: [effect('restore', 'onActivate', { type: 'gainResource', target: 'self', resource: 'stamina', amountMilli: 8_000 })] },
      { cooldownMs: 7_500, initialDelayMs: 4_000, effects: [effect('restore', 'onActivate', { type: 'gainResource', target: 'self', resource: 'stamina', amountMilli: 9_000 })] },
      { cooldownMs: 7_000, initialDelayMs: 4_000, effects: [effect('restore', 'onActivate', { type: 'gainResource', target: 'self', resource: 'stamina', amountMilli: 10_000 })] },
      { cooldownMs: 6_500, initialDelayMs: 4_000, effects: [effect('restore', 'onActivate', { type: 'gainResource', target: 'self', resource: 'stamina', amountMilli: 11_000 })] },
      { cooldownMs: 6_000, initialDelayMs: 4_000, effects: [effect('restore', 'onActivate', { type: 'gainResource', target: 'self', resource: 'stamina', amountMilli: 12_000 })] },
    ]),
  },
];

export const FIXTURE_CONTENT_INPUT: ContentPackageInput = deepFreeze({
  contentVersion: CONTENT_VERSION,
  inventoryRules: DEFAULT_INVENTORY_RULES,
  inventoryDefinitions,
  battleItems,
  ruleset: DEFAULT_BATTLE_RULESET,
});

export const FIXTURE_CONTENT = ContentRegistry.create(FIXTURE_CONTENT_INPUT);
