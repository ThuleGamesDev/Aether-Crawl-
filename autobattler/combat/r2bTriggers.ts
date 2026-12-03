import {
  BASIS_POINT_SCALE,
  isNonnegativeInteger,
  type BattleCondition,
  type BattleStatusId,
  type ContentRegistry,
  type DamageType,
  type EffectTrigger,
  type InventoryState,
  type ResolvedBattleItem,
} from '../content';
import type { R2BCombatAction } from '../content/model';
import { resolveExtraActivationTargets, resolveSynergyTargets, type SelectorWorkConsumer } from '../synergy/selector';
import type { EventSource } from './model';

export interface TriggerFactBase {
  readonly eventId: string;
  readonly timeMs: number;
  readonly rootEventId: string;
  readonly parentEventId?: string;
  readonly tags: readonly string[];
}

/** A normalized, immutable simulator fact from which R2B effects may trigger. */
export type TriggerFact =
  | (TriggerFactBase & Readonly<{ kind: 'battleStart' }>)
  | (TriggerFactBase & Readonly<{
      kind: 'activation'; source?: EventSource; targetCombatantId: string; activationKind: 'regular' | 'extra';
    }>)
  | (TriggerFactBase & Readonly<{
      kind: 'damage'; source?: EventSource; targetCombatantId: string; damageType: DamageType;
      rawDamageMilli: number; effectiveHpDamageMilli: number; armorAbsorbedMilli: number; overkillMilli: number;
      allowReactions: boolean;
    }>)
  | (TriggerFactBase & Readonly<{
      kind: 'armor'; source?: EventSource; targetCombatantId: string; armorGainedMilli: number;
    }>)
  | (TriggerFactBase & Readonly<{
      kind: 'heal'; source?: EventSource; targetCombatantId: string; effectiveHealingMilli: number; overhealMilli: number;
    }>)
  | (TriggerFactBase & Readonly<{
      kind: 'statusApply'; source?: EventSource; targetCombatantId: string; status: BattleStatusId;
      statusStacksAdded: number; statusStacksTotal: number;
    }>)
  | (TriggerFactBase & Readonly<{
      kind: 'statusTick'; source?: EventSource; targetCombatantId: string; status: BattleStatusId;
      statusStacksAtTick: number; tickAmountMilli: number; damageType?: DamageType; healing: boolean;
    }>);

export interface TriggerListenerIdentity {
  readonly combatantId: string;
  readonly itemInstanceId: string;
  readonly effectId: string;
}

export interface TriggerStatusView {
  readonly status: BattleStatusId;
  readonly stacks: number;
}

export interface TriggerCombatantView {
  readonly combatantId: string;
  readonly hpMilli: number;
  readonly maxHpMilli: number;
  readonly staminaMilli: number;
  readonly armorMilli: number;
  readonly statuses: readonly TriggerStatusView[];
  readonly inventory: InventoryState;
}

export interface TriggerContext {
  readonly listener: TriggerListenerIdentity;
  readonly fact: TriggerFact;
  readonly owner: TriggerCombatantView;
  readonly opponent: TriggerCombatantView;
  readonly content: ContentRegistry;
  readonly consumeWork?: SelectorWorkConsumer;
}

export type ConditionFailureReason =
  | 'invalidContext'
  | 'eventTypeMismatch'
  | 'sourceUnavailable'
  | 'sourceNotMatched'
  | 'thresholdNotMet'
  | 'selectorInvalid'
  | 'workBudgetExceeded';

export interface ConditionEvaluation {
  readonly condition: BattleCondition;
  readonly passed: boolean;
  readonly reason?: ConditionFailureReason;
}

export interface ConditionReport {
  readonly passed: boolean;
  readonly evaluations: readonly ConditionEvaluation[];
}

type ItemEventSource = Extract<EventSource, { combatantId: string }> & { itemInstanceId: string };

function itemSource(source: EventSource | undefined): source is ItemEventSource {
  return source !== undefined && 'combatantId' in source && typeof source.combatantId === 'string' &&
    typeof source.itemInstanceId === 'string' && source.itemInstanceId.length > 0;
}

function eventSource(fact: TriggerFact): EventSource | undefined {
  return fact.kind === 'battleStart' ? undefined : fact.source;
}

function sameItem(source: EventSource | undefined, listener: TriggerListenerIdentity): boolean {
  return itemSource(source) && source.combatantId === listener.combatantId &&
    source.itemInstanceId === listener.itemInstanceId;
}

function positiveItemDamage(fact: TriggerFact): fact is Extract<TriggerFact, { kind: 'damage' }> & { source: ItemEventSource } {
  return fact.kind === 'damage' && fact.allowReactions && fact.rawDamageMilli > 0 && itemSource(fact.source);
}

/** Matches an event to one effect listener, including its combatant/item scope. */
export function matchesTrigger(
  trigger: EffectTrigger,
  fact: TriggerFact,
  listener: TriggerListenerIdentity,
): boolean {
  switch (trigger) {
    case 'battleStart':
      return fact.kind === 'battleStart';
    case 'onActivate':
      return fact.kind === 'activation' && sameItem(fact.source, listener);
    case 'onOwnHit':
      return positiveItemDamage(fact) && sameItem(fact.source, listener);
    case 'onDamageDealt':
      return positiveItemDamage(fact) && fact.source.combatantId === listener.combatantId;
    case 'onDamageTaken':
      return positiveItemDamage(fact) && fact.targetCombatantId === listener.combatantId;
    case 'onArmorGained':
      return fact.kind === 'armor' && itemSource(fact.source) && fact.armorGainedMilli > 0 &&
        fact.targetCombatantId === listener.combatantId;
    case 'onHeal':
      return fact.kind === 'heal' && itemSource(fact.source) && fact.effectiveHealingMilli > 0 &&
        fact.source.combatantId === listener.combatantId;
    case 'onStatusApplied':
      return fact.kind === 'statusApply' && itemSource(fact.source) && fact.statusStacksAdded > 0 &&
        fact.source.combatantId === listener.combatantId;
    case 'onStatusTick':
      return fact.kind === 'statusTick' && itemSource(fact.source) && fact.statusStacksAtTick > 0 &&
        fact.source.combatantId === listener.combatantId;
  }
}

function isValidState(view: TriggerCombatantView): boolean {
  return isNonnegativeInteger(view.hpMilli) && isNonnegativeInteger(view.maxHpMilli) && view.maxHpMilli > 0 &&
    view.hpMilli <= view.maxHpMilli && isNonnegativeInteger(view.staminaMilli) &&
    isNonnegativeInteger(view.armorMilli) && Array.isArray(view.statuses) &&
    view.statuses.every(status => isNonnegativeInteger(status.stacks));
}

function failed(condition: BattleCondition, reason: ConditionFailureReason): ConditionEvaluation {
  return { condition, passed: false, reason };
}

function passed(condition: BattleCondition): ConditionEvaluation {
  return { condition, passed: true };
}

function sourceMatchesSelf(context: TriggerContext, condition: Extract<BattleCondition, { type: 'sourceItem' }>): boolean {
  const source = eventSource(context.fact);
  if (!itemSource(source) || source.combatantId !== context.owner.combatantId ||
      source.itemInstanceId !== context.listener.itemInstanceId) return false;
  const instance = context.owner.inventory.instances.find(item => item.instanceId === source.itemInstanceId);
  const definition = instance && context.content.getInventoryDefinition(instance.definitionId);
  return context.owner.inventory.placements.some(placement => placement.instanceId === source.itemInstanceId) &&
    definition !== undefined &&
    (condition.affinity === undefined || definition.affinities.includes(condition.affinity)) &&
    (condition.kind === undefined || definition.kind === condition.kind) &&
    (condition.definitionId === undefined || definition.id === condition.definitionId);
}

function evaluateOne(condition: BattleCondition, context: TriggerContext): ConditionEvaluation {
  if (!isValidState(context.owner) || !isValidState(context.opponent) ||
      context.owner.combatantId !== context.listener.combatantId ||
      context.opponent.combatantId === context.owner.combatantId) {
    return failed(condition, 'invalidContext');
  }

  switch (condition.type) {
    case 'hpThreshold': {
      const subject = condition.subject === 'owner' ? context.owner : context.opponent;
      if (!Number.isSafeInteger(condition.thresholdBps) || condition.thresholdBps < 0 || condition.thresholdBps > BASIS_POINT_SCALE) {
        return failed(condition, 'invalidContext');
      }
      const current = BigInt(subject.hpMilli) * BigInt(BASIS_POINT_SCALE);
      const threshold = BigInt(subject.maxHpMilli) * BigInt(condition.thresholdBps);
      const matched = condition.comparison === 'below' ? current < threshold : current >= threshold;
      return matched ? passed(condition) : failed(condition, 'thresholdNotMet');
    }
    case 'resourceAtLeast': {
      const subject = condition.subject === 'owner' ? context.owner : context.opponent;
      if (!isNonnegativeInteger(condition.amountMilli)) return failed(condition, 'invalidContext');
      const current = condition.resource === 'armor' ? subject.armorMilli : subject.staminaMilli;
      return BigInt(current) >= BigInt(condition.amountMilli)
        ? passed(condition)
        : failed(condition, 'thresholdNotMet');
    }
    case 'statusStacksAtLeast': {
      const subject = condition.subject === 'owner' ? context.owner : context.opponent;
      if (!isNonnegativeInteger(condition.stacks)) return failed(condition, 'invalidContext');
      const total = subject.statuses.reduce((sum, entry) => entry.status === condition.status
        ? sum + BigInt(entry.stacks)
        : sum, 0n);
      return total >= BigInt(condition.stacks) ? passed(condition) : failed(condition, 'thresholdNotMet');
    }
    case 'eventDamageType':
      return context.fact.kind === 'damage'
        ? (context.fact.damageType === condition.damageType ? passed(condition) : failed(condition, 'thresholdNotMet'))
        : failed(condition, 'eventTypeMismatch');
    case 'eventStatus':
      return context.fact.kind === 'statusApply' || context.fact.kind === 'statusTick'
        ? (context.fact.status === condition.status ? passed(condition) : failed(condition, 'thresholdNotMet'))
        : failed(condition, 'eventTypeMismatch');
    case 'eventAmountAtLeast': {
      let actual: number | undefined;
      if (context.fact.kind === 'damage') {
        if (condition.measure === 'rawDamageMilli') actual = context.fact.rawDamageMilli;
        else if (condition.measure === 'effectiveHpDamageMilli') actual = context.fact.effectiveHpDamageMilli;
        else if (condition.measure === 'armorAbsorbedMilli') actual = context.fact.armorAbsorbedMilli;
      } else if (context.fact.kind === 'heal' && condition.measure === 'effectiveHealingMilli') {
        actual = context.fact.effectiveHealingMilli;
      } else if (context.fact.kind === 'armor' && condition.measure === 'armorGainedMilli') {
        actual = context.fact.armorGainedMilli;
      } else if (context.fact.kind === 'statusApply' && condition.measure === 'statusStacksAdded') {
        actual = context.fact.statusStacksAdded;
      } else if (context.fact.kind === 'statusTick' && condition.measure === 'statusStacksAtTick') {
        actual = context.fact.statusStacksAtTick;
      }
      if (actual === undefined) return failed(condition, 'eventTypeMismatch');
      if (!isNonnegativeInteger(actual) || !isNonnegativeInteger(condition.threshold)) return failed(condition, 'invalidContext');
      return BigInt(actual) >= BigInt(condition.threshold) ? passed(condition) : failed(condition, 'thresholdNotMet');
    }
    case 'activationKind':
      return context.fact.kind === 'activation'
        ? (context.fact.activationKind === condition.kind ? passed(condition) : failed(condition, 'thresholdNotMet'))
        : failed(condition, 'eventTypeMismatch');
    case 'sourceItem': {
      const source = eventSource(context.fact);
      if (!itemSource(source)) return failed(condition, 'sourceUnavailable');
      if (context.consumeWork && !context.consumeWork(
        source.combatantId.length + source.itemInstanceId.length +
        context.owner.combatantId.length + context.listener.itemInstanceId.length,
      )) return failed(condition, 'selectorInvalid');
      if (condition.relation === 'self') {
        const instances = context.owner.inventory.instances;
        const placements = context.owner.inventory.placements;
        if (context.consumeWork && !context.consumeWork(instances.length + placements.length)) {
          return failed(condition, 'selectorInvalid');
        }
        const storedIdsLength = instances.reduce((sum, item) => sum + item.instanceId.length + item.definitionId.length, 0) +
          placements.reduce((sum, placement) => sum + placement.instanceId.length, 0);
        const lookupWork = storedIdsLength + (condition.definitionId?.length ?? 0) +
          source.itemInstanceId.length * (instances.length + placements.length);
        if (context.consumeWork && !context.consumeWork(lookupWork)) return failed(condition, 'selectorInvalid');
        return sourceMatchesSelf(context, condition) ? passed(condition) : failed(condition, 'sourceNotMatched');
      }
      if (source.combatantId !== context.owner.combatantId) {
        return failed(condition, 'sourceNotMatched');
      }
      const selector = {
        geometry: condition.relation,
        ...(condition.affinity !== undefined && { affinity: condition.affinity }),
        ...(condition.kind !== undefined && { kind: condition.kind }),
        ...(condition.definitionId !== undefined && { definitionId: condition.definitionId }),
      } as const;
      const resolved = resolveSynergyTargets(
        context.owner.inventory,
        context.content,
        context.listener.itemInstanceId,
        selector,
        context.consumeWork,
      );
      if (!resolved.ok) return failed(condition, 'selectorInvalid');
      const sourceIdLength = source.itemInstanceId.length + source.combatantId.length;
      const matchedIdLength = resolved.value.reduce((sum, id) => sum + id.length, 0);
      const comparisonWork = resolved.value.length * sourceIdLength + matchedIdLength;
      if (context.consumeWork && !context.consumeWork(resolved.value.length + comparisonWork)) {
        return failed(condition, 'selectorInvalid');
      }
      return resolved.value.includes(source.itemInstanceId)
        ? passed(condition)
        : failed(condition, 'sourceNotMatched');
    }
  }
}

/** Shared runtime and Studio resolver for eligible, activatable same-board targets. */
export function resolveTriggerItemTargets(
  inventory: InventoryState,
  content: ContentRegistry,
  listenerInstanceId: string,
  action: Extract<R2BCombatAction, { type: 'triggerItem' }>,
  activeItems: readonly ResolvedBattleItem[],
  consumeWork?: SelectorWorkConsumer,
) {
  return resolveExtraActivationTargets(
    inventory, content, listenerInstanceId, action.selector, action.select, activeItems, consumeWork,
  );
}

/** Evaluates every condition in the declared AND-list against one immutable wave view. */
export function evaluateConditions(
  conditions: readonly BattleCondition[] | undefined,
  context: TriggerContext,
): ConditionReport {
  const declared = conditions ?? [];
  if (context.consumeWork && declared.length > 0) {
    const statusScanCount = context.owner.statuses.length + context.opponent.statuses.length;
    let statusWork = declared.length * statusScanCount;
    for (const condition of declared) {
      if (condition.type !== 'statusStacksAtLeast') continue;
      statusWork += condition.subject === 'owner' ? context.owner.statuses.length : context.opponent.statuses.length;
    }
    if (!context.consumeWork(statusWork)) {
      return Object.freeze({
        passed: false,
        evaluations: Object.freeze(declared.map(condition => failed(condition, 'workBudgetExceeded'))),
      });
    }
  }
  const evaluations = declared.map(condition => evaluateOne(condition, context));
  return Object.freeze({ passed: evaluations.every(evaluation => evaluation.passed), evaluations: Object.freeze(evaluations) });
}

/** Uses JSON tuple encoding so arbitrary identifier contents cannot collide. */
export function effectIdentity(combatantId: string, itemInstanceId: string, effectId: string): string {
  return JSON.stringify([combatantId, itemInstanceId, effectId]);
}
