import type { InventoryItemDefinition } from '../inventory';
import {
  R2B_BATTLE_RULESET,
  R2B_CONTENT_VERSION,
  deepFreeze,
  type BattleEffect,
  type BattleItemDefinition,
  type BattleItemTier,
  type BaseCombatantStats,
  type CombatAction,
  type ContentPackageInput,
} from './model';
import { ContentRegistry } from './registry';
import { R2A_FIXTURE_CONTENT_INPUT } from './r2aFixtures';

const cell = (x: number, y: number) => ({ x, y });
const effect = (
  id: string,
  trigger: BattleEffect['trigger'],
  action: CombatAction,
  extra: Pick<BattleEffect, 'conditions' | 'chanceBps' | 'internalCooldownMs'> = {},
): BattleEffect => ({ id, trigger, action, ...extra });

const tierRecords = (factory: (tierIndex: number) => Omit<BattleItemTier, 'tier'>): readonly BattleItemTier[] =>
  Array.from({ length: 5 }, (_, tierIndex) => ({ tier: tierIndex + 1, ...factory(tierIndex) }));

const definitions: readonly InventoryItemDefinition[] = [
  {
    id: 'thunderstone', name: 'Thunderstone', kind: 'weapon', rarity: 'rare', affinities: ['storm', 'war'], iconAssetId: 'r2b_thunderstone',
    footprint: [cell(0, 0), cell(0, 1)],
  },
  {
    id: 'zeus_conduit', name: "Zeus' Conduit", kind: 'catalyst', rarity: 'epic', affinities: ['storm'], iconAssetId: 'r2b_zeus_conduit',
    footprint: [cell(0, 0)], synergyMarkers: [cell(2, 1)],
  },
  {
    id: 'titans_hammer', name: "Titan's Hammer", kind: 'weapon', rarity: 'epic', affinities: ['earth', 'war'], iconAssetId: 'r2b_titans_hammer',
    footprint: [cell(0, 0), cell(0, 1), cell(1, 1)],
  },
  {
    id: 'shield_of_retribution', name: 'Shield of Retribution', kind: 'shield', rarity: 'epic', affinities: ['earth', 'war'], iconAssetId: 'r2b_shield_of_retribution',
    footprint: [cell(0, 0), cell(1, 0), cell(0, 1), cell(1, 1)],
  },
  {
    id: 'venom_fang', name: 'Venom Fang', kind: 'weapon', rarity: 'rare', affinities: ['nature', 'war'], iconAssetId: 'r2b_venom_fang',
    footprint: [cell(0, 0), cell(0, 1)],
  },
  {
    id: 'bloodletting_kopis', name: 'Bloodletting Kopis', kind: 'weapon', rarity: 'epic', affinities: ['war'], iconAssetId: 'r2b_bloodletting_kopis',
    footprint: [cell(0, 0), cell(1, 0), cell(1, 1)],
  },
  {
    id: 'poseidons_pearl', name: "Poseidon's Pearl", kind: 'charm', rarity: 'rare', affinities: ['water'], iconAssetId: 'r2b_poseidons_pearl',
    footprint: [cell(0, 0)],
  },
  {
    id: 'demeters_seed', name: "Demeter's Seed", kind: 'relic', rarity: 'rare', affinities: ['nature'], iconAssetId: 'r2b_demeters_seed',
    footprint: [cell(0, 0), cell(1, 0)],
  },
  {
    id: 'apollos_vessel', name: "Apollo's Vessel", kind: 'relic', rarity: 'epic', affinities: ['light'], iconAssetId: 'r2b_apollos_vessel',
    footprint: [cell(0, 0), cell(0, 1)],
  },
  {
    id: 'purifying_laurel', name: 'Purifying Laurel', kind: 'relic', rarity: 'rare', affinities: ['light', 'nature'], iconAssetId: 'r2b_purifying_laurel',
    footprint: [cell(0, 0), cell(1, 0), cell(1, 1)],
  },
];

const items: readonly BattleItemDefinition[] = [
  {
    definitionId: 'thunderstone',
    tiers: tierRecords(tier => ({
      cooldownMs: 2_500 - tier * 100, initialDelayMs: 700, staminaCostMilli: 3_000,
      effects: [
        effect('strike', 'onActivate', {
          type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 5_000 + tier * 1_000,
        }),
        effect('shock-on-hit', 'onOwnHit', {
          type: 'applyStatus', target: 'opponent', status: 'shock', stacks: 1 + (tier >= 3 ? 1 : 0),
        }, { conditions: [{ type: 'eventAmountAtLeast', measure: 'effectiveHpDamageMilli', threshold: 1 }] }),
      ],
    })),
  },
  {
    definitionId: 'zeus_conduit',
    tiers: tierRecords(tier => ({
      cooldownMs: 5_000 - tier * 200, initialDelayMs: 1_000, staminaCostMilli: 1_000,
      effects: [
        effect('conduit-spark', 'onActivate', {
          type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 1_000 + tier * 500,
        }),
        effect('marked-storm-relay', 'onStatusApplied', {
          type: 'triggerItem',
          selector: { geometry: 'marked', affinity: 'storm', kind: 'weapon' },
          select: 'firstMatch',
        }, {
          chanceBps: 10_000,
          internalCooldownMs: 1_000,
          conditions: [
            { type: 'eventStatus', status: 'shock' },
            { type: 'sourceItem', relation: 'marked', affinity: 'storm', kind: 'weapon' },
          ],
        }),
      ],
    })),
  },
  {
    definitionId: 'titans_hammer',
    tiers: tierRecords(tier => ({
      cooldownMs: 3_500 - tier * 150, initialDelayMs: 900, staminaCostMilli: 5_000,
      effects: [
        effect('hammerfall', 'onActivate', {
          type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 6_000 + tier * 2_000,
        }),
        effect('armor-conversion', 'onActivate', {
          type: 'convertStat',
          source: { type: 'ownerArmor' },
          output: { type: 'damage', target: 'opponent', damageType: 'physical' },
          numerator: 1 + Math.floor(tier / 2), denominator: 1,
        }),
      ],
    })),
  },
  {
    definitionId: 'shield_of_retribution',
    tiers: tierRecords(tier => ({
      cooldownMs: 4_000 - tier * 150, initialDelayMs: 1_200, staminaCostMilli: 3_000,
      effects: [
        effect('brace', 'onActivate', { type: 'grantArmor', target: 'self', amountMilli: 5_000 + tier * 1_000 }),
        effect('retaliate', 'onArmorGained', {
          type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 2_000 + tier * 500,
        }, { conditions: [{ type: 'eventAmountAtLeast', measure: 'armorGainedMilli', threshold: 1 }] }),
      ],
    })),
  },
  {
    definitionId: 'venom_fang',
    tiers: tierRecords(tier => ({
      cooldownMs: 3_000 - tier * 100, initialDelayMs: 600, staminaCostMilli: 4_000,
      effects: [
        effect('fang-strike', 'onActivate', {
          type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 3_000 + tier * 700,
        }),
        effect('venom', 'onActivate', { type: 'applyStatus', target: 'opponent', status: 'poison', stacks: 1 + (tier >= 4 ? 1 : 0) }),
      ],
    })),
  },
  {
    definitionId: 'bloodletting_kopis',
    tiers: tierRecords(tier => ({
      cooldownMs: 2_700 - tier * 100, initialDelayMs: 800, staminaCostMilli: 3_500,
      effects: [
        effect('kopis-slash', 'onActivate', {
          type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 4_000 + tier * 900,
        }),
        effect('bleed-on-hit', 'onOwnHit', { type: 'applyStatus', target: 'opponent', status: 'bleed', stacks: 1 }, {
          conditions: [
            { type: 'eventDamageType', damageType: 'physical' },
            { type: 'eventAmountAtLeast', measure: 'effectiveHpDamageMilli', threshold: 1 },
          ],
        }),
      ],
    })),
  },
  {
    definitionId: 'poseidons_pearl',
    tiers: tierRecords(tier => ({
      cooldownMs: 4_000 - tier * 200, initialDelayMs: 900, staminaCostMilli: 3_000,
      effects: [
        effect('tidal-chill', 'onActivate', { type: 'applyStatus', target: 'opponent', status: 'chill', stacks: 1 + Math.floor(tier / 2) }),
        effect('tidal-surge', 'onActivate', {
          type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: 2_000 + tier * 500,
        }),
      ],
    })),
  },
  {
    definitionId: 'demeters_seed',
    tiers: tierRecords(tier => ({
      cooldownMs: 4_500 - tier * 200, initialDelayMs: 1_500, staminaCostMilli: 2_000,
      effects: [
        effect('renewal', 'onActivate', { type: 'applyStatus', target: 'self', status: 'regeneration', stacks: 1 + (tier >= 4 ? 1 : 0) }),
      ],
    })),
  },
  {
    definitionId: 'apollos_vessel',
    tiers: tierRecords(tier => ({
      cooldownMs: 4_000 - tier * 150, initialDelayMs: 1_000, staminaCostMilli: 3_000,
      effects: [
        effect('vessel-song', 'onActivate', { type: 'heal', target: 'self', amountMilli: 3_000 + tier * 1_000 }),
        effect('healing-to-armor', 'onHeal', {
          type: 'convertStat',
          source: { type: 'eventEffectiveHealing' },
          output: { type: 'grantArmor', target: 'self' },
          numerator: 1 + Math.floor(tier / 2), denominator: 1,
        }, {
          chanceBps: 10_000,
          internalCooldownMs: 1_000,
          conditions: [{ type: 'eventAmountAtLeast', measure: 'effectiveHealingMilli', threshold: 1 }],
        }),
      ],
    })),
  },
  {
    definitionId: 'purifying_laurel',
    tiers: tierRecords(tier => ({
      cooldownMs: 5_000 - tier * 200, initialDelayMs: 1_100, staminaCostMilli: 2_000,
      effects: [
        effect('purge-poison', 'onActivate', { type: 'removeStatus', target: 'self', status: 'poison', stacks: 1 + Math.floor(tier / 2) }),
        effect('purge-bleed', 'onActivate', { type: 'removeStatus', target: 'self', status: 'bleed', stacks: 1 }),
      ],
    })),
  },
];

function migrateLegacyBurnForR2B(action: CombatAction): CombatAction {
  if (action.type === 'applyStatus' && 'damagePerStackMilli' in action) {
    return { type: 'applyStatus', target: action.target, status: action.status, stacks: action.stacks };
  }
  return action;
}

const inheritedBattleItems: readonly BattleItemDefinition[] = R2A_FIXTURE_CONTENT_INPUT.battleItems.map(item => ({
  ...item,
  tiers: item.tiers.map(tier => ({
    ...tier,
    effects: tier.effects.map(effect => ({ ...effect, action: migrateLegacyBurnForR2B(effect.action) })),
  })),
}));

export const R2B_FIXTURE_CONTENT_INPUT: ContentPackageInput = deepFreeze({
  contentVersion: R2B_CONTENT_VERSION,
  inventoryRules: R2A_FIXTURE_CONTENT_INPUT.inventoryRules,
  inventoryDefinitions: [...R2A_FIXTURE_CONTENT_INPUT.inventoryDefinitions, ...definitions],
  battleItems: [...inheritedBattleItems, ...items],
  ruleset: R2B_BATTLE_RULESET,
});

export const R2B_FIXTURE_CONTENT = ContentRegistry.create(R2B_FIXTURE_CONTENT_INPUT);

export interface R2BFixturePlacement {
  readonly definitionId: string;
  readonly instanceId: string;
  readonly tier: number;
  readonly anchor: Readonly<{ x: number; y: number }>;
  readonly rotation: 0 | 1 | 2 | 3;
}

export interface R2BFixtureCombatant {
  readonly combatantId: string;
  readonly baseStats?: Partial<BaseCombatantStats>;
  readonly items: readonly R2BFixturePlacement[];
}

export interface R2BStudioScenario {
  readonly id: string;
  readonly pairId: string;
  readonly name: string;
  readonly description: string;
  readonly seed: number;
  readonly theseus: R2BFixtureCombatant;
  readonly gateward: R2BFixtureCombatant;
}

const kopisEnemy = (): R2BFixtureCombatant => ({
  combatantId: 'gateward',
  items: [{ definitionId: 'bronze_kopis', instanceId: 'fixture-kopis', tier: 1, anchor: { x: 0, y: 0 }, rotation: 0 }],
});

export const R2B_STUDIO_SCENARIOS: readonly R2BStudioScenario[] = deepFreeze([
  {
    id: 'storm-chain-linked', pairId: 'storm-chain', name: 'Storm Chain · Marked',
    description: 'Thunderstone applies Shock; Zeus’ Conduit uses its rotated mark to trigger the Storm weapon once per root.', seed: 0x523242,
    theseus: { combatantId: 'theseus', items: [
      { definitionId: 'zeus_conduit', instanceId: 'fixture-conduit', tier: 1, anchor: { x: 0, y: 0 }, rotation: 0 },
      { definitionId: 'thunderstone', instanceId: 'fixture-thunderstone', tier: 1, anchor: { x: 2, y: 0 }, rotation: 0 },
    ] }, gateward: kopisEnemy(),
  },
  {
    id: 'storm-chain-unlinked', pairId: 'storm-chain', name: 'Storm Chain · Unmarked',
    description: 'Same Storm items and seed, with the conduit marker away from Thunderstone.', seed: 0x523242,
    theseus: { combatantId: 'theseus', items: [
      { definitionId: 'zeus_conduit', instanceId: 'fixture-conduit', tier: 1, anchor: { x: 4, y: 0 }, rotation: 0 },
      { definitionId: 'thunderstone', instanceId: 'fixture-thunderstone', tier: 1, anchor: { x: 2, y: 0 }, rotation: 0 },
    ] }, gateward: kopisEnemy(),
  },
  {
    id: 'armor-conversion', pairId: 'armor-vs-physical', name: 'Armor Engine',
    description: 'Titan’s Hammer converts the current 15,000-HP Armor pool into physical damage.', seed: 0x523243,
    theseus: { combatantId: 'theseus', baseStats: { startingArmorMilli: 15_000_000 }, items: [
      { definitionId: 'titans_hammer', instanceId: 'fixture-hammer', tier: 2, anchor: { x: 0, y: 0 }, rotation: 0 },
    ] }, gateward: kopisEnemy(),
  },
  {
    id: 'physical-burst', pairId: 'armor-vs-physical', name: 'Physical Burst',
    description: 'Same seed and Armor, using a conventional physical weapon without conversion.', seed: 0x523243,
    theseus: { combatantId: 'theseus', baseStats: { startingArmorMilli: 15_000_000 }, items: [
      { definitionId: 'bronze_kopis', instanceId: 'fixture-kopis', tier: 2, anchor: { x: 0, y: 0 }, rotation: 0 },
    ] }, gateward: kopisEnemy(),
  },
  {
    id: 'fire-burn', pairId: 'fire-vs-chill', name: 'Fire · Burn',
    description: 'Hephaestus’ Ember applies source-attributed Burn and magic damage.', seed: 0x523244,
    theseus: { combatantId: 'theseus', items: [
      { definitionId: 'hephaestus_ember', instanceId: 'fixture-ember', tier: 2, anchor: { x: 0, y: 0 }, rotation: 0 },
    ] }, gateward: kopisEnemy(),
  },
  {
    id: 'water-chill', pairId: 'fire-vs-chill', name: 'Water · Chill',
    description: 'Poseidon’s Pearl slows future activation timers; already scheduled timers remain unchanged.', seed: 0x523244,
    theseus: { combatantId: 'theseus', items: [
      { definitionId: 'poseidons_pearl', instanceId: 'fixture-pearl', tier: 2, anchor: { x: 0, y: 0 }, rotation: 0 },
    ] }, gateward: kopisEnemy(),
  },
  {
    id: 'poison-bleed', pairId: 'periodic-vs-cleanse', name: 'Poison & Bleed',
    description: 'Two attributed periodic damage sources with distinct damage types.', seed: 0x523245,
    theseus: { combatantId: 'theseus', items: [
      { definitionId: 'venom_fang', instanceId: 'fixture-venom', tier: 2, anchor: { x: 0, y: 0 }, rotation: 0 },
      { definitionId: 'bloodletting_kopis', instanceId: 'fixture-blood', tier: 2, anchor: { x: 2, y: 0 }, rotation: 0 },
    ] }, gateward: kopisEnemy(),
  },
  {
    id: 'healing-cleanse', pairId: 'periodic-vs-cleanse', name: 'Healing & Cleanse',
    description: 'Regeneration supports the build while Purifying Laurel removes selected debuff stacks.', seed: 0x523245,
    theseus: { combatantId: 'theseus', items: [
      { definitionId: 'demeters_seed', instanceId: 'fixture-seed', tier: 2, anchor: { x: 0, y: 0 }, rotation: 0 },
      { definitionId: 'purifying_laurel', instanceId: 'fixture-laurel', tier: 2, anchor: { x: 2, y: 0 }, rotation: 0 },
    ] }, gateward: kopisEnemy(),
  },
  {
    id: 'healing-to-armor', pairId: 'heal-to-armor-vs-burst', name: 'Healing → Armor',
    description: 'Only effective healing is converted; overheal remains separate.', seed: 0x523246,
    theseus: { combatantId: 'theseus', baseStats: { startingHpMilli: 55_000 }, items: [
      { definitionId: 'apollos_vessel', instanceId: 'fixture-vessel', tier: 3, anchor: { x: 0, y: 0 }, rotation: 0 },
      { definitionId: 'shield_of_retribution', instanceId: 'fixture-retribution', tier: 1, anchor: { x: 3, y: 0 }, rotation: 0 },
    ] }, gateward: kopisEnemy(),
  },
  {
    id: 'burst-strike', pairId: 'heal-to-armor-vs-burst', name: 'Burst Strike',
    description: 'A direct physical build for the same seed and comparison opponent.', seed: 0x523246,
    theseus: { combatantId: 'theseus', items: [
      { definitionId: 'titans_hammer', instanceId: 'fixture-burst', tier: 3, anchor: { x: 0, y: 0 }, rotation: 0 },
      { definitionId: 'thunderstone', instanceId: 'fixture-stone', tier: 1, anchor: { x: 3, y: 0 }, rotation: 0 },
    ] }, gateward: kopisEnemy(),
  },
  {
    id: 'extreme-stack', pairId: 'extreme-stack', name: 'Extreme Armor & Rate',
    description: '15,000 Armor, 1,000% activation rate, Tier V conversion and uncapped valid action values.', seed: 0x523247,
    theseus: { combatantId: 'theseus', baseStats: { startingArmorMilli: 15_000_000, activationRateBps: 100_000 }, items: [
      { definitionId: 'titans_hammer', instanceId: 'fixture-extreme-hammer', tier: 5, anchor: { x: 0, y: 0 }, rotation: 0 },
      { definitionId: 'war_standard', instanceId: 'fixture-war-standard', tier: 5, anchor: { x: 3, y: 0 }, rotation: 0 },
    ] }, gateward: kopisEnemy(),
  },
  {
    id: 'root-cycle', pairId: 'root-and-heal-chains', name: 'Storm Chain · Root Guard',
    description: 'Thunderstone → Zeus’ Conduit → one extra Thunderstone activation; repeated root listeners are suppressed.', seed: 0x523248,
    theseus: { combatantId: 'theseus', items: [
      { definitionId: 'zeus_conduit', instanceId: 'fixture-cycle-conduit', tier: 1, anchor: { x: 0, y: 0 }, rotation: 0 },
      { definitionId: 'thunderstone', instanceId: 'fixture-cycle-stone', tier: 1, anchor: { x: 2, y: 0 }, rotation: 0 },
    ] }, gateward: kopisEnemy(),
  },
  {
    id: 'healing-armor-chain', pairId: 'root-and-heal-chains', name: 'Heal → Armor → Retaliate',
    description: 'Healing conversion grants Armor; Shield of Retribution responds with one root-bounded damage reaction.', seed: 0x523248,
    theseus: { combatantId: 'theseus', baseStats: { startingHpMilli: 60_000 }, items: [
      { definitionId: 'apollos_vessel', instanceId: 'fixture-chain-vessel', tier: 3, anchor: { x: 0, y: 0 }, rotation: 0 },
      { definitionId: 'shield_of_retribution', instanceId: 'fixture-chain-shield', tier: 2, anchor: { x: 3, y: 0 }, rotation: 0 },
    ] }, gateward: kopisEnemy(),
  },
]);
