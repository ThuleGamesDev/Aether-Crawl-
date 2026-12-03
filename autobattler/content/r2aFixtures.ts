import type { InventoryItemDefinition } from '../inventory';
import {
  DEFAULT_BATTLE_RULESET, R2A_CONTENT_VERSION, R2A_RULESET_VERSION,
  deepFreeze, type BattleEffect, type BattleItemDefinition, type BattleItemTier, type BattleSynergyRule,
  type ContentPackageInput,
} from './model';
import { FIXTURE_CONTENT_INPUT } from './fixtures';
import { ContentRegistry } from './registry';

const cell = (x: number, y: number) => ({ x, y });
const effect = (id: string, action: BattleEffect['action']): BattleEffect => ({ id, trigger: 'onActivate', action });
const tierRecords = (records: readonly Omit<BattleItemTier, 'tier'>[]): readonly BattleItemTier[] =>
  records.map((record, index) => ({ ...record, tier: index + 1 }));
const rule = (
  id: string, geometry: BattleSynergyRule['selector']['geometry'], recipient: BattleSynergyRule['recipient'],
  stat: BattleSynergyRule['modifier']['stat'], amountBps: number,
  filter: Omit<BattleSynergyRule['selector'], 'geometry'> = {},
): BattleSynergyRule => ({
  id, selector: { geometry, ...filter }, recipient,
  modifier: { stat, operation: 'addPerMatch', amountBps },
});

const previewDefinitions: readonly InventoryItemDefinition[] = [
  {
    id: 'thunderforged_xiphos', name: 'Thunderforged Xiphos', kind: 'weapon', rarity: 'epic',
    affinities: ['storm', 'war'], footprint: [cell(0, 0), cell(0, 1), cell(0, 2)],
  },
  {
    id: 'aeolus_relay', name: 'Aeolus Relay', kind: 'catalyst', rarity: 'rare', affinities: ['storm'],
    footprint: [cell(0, 0)], synergyMarkers: [cell(1, 0)],
  },
  {
    id: 'aegis_link', name: 'Aegis Link', kind: 'shield', rarity: 'epic', affinities: ['earth', 'war'],
    footprint: [cell(0, 0), cell(1, 0), cell(0, 1), cell(1, 1)], synergyMarkers: [cell(2, 1), cell(1, 2)],
  },
  {
    id: 'hephaestus_ember', name: "Hephaestus' Ember", kind: 'spell', rarity: 'epic', affinities: ['fire'],
    footprint: [cell(0, 0), cell(1, 0), cell(0, 1)],
  },
  {
    id: 'laurel_of_apollo', name: 'Laurel of Apollo', kind: 'relic', rarity: 'rare', affinities: ['light'],
    footprint: [cell(0, 0), cell(0, 1)],
  },
  {
    id: 'war_standard', name: 'War Standard', kind: 'relic', rarity: 'rare', affinities: ['war'],
    footprint: [cell(0, 0), cell(1, 0), cell(2, 0), cell(1, 1)],
  },
];

const previewBattleItems: readonly BattleItemDefinition[] = [
  {
    definitionId: 'thunderforged_xiphos',
    tiers: tierRecords([
      { cooldownMs: 2_500, initialDelayMs: 1_800, staminaCostMilli: 4_000, synergies: [rule('storm_neighbor_rate', 'adjacent', 'source', 'activationRateBps', 800, { affinity: 'storm' })], effects: [effect('strike', { type: 'damage', target: 'opponent', damageType: 'physical', minAmountMilli: 12_000, maxAmountMilli: 16_000 })] },
      { cooldownMs: 2_400, initialDelayMs: 1_800, staminaCostMilli: 4_000, synergies: [rule('storm_neighbor_rate', 'adjacent', 'source', 'activationRateBps', 900, { affinity: 'storm' })], effects: [effect('strike', { type: 'damage', target: 'opponent', damageType: 'physical', minAmountMilli: 14_000, maxAmountMilli: 18_000 })] },
      { cooldownMs: 2_300, initialDelayMs: 1_800, staminaCostMilli: 4_000, synergies: [rule('storm_neighbor_rate', 'adjacent', 'source', 'activationRateBps', 1_000, { affinity: 'storm' })], effects: [effect('strike', { type: 'damage', target: 'opponent', damageType: 'physical', minAmountMilli: 16_000, maxAmountMilli: 20_000 })] },
      { cooldownMs: 2_200, initialDelayMs: 1_800, staminaCostMilli: 4_000, synergies: [rule('storm_neighbor_rate', 'adjacent', 'source', 'activationRateBps', 1_100, { affinity: 'storm' })], effects: [effect('strike', { type: 'damage', target: 'opponent', damageType: 'physical', minAmountMilli: 18_000, maxAmountMilli: 22_000 })] },
      { cooldownMs: 2_100, initialDelayMs: 1_800, staminaCostMilli: 4_000, synergies: [rule('storm_neighbor_rate', 'adjacent', 'source', 'activationRateBps', 1_200, { affinity: 'storm' })], effects: [effect('strike', { type: 'damage', target: 'opponent', damageType: 'physical', minAmountMilli: 20_000, maxAmountMilli: 24_000 })] },
    ]),
  },
  {
    definitionId: 'aeolus_relay',
    tiers: tierRecords([
      { cooldownMs: 7_000, initialDelayMs: 2_500, effects: [effect('spark', { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 1_000 })], synergies: [rule('marked_storm_rate', 'marked', 'eachMatch', 'activationRateBps', 1_200, { affinity: 'storm' })] },
      { cooldownMs: 6_700, initialDelayMs: 2_500, effects: [effect('spark', { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 1_200 })], synergies: [rule('marked_storm_rate', 'marked', 'eachMatch', 'activationRateBps', 1_300, { affinity: 'storm' })] },
      { cooldownMs: 6_400, initialDelayMs: 2_500, effects: [effect('spark', { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 1_400 })], synergies: [rule('marked_storm_rate', 'marked', 'eachMatch', 'activationRateBps', 1_400, { affinity: 'storm' })] },
      { cooldownMs: 6_100, initialDelayMs: 2_500, effects: [effect('spark', { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 1_600 })], synergies: [rule('marked_storm_rate', 'marked', 'eachMatch', 'activationRateBps', 1_500, { affinity: 'storm' })] },
      { cooldownMs: 5_800, initialDelayMs: 2_500, effects: [effect('spark', { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 1_800 })], synergies: [rule('marked_storm_rate', 'marked', 'eachMatch', 'activationRateBps', 1_600, { affinity: 'storm' })] },
    ]),
  },
  {
    definitionId: 'aegis_link',
    tiers: tierRecords([
      { cooldownMs: 4_000, effects: [effect('guard', { type: 'grantArmor', target: 'self', amountMilli: 7_000 })], synergies: [rule('marked_shield_armor', 'marked', 'eachMatch', 'armorBonusBps', 1_500, { kind: 'shield' })] },
      { cooldownMs: 3_900, effects: [effect('guard', { type: 'grantArmor', target: 'self', amountMilli: 8_000 })], synergies: [rule('marked_shield_armor', 'marked', 'eachMatch', 'armorBonusBps', 1_600, { kind: 'shield' })] },
      { cooldownMs: 3_800, effects: [effect('guard', { type: 'grantArmor', target: 'self', amountMilli: 9_000 })], synergies: [rule('marked_shield_armor', 'marked', 'eachMatch', 'armorBonusBps', 1_700, { kind: 'shield' })] },
      { cooldownMs: 3_700, effects: [effect('guard', { type: 'grantArmor', target: 'self', amountMilli: 10_000 })], synergies: [rule('marked_shield_armor', 'marked', 'eachMatch', 'armorBonusBps', 1_800, { kind: 'shield' })] },
      { cooldownMs: 3_600, effects: [effect('guard', { type: 'grantArmor', target: 'self', amountMilli: 11_000 })], synergies: [rule('marked_shield_armor', 'marked', 'eachMatch', 'armorBonusBps', 1_900, { kind: 'shield' })] },
    ]),
  },
  {
    definitionId: 'hephaestus_ember',
    tiers: tierRecords([
      { cooldownMs: 3_000, initialDelayMs: 1_000, staminaCostMilli: 5_000, effects: [effect('ember', { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 7_000 }), effect('burn', { type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 1, damagePerStackMilli: 1_500, tickIntervalMs: 1_000, durationMs: 4_000 })], synergies: [rule('fire_neighbor_damage', 'adjacent', 'source', 'damageBonusBps', 1_000, { affinity: 'fire' })] },
      { cooldownMs: 2_900, initialDelayMs: 1_000, staminaCostMilli: 5_000, effects: [effect('ember', { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 8_000 }), effect('burn', { type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 1, damagePerStackMilli: 1_800, tickIntervalMs: 1_000, durationMs: 4_000 })], synergies: [rule('fire_neighbor_damage', 'adjacent', 'source', 'damageBonusBps', 1_100, { affinity: 'fire' })] },
      { cooldownMs: 2_800, initialDelayMs: 1_000, staminaCostMilli: 5_000, effects: [effect('ember', { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 9_000 }), effect('burn', { type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 1, damagePerStackMilli: 2_000, tickIntervalMs: 1_000, durationMs: 4_000 })], synergies: [rule('fire_neighbor_damage', 'adjacent', 'source', 'damageBonusBps', 1_200, { affinity: 'fire' })] },
      { cooldownMs: 2_700, initialDelayMs: 1_000, staminaCostMilli: 5_000, effects: [effect('ember', { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 10_000 }), effect('burn', { type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 1, damagePerStackMilli: 2_300, tickIntervalMs: 1_000, durationMs: 4_000 })], synergies: [rule('fire_neighbor_damage', 'adjacent', 'source', 'damageBonusBps', 1_300, { affinity: 'fire' })] },
      { cooldownMs: 2_600, initialDelayMs: 1_000, staminaCostMilli: 5_000, effects: [effect('ember', { type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 12_000 }), effect('burn', { type: 'applyStatus', target: 'opponent', status: 'burn', stacks: 1, damagePerStackMilli: 2_500, tickIntervalMs: 1_000, durationMs: 4_000 })], synergies: [rule('fire_neighbor_damage', 'adjacent', 'source', 'damageBonusBps', 1_400, { affinity: 'fire' })] },
    ]),
  },
  {
    definitionId: 'laurel_of_apollo',
    tiers: tierRecords([
      { cooldownMs: 4_500, initialDelayMs: 1_500, effects: [effect('song', { type: 'heal', target: 'self', amountMilli: 5_000 })], synergies: [rule('light_neighbor_healing', 'adjacent', 'eachMatch', 'healingBonusBps', 1_200, { affinity: 'light' })] },
      { cooldownMs: 4_400, initialDelayMs: 1_500, effects: [effect('song', { type: 'heal', target: 'self', amountMilli: 6_000 })], synergies: [rule('light_neighbor_healing', 'adjacent', 'eachMatch', 'healingBonusBps', 1_300, { affinity: 'light' })] },
      { cooldownMs: 4_300, initialDelayMs: 1_500, effects: [effect('song', { type: 'heal', target: 'self', amountMilli: 7_000 })], synergies: [rule('light_neighbor_healing', 'adjacent', 'eachMatch', 'healingBonusBps', 1_400, { affinity: 'light' })] },
      { cooldownMs: 4_200, initialDelayMs: 1_500, effects: [effect('song', { type: 'heal', target: 'self', amountMilli: 8_000 })], synergies: [rule('light_neighbor_healing', 'adjacent', 'eachMatch', 'healingBonusBps', 1_500, { affinity: 'light' })] },
      { cooldownMs: 4_000, initialDelayMs: 1_500, effects: [effect('song', { type: 'heal', target: 'self', amountMilli: 10_000 })], synergies: [rule('light_neighbor_healing', 'adjacent', 'eachMatch', 'healingBonusBps', 1_600, { affinity: 'light' })] },
    ]),
  },
  {
    definitionId: 'war_standard',
    tiers: tierRecords([
      { passiveBonuses: { startingArmorMilli: 1_000 }, effects: [], synergies: [rule('war_weapon_damage', 'global', 'eachMatch', 'damageBonusBps', 500, { affinity: 'war', kind: 'weapon' })] },
      { passiveBonuses: { startingArmorMilli: 1_200 }, effects: [], synergies: [rule('war_weapon_damage', 'global', 'eachMatch', 'damageBonusBps', 600, { affinity: 'war', kind: 'weapon' })] },
      { passiveBonuses: { startingArmorMilli: 1_400 }, effects: [], synergies: [rule('war_weapon_damage', 'global', 'eachMatch', 'damageBonusBps', 700, { affinity: 'war', kind: 'weapon' })] },
      { passiveBonuses: { startingArmorMilli: 1_600 }, effects: [], synergies: [rule('war_weapon_damage', 'global', 'eachMatch', 'damageBonusBps', 800, { affinity: 'war', kind: 'weapon' })] },
      { passiveBonuses: { startingArmorMilli: 1_800 }, effects: [], synergies: [rule('war_weapon_damage', 'global', 'eachMatch', 'damageBonusBps', 900, { affinity: 'war', kind: 'weapon' })] },
    ]),
  },
];

export const R2A_FIXTURE_CONTENT_INPUT: ContentPackageInput = deepFreeze({
  contentVersion: R2A_CONTENT_VERSION,
  inventoryRules: FIXTURE_CONTENT_INPUT.inventoryRules,
  inventoryDefinitions: [...FIXTURE_CONTENT_INPUT.inventoryDefinitions, ...previewDefinitions],
  battleItems: [...FIXTURE_CONTENT_INPUT.battleItems, ...previewBattleItems],
  ruleset: { ...DEFAULT_BATTLE_RULESET, version: R2A_RULESET_VERSION },
});

export const R2A_FIXTURE_CONTENT = ContentRegistry.create(R2A_FIXTURE_CONTENT_INPUT);
