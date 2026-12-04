import type {
  BattleCondition, BattleEffect, BattleItemTier, BattleStatusDefinition, BattleStatusId, BattleSynergyBonusTotals, BattleSynergyContribution,
  InventoryItemDefinition, ResolvedBattleItem, Rotation,
} from '../../autobattler/content';
import { formatMilli } from './fixtureReplay';
import { makeFootprintPreview } from './inventoryPresentation';
import type { SynergyRuleResolution } from '../../autobattler/synergy';

export interface ItemTooltipData {
  readonly name: string;
  readonly rarity: string;
  readonly tier: number;
  readonly affinities: readonly string[];
  readonly shape: string;
  readonly rotation: Rotation;
  readonly damage?: string;
  readonly damageType?: string;
  readonly cooldown?: string;
  readonly initialDelay?: string;
  readonly staminaCost?: string;
  readonly manaCost?: string;
  readonly armor?: string;
  readonly healing?: string;
  readonly effects: readonly string[];
  readonly triggerConditions: readonly string[];
  readonly markerCount: number;
  readonly synergyRules: readonly string[];
  readonly synergyContributions: readonly string[];
  readonly actionValues: readonly string[];
  readonly activationRate?: string;
  readonly effectiveCooldown?: string;
}

export interface ItemTooltipResolution {
  readonly rules?: readonly SynergyRuleResolution[];
  readonly contributions?: readonly BattleSynergyContribution[];
  readonly bonuses?: BattleSynergyBonusTotals;
  readonly resolvedItem?: ResolvedBattleItem;
  readonly globalActivationRateBps?: number;
  readonly effectiveCooldownMs?: number;
  /** Applied once to explicitly typed direct hits when this item is used by a hero snapshot. */
  readonly effectiveAttackDamageBonusMilli?: number;
  readonly staged?: boolean;
  readonly statusDefinitions?: readonly BattleStatusDefinition[];
}

const seconds = (milliseconds: number): string => `${(milliseconds / 1_000).toFixed(milliseconds % 1_000 === 0 ? 0 : 1)}s`;
const percent = (basisPoints: number): string => `${basisPoints >= 0 ? '+' : ''}${Number((basisPoints / 100).toFixed(2))}%`;

function statusDefinition(status: BattleStatusId, definitions?: readonly BattleStatusDefinition[]): BattleStatusDefinition | undefined {
  return definitions?.find(definition => definition.status === status);
}

function describeStatus(status: BattleStatusId, stacks: number, target: string, definitions?: readonly BattleStatusDefinition[]): string {
  const definition = statusDefinition(status, definitions);
  if (!definition) return `Apply ${stacks} ${status} stack${stacks === 1 ? '' : 's'} to the ${target}.`;
  if (definition.behavior === 'periodicDamage') {
    return `Apply ${stacks} ${status} stack${stacks === 1 ? '' : 's'} to the ${target}; ${formatMilli(definition.amountPerStackMilli)} ${definition.damageType} damage per stack every ${seconds(definition.tickIntervalMs)} for ${seconds(definition.durationMs)}.`;
  }
  if (definition.behavior === 'periodicHeal') {
    return `Apply ${stacks} regeneration stack${stacks === 1 ? '' : 's'} to the ${target}; ${formatMilli(definition.amountPerStackMilli)} healing per stack every ${seconds(definition.tickIntervalMs)} for ${seconds(definition.durationMs)}.`;
  }
  if (definition.behavior === 'slow') {
    return `Apply ${stacks} chill stack${stacks === 1 ? '' : 's'} to the ${target}; each stack slows future timers by ${percent(definition.slowBpsPerStack)} for ${seconds(definition.durationMs)}.`;
  }
  return `Apply ${stacks} shock stack${stacks === 1 ? '' : 's'} to the ${target} for ${seconds(definition.durationMs)}. Shock has no automatic damage.`;
}

function describeAction(effect: BattleEffect, definitions?: readonly BattleStatusDefinition[]): string {
  const action = effect.action;
  switch (action.type) {
    case 'damage': {
      const amount = 'amountMilli' in action
        ? formatMilli(action.amountMilli)
        : `${formatMilli(action.minAmountMilli)}–${formatMilli(action.maxAmountMilli)}`;
      return `Deal ${amount} ${action.damageType} damage to the ${action.target}.`;
    }
    case 'heal': return `Restore ${formatMilli(action.amountMilli)} health to the ${action.target}.`;
    case 'grantArmor': return `Grant ${formatMilli(action.amountMilli)} armor to the ${action.target}.`;
    case 'applyStatus': return 'damagePerStackMilli' in action
      ? `Apply ${action.stacks} burn stack${action.stacks === 1 ? '' : 's'} to the ${action.target}; ${formatMilli(action.damagePerStackMilli)} magic damage per stack every ${seconds(action.tickIntervalMs)} for ${seconds(action.durationMs)}.`
      : describeStatus(action.status, action.stacks, action.target, definitions);
    case 'modifyStat': return `Change activation rate by ${percent(action.amountBps)} for ${seconds(action.durationMs)}.`;
    case 'gainResource': return `Restore ${formatMilli(action.amountMilli)} ${action.resource} to the ${action.target}.`;
    case 'removeStatus': return `Remove ${action.stacks === 'all' ? 'all' : action.stacks} ${action.status} stack${action.stacks === 1 ? '' : 's'} from the ${action.target}.`;
    case 'convertStat': {
      const source = action.source.type === 'ownerArmor' ? 'the owner’s current armor'
        : action.source.type === 'eventEffectiveHealing' ? 'this event’s effective healing'
          : `the opponent’s ${action.source.status} stacks`;
      const output = action.output.type === 'damage'
        ? `${action.output.damageType} damage to the ${action.output.target}`
        : `${action.output.type === 'heal' ? 'healing' : 'armor'} to the ${action.output.target}`;
      return `Convert ${source} to ${output} at ${action.numerator}:${action.denominator} (non-consuming, rounded down).`;
    }
    case 'triggerItem': {
      const filters = [action.selector.affinity, action.selector.kind, action.selector.definitionId].filter(Boolean).join(' · ');
      return `Extra-activate ${action.select === 'eachMatch' ? 'each matching' : 'the first matching'} ${action.selector.geometry} item${filters ? ` (${filters})` : ''}.`;
    }
  }
}

function triggerLabel(effect: BattleEffect): string {
  switch (effect.trigger) {
    case 'onActivate': return 'When this item activates';
    case 'onOwnHit': return 'When this item hits';
    case 'onDamageTaken': return 'When its bearer takes damage';
    case 'battleStart': return 'At battle start';
    case 'onDamageDealt': return 'When its bearer deals damage';
    case 'onArmorGained': return 'When its bearer gains armor';
    case 'onHeal': return 'When its bearer is effectively healed';
    case 'onStatusApplied': return 'When a positive status is applied';
    case 'onStatusTick': return 'When a status ticks';
  }
}

function describeCondition(condition: BattleCondition): string {
  switch (condition.type) {
    case 'hpThreshold': return `${condition.subject} HP ${condition.comparison === 'below' ? 'below' : 'at or above'} ${percent(condition.thresholdBps)} of maximum`;
    case 'resourceAtLeast': return `${condition.subject} ${condition.resource} at least ${formatMilli(condition.amountMilli)}`;
    case 'statusStacksAtLeast': return `${condition.subject} has at least ${condition.stacks} ${condition.status} stack${condition.stacks === 1 ? '' : 's'}`;
    case 'eventDamageType': return `event damage is ${condition.damageType}`;
    case 'eventStatus': return `event status is ${condition.status}`;
    case 'eventAmountAtLeast': return `event ${condition.measure} at least ${condition.measure.endsWith('Milli') ? formatMilli(condition.threshold) : condition.threshold}`;
    case 'activationKind': return `activation is ${condition.kind}`;
    case 'sourceItem': {
      const relation = condition.relation === 'self' ? 'this item' : `${condition.relation} to this item`;
      const filters = [condition.affinity, condition.kind, condition.definitionId].filter(Boolean);
      return `source item is ${relation}${filters.length ? ` and matches ${filters.join(' · ')}` : ''}`;
    }
  }
}

function unambiguousArmor(tier: BattleItemTier): number | undefined {
  const armorGrants = tier.effects.flatMap(effect => effect.action.type === 'grantArmor' ? [effect.action.amountMilli] : []);
  const startingArmor = tier.passiveBonuses?.startingArmorMilli;

  if (armorGrants.length === 1 && startingArmor === undefined) return armorGrants[0];
  if (armorGrants.length === 0) return startingArmor;
  return undefined;
}

function totalHealing(tier: BattleItemTier): number | undefined {
  const values = tier.effects.flatMap(effect => effect.action.type === 'heal' ? [effect.action.amountMilli] : []);
  if (!values.length) return undefined;
  return values.reduce((total, value) => total + value, 0);
}

export function makeItemTooltipData(
  definition: InventoryItemDefinition,
  tier: BattleItemTier,
  rotation: Rotation,
  resolution?: ItemTooltipResolution,
): ItemTooltipData {
  const footprint = makeFootprintPreview(definition, rotation);
  const width = Math.max(...footprint.cells.map(cell => cell.x)) + 1;
  const height = Math.max(...footprint.cells.map(cell => cell.y)) + 1;
  const damage = tier.effects.flatMap(effect => {
    if (effect.action.type !== 'damage') return [];
    const directTypedHit = tier.attackStyle !== undefined && effect.trigger === 'onActivate' && effect.action.target === 'opponent';
    const amount = (value: number) => formatMilli(value + (directTypedHit ? resolution?.effectiveAttackDamageBonusMilli ?? 0 : 0));
    return ['amountMilli' in effect.action
      ? amount(effect.action.amountMilli)
      : `${amount(effect.action.minAmountMilli)}–${amount(effect.action.maxAmountMilli)}`];
  });
  const damageTypes = [...new Set(tier.effects.flatMap(effect => effect.action.type === 'damage' ? [effect.action.damageType] : []))];
  const armor = unambiguousArmor(tier);
  const healing = totalHealing(tier);
  const resolvedEffects = new Map((resolution?.resolvedItem?.effects ?? []).map(effect => [effect.id, effect]));
  const actionValues = tier.effects.flatMap(effect => {
    const base = actionMagnitude(effect);
    if (!base) return [];
    const effectiveEffect = resolvedEffects.get(effect.id);
    const effective = effectiveEffect ? actionMagnitude(effectiveEffect) : undefined;
    return effective && effective.amount !== base.amount
      ? [`${effect.id}: ${base.amount} → ${effective.amount} (${base.label})`]
      : [];
  });
  const synergyRules = (resolution?.rules ?? []).map(rule => {
    const matches = rule.matches.length;
    const contributions = (resolution?.contributions ?? []).filter(entry =>
      entry.sourceInstanceId === rule.sourceInstanceId && entry.ruleId === rule.ruleId);
    const bonus = contributions.reduce((sum, entry) => sum + BigInt(entry.amountBps), 0n);
    const stat = contributions[0]?.stat;
    const bonusLabel = bonus > 0n && bonus <= BigInt(Number.MAX_SAFE_INTEGER)
      ? ` · +${(Number(bonus) / 100).toFixed(Number(bonus) % 100 ? 2 : 0)}% ${stat ?? 'modifier'} contribution`
      : '';
    return rule.status === 'active'
      ? `${rule.ruleId} · ${rule.geometry} · ${matches} match${matches === 1 ? '' : 'es'}${bonusLabel}`
      : `${rule.ruleId} · inactive · ${rule.reason ?? 'No matching placed item.'}`;
  });
  const synergyContributions = (resolution?.contributions ?? []).map(entry =>
    `${entry.sourceInstanceId} · ${entry.ruleId} · ${entry.matchedInstanceId} → ${entry.recipientInstanceId} · +${(entry.amountBps / 100).toFixed(entry.amountBps % 100 ? 2 : 0)}% ${entry.stat}`);
  const bonuses = resolution?.bonuses;
  const localRate = bonuses?.activationRateBps ?? 0;
  const globalRate = resolution?.globalActivationRateBps ?? 0;
  const activationRate = bonuses
    ? `Global ${percent(globalRate)} · item-local ${percent(0)} → ${percent(localRate)}`
    : undefined;
  return {
    name: definition.name,
    rarity: definition.rarity,
    tier: tier.tier,
    affinities: definition.affinities,
    shape: `${definition.footprint.length} cells · ${width}×${height}`,
    rotation,
    ...(damage.length && { damage: [...new Set(damage)].join(' / ') }),
    ...(damageTypes.length && { damageType: damageTypes.join(' · ') }),
    ...(tier.cooldownMs !== undefined && { cooldown: seconds(tier.cooldownMs) }),
    ...(tier.initialDelayMs !== undefined && { initialDelay: seconds(tier.initialDelayMs) }),
    ...(tier.staminaCostMilli !== undefined && { staminaCost: formatMilli(tier.staminaCostMilli) }),
    ...(tier.manaCostMilli !== undefined && { manaCost: formatMilli(tier.manaCostMilli) }),
    ...(armor !== undefined && { armor: formatMilli(armor) }),
    ...(healing !== undefined && { healing: formatMilli(healing) }),
    effects: tier.effects.map(effect => describeAction(effect, resolution?.statusDefinitions)),
    triggerConditions: [...new Set(tier.effects.map(effect => {
      const conditions = effect.conditions?.map(describeCondition) ?? [];
      if (effect.chanceBps !== undefined && effect.chanceBps < 10_000) conditions.push(`${percent(effect.chanceBps)} proc chance`);
      if (effect.internalCooldownMs !== undefined) conditions.push(`${seconds(effect.internalCooldownMs)} internal cooldown`);
      return `${triggerLabel(effect)}${conditions.length ? ` if ${conditions.join(' and ')}` : ''}.`;
    }))],
    markerCount: footprint.markers.length,
    synergyRules: resolution?.staged ? ['Synergies inactive while this item is staged.'] : synergyRules,
    synergyContributions,
    actionValues,
    ...(activationRate && { activationRate }),
    ...(tier.cooldownMs !== undefined && resolution?.effectiveCooldownMs !== undefined && {
      effectiveCooldown: `${seconds(tier.cooldownMs)} → ${seconds(resolution.effectiveCooldownMs)}`,
    }),
  };
}

function actionMagnitude(effect: BattleEffect): { label: string; amount: string } | undefined {
  const action = effect.action;
  if (action.type === 'damage') return {
    label: `${action.damageType} damage`,
    amount: 'amountMilli' in action ? formatMilli(action.amountMilli) : `${formatMilli(action.minAmountMilli)}–${formatMilli(action.maxAmountMilli)}`,
  };
  if (action.type === 'grantArmor') return { label: 'armor action', amount: formatMilli(action.amountMilli) };
  if (action.type === 'heal') return { label: 'healing action', amount: formatMilli(action.amountMilli) };
  return undefined;
}
