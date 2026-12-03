import {
  ContentRegistry,
  type BattleCondition,
  type BattleEffect,
  type BattleItemDefinition,
  type BattleItemTier,
  type BattleStatusDefinition,
  type BattleStatusId,
  type CombatAction,
  type ContentPackageInput,
  type InventoryItemDefinition,
} from '../../../../autobattler/content';
import { transformMarkers, validateFootprint } from '../../../../autobattler/inventory';

export const MAX_CONTENT_IMPORT_BYTES = 1_048_576;

export function parseHumanMilli(value: string): number | undefined {
  const match = /^(\d+)(?:\.(\d{0,3}))?$/.exec(value.trim());
  if (!match) return undefined;
  const whole = Number(match[1]);
  if (!Number.isSafeInteger(whole)) return undefined;
  const fraction = (match[2] ?? '').padEnd(3, '0');
  const amount = whole * 1_000 + Number(fraction || '0');
  return Number.isSafeInteger(amount) && amount >= 0 ? amount : undefined;
}

export function parsePercentBps(value: string, allowNegative = false): number | undefined {
  const match = /^(-?)(\d+)(?:\.(\d{0,2}))?$/.exec(value.trim());
  if (!match || (!allowNegative && match[1])) return undefined;
  const whole = Number(match[2]);
  if (!Number.isSafeInteger(whole)) return undefined;
  const fractional = Number((match[3] ?? '').padEnd(2, '0') || '0');
  const result = whole * 100 + fractional;
  const signed = match[1] ? -result : result;
  return Number.isSafeInteger(signed) ? signed : undefined;
}

export function milliText(value: number | undefined): string {
  if (value === undefined) return '0';
  const whole = Math.floor(value / 1_000);
  const fraction = String(value % 1_000).padStart(3, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}

export function bpsPercentText(value: number | undefined): string {
  if (value === undefined) return '0';
  const sign = value < 0 ? '-' : '';
  const absolute = Math.abs(value);
  const whole = Math.floor(absolute / 100);
  const fraction = String(absolute % 100).padStart(2, '0').replace(/0+$/, '');
  return `${sign}${whole}${fraction ? `.${fraction}` : ''}`;
}

export function validateEditableGeometry(
  footprint: InventoryItemDefinition['footprint'],
  markers: InventoryItemDefinition['synergyMarkers'],
) {
  const shape = validateFootprint(footprint);
  if (!shape.ok) return shape;
  const transformed = transformMarkers(shape.value, markers ?? [], 0);
  if (!transformed.ok) return transformed;
  return { ok: true as const, value: { footprint: shape.value, markers: transformed.value } };
}

export function copyPackage(input: ContentPackageInput): ContentPackageInput {
  return {
    contentVersion: input.contentVersion,
    ...(input.inventoryRules && { inventoryRules: { ...input.inventoryRules } }),
    inventoryDefinitions: input.inventoryDefinitions.map(definition => ({
      ...definition,
      affinities: [...definition.affinities],
      footprint: definition.footprint.map(cell => ({ ...cell })),
      ...(definition.synergyMarkers && { synergyMarkers: definition.synergyMarkers.map(cell => ({ ...cell })) }),
    })),
    battleItems: input.battleItems.map(item => ({
      definitionId: item.definitionId,
      tiers: item.tiers.map(tier => ({
        ...tier,
        ...(tier.passiveBonuses && { passiveBonuses: { ...tier.passiveBonuses } }),
        ...(tier.synergies && { synergies: tier.synergies.map(rule => ({
          ...rule,
          selector: { ...rule.selector },
          modifier: { ...rule.modifier },
        })) }),
        effects: tier.effects.map(copyEffect),
      })),
    })),
    ruleset: {
      ...input.ruleset,
      ...(input.ruleset.statusDefinitions && {
        statusDefinitions: input.ruleset.statusDefinitions.map(definition => ({ ...definition })),
      }),
    },
  };
}

export function copyCombatAction(action: CombatAction): CombatAction {
  if (action.type === 'triggerItem') return { ...action, selector: { ...action.selector } };
  if (action.type === 'convertStat') return { ...action, source: { ...action.source }, output: { ...action.output } };
  return { ...action };
}

export function copyCondition(condition: BattleCondition): BattleCondition {
  return { ...condition };
}

export function copyEffect(effect: BattleEffect): BattleEffect {
  return {
    ...effect,
    action: copyCombatAction(effect.action),
    ...(effect.conditions && { conditions: effect.conditions.map(copyCondition) }),
  };
}

export function findBattleItem(input: ContentPackageInput, definitionId: string): BattleItemDefinition | undefined {
  return input.battleItems.find(item => item.definitionId === definitionId);
}

export function findTier(input: ContentPackageInput, definitionId: string, tierNumber: number): BattleItemTier | undefined {
  return findBattleItem(input, definitionId)?.tiers.find(tier => tier.tier === tierNumber);
}

export function replaceDefinition(
  input: ContentPackageInput,
  definitionId: string,
  update: (definition: InventoryItemDefinition) => InventoryItemDefinition,
): ContentPackageInput {
  return {
    ...input,
    inventoryDefinitions: input.inventoryDefinitions.map(definition =>
      definition.id === definitionId ? update(definition) : definition),
  };
}

export function replaceTier(
  input: ContentPackageInput,
  definitionId: string,
  tierNumber: number,
  update: (tier: BattleItemTier) => BattleItemTier,
): ContentPackageInput {
  return {
    ...input,
    battleItems: input.battleItems.map(item => item.definitionId !== definitionId ? item : {
      ...item,
      tiers: item.tiers.map(tier => tier.tier === tierNumber ? update(tier) : tier),
    }),
  };
}

export function replaceStatusDefinition(
  input: ContentPackageInput,
  status: BattleStatusId,
  update: (definition: BattleStatusDefinition) => BattleStatusDefinition,
): ContentPackageInput {
  const definitions = input.ruleset.statusDefinitions;
  if (!definitions) return input;
  return {
    ...input,
    ruleset: {
      ...input.ruleset,
      statusDefinitions: definitions.map(definition => definition.status === status ? update(definition) : definition),
    },
  };
}

export function validateContentPackage(input: unknown): input is ContentPackageInput {
  return ContentRegistry.create(input).ok;
}

export function defaultEffect(id = 'new_effect'): BattleEffect {
  return {
    id,
    trigger: 'onActivate',
    action: { type: 'damage', target: 'opponent', damageType: 'physical', amountMilli: 1_000 },
  };
}
