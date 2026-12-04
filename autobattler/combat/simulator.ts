import {
  BASIS_POINT_SCALE, R2A_RULESET_VERSION, R2B_RULESET_VERSION, canonicalJson, compareStableIds, deepFreeze,
  type ActionTarget, type AttackStyle, type BattleCondition, type BattleEffect, type BattleSpec, type BattleStatusDefinition, type BattleStatusId,
  type CombatAction, type CombatantSnapshot, type LegacyCombatAction, type R2BCombatAction, type ResolvedBattleItem,
  type ValidationResult,
} from '../content/model';
import type { ContentRegistry } from '../content/registry';
import { validateBattleSpec } from '../build/resolver';
import { keyedRandomInclusive } from './rng';
import { resolveEffectiveCooldownMs, resolveEffectiveCooldownWithSlowMs } from './cooldown';
import {
  effectIdentity, evaluateConditions, matchesTrigger, type ConditionReport, type TriggerCombatantView,
  resolveTriggerItemTargets, type TriggerContext, type TriggerFact, type TriggerListenerIdentity,
} from './r2bTriggers';
import type {
  ActiveStatusState, BattleEvent, BattleOutcome, BattleResult, BattleSimulationResult, CombatantEndState,
  EventPhase, EventSource, EventType, ItemBattleStats, SimulationErrorCode,
} from './model';

interface LegacyRuntimeStatus {
  readonly version: 'legacy';
  readonly status: 'burn';
  readonly key: string;
  readonly targetId: string;
  readonly source: EventSource;
  readonly stacks: number;
  readonly damagePerStackMilli: number;
  readonly tickIntervalMs: number;
  readonly nextTickMs: number;
  readonly expiresAtMs: number;
  readonly rootEventId: string;
  readonly appliedEventId: string;
}

interface R2BRuntimeStatus {
  readonly version: 'r2b';
  readonly status: BattleStatusId;
  readonly key: string;
  readonly targetId: string;
  readonly source: EventSource;
  readonly stacks: number;
  readonly expiresAtMs: number;
  readonly nextTickMs?: number;
  readonly rootEventId: string;
  readonly appliedEventId: string;
}

type RuntimeStatus = LegacyRuntimeStatus | R2BRuntimeStatus;

interface RuntimeModifier {
  readonly key: string;
  readonly source: EventSource;
  readonly amountBps: number;
  readonly expiresAtMs: number;
  readonly rootEventId: string;
  readonly appliedEventId: string;
}

interface RuntimeActor {
  readonly snapshot: CombatantSnapshot;
  readonly itemById: ReadonlyMap<string, ResolvedBattleItem>;
  hpMilli: number;
  staminaMilli: number;
  manaMilli?: number;
  armorMilli: number;
  readonly regenRemainder: { value: bigint };
  readonly manaRegenRemainder: { value: bigint };
  nextRegenerationMs: number;
  readonly statuses: Map<string, RuntimeStatus>;
  readonly modifiers: Map<string, RuntimeModifier>;
  readonly activationOrdinals: Map<string, number>;
  readonly itemStats: Map<string, MutableItemStats>;
}

interface MutableItemStats extends Omit<ItemBattleStats,
  'acceptedActivations' | 'failedActivationAttempts' | 'rawDamageMilli' | 'armorAbsorbedMilli' |
  'effectiveHpDamageMilli' | 'overkillMilli' | 'rawHealingMilli' | 'effectiveHealingMilli' |
  'overhealMilli' | 'armorGeneratedMilli' | 'statusTicks' | 'reactions'> {
  acceptedActivations: number;
  failedActivationAttempts: number;
  rawDamageMilli: number;
  armorAbsorbedMilli: number;
  effectiveHpDamageMilli: number;
  overkillMilli: number;
  rawHealingMilli: number;
  effectiveHealingMilli: number;
  overhealMilli: number;
  armorGeneratedMilli: number;
  statusTicks: number;
  reactions: number;
  regularActivations?: number;
  extraActivations?: number;
  rejectedExtraActivations?: number;
  acceptedReactions?: number;
  suppressedReactions?: number;
  statusStacksAdded?: number;
  statusStacksRemoved?: number;
  conversionCount?: number;
  conversionInputArmorMilli?: number;
  conversionInputHealingMilli?: number;
  conversionInputStatusStacks?: number;
  conversionOutputMilli?: number;
}

interface ItemTimer {
  readonly actorId: string;
  readonly item: ResolvedBattleItem;
  dueAtMs: number;
}

interface PendingAction {
  readonly actorId: string;
  readonly targetId: string;
  readonly source: EventSource;
  readonly action: CombatAction;
  readonly phase: 'primary' | 'reaction';
  readonly rootEventId: string;
  readonly parentEventId: string;
  readonly randomKey: string;
  /** Present only for direct, explicit Expedition attacks emitted by activation effects. */
  readonly attackStyle?: AttackStyle;
}

interface R2BCandidate {
  readonly fact: TriggerFact;
  readonly listener: ResolvedBattleItem;
  readonly ownerId: string;
  readonly effect: BattleEffect;
  readonly identity: string;
}

interface R2BExtraActivationRequest {
  readonly fact: TriggerFact;
  readonly ownerId: string;
  readonly sourceItem: ResolvedBattleItem;
  readonly effect: BattleEffect;
  readonly reactionEventId: string;
  readonly targetItem: ResolvedBattleItem;
}

interface DamageIntent extends PendingAction {
  readonly action: Extract<CombatAction, { type: 'damage' }>;
  readonly amountMilli: number;
  readonly criticalChanceBps?: number;
  readonly criticalHit?: boolean;
  readonly criticalMultiplierBps?: number;
  readonly criticalDamageBonusMilli?: number;
}

interface HealIntent extends PendingAction {
  readonly action: Extract<CombatAction, { type: 'heal' }>;
}

interface DamageEventRef {
  readonly event: BattleEvent;
  readonly source: EventSource;
  readonly targetId: string;
  readonly allowReactions: boolean;
}

interface ReactionCandidate {
  readonly listener: ResolvedBattleItem;
  readonly ownerId: string;
  readonly effect: BattleEffect;
  readonly damage: DamageEventRef;
  readonly listenerKey: string;
}

interface AcceptedActivation {
  readonly actorId: string;
  readonly item: ResolvedBattleItem;
  readonly activationEventId: string;
}

interface ScheduledEventLog {
  readonly actorId: string;
  readonly item: ResolvedBattleItem;
  readonly dueAtMs: number;
  readonly retry: boolean;
  readonly resource?: 'stamina' | 'mana';
  readonly parentEventId: string;
}

interface DamageResolutionEntry {
  readonly intent: DamageIntent;
  armorAbsorbedMilli: number;
  hpPressureMilli: number;
  effectiveHpDamageMilli: number;
  overkillMilli: number;
}

interface HealResolutionEntry {
  readonly intent: HealIntent;
  effectiveHealingMilli: number;
  overhealMilli: number;
}

interface InternalFailure {
  readonly code: SimulationErrorCode;
  readonly diagnostic: string;
  readonly source?: EventSource;
}

type EventInput = Readonly<{
  timeMs?: number;
  phase: EventPhase;
  type: EventType;
  source?: EventSource;
  targetCombatantId?: string;
  rootEventId?: string;
  parentEventId?: string;
  tags?: readonly string[];
  data?: Readonly<Record<string, string | number | boolean>>;
}>;

type LegacyApplyStatusAction = Extract<LegacyCombatAction, { type: 'applyStatus' }>;

type MutableItemStatKey =
  | 'acceptedActivations' | 'failedActivationAttempts' | 'rawDamageMilli' | 'armorAbsorbedMilli'
  | 'effectiveHpDamageMilli' | 'overkillMilli' | 'rawHealingMilli' | 'effectiveHealingMilli'
  | 'overhealMilli' | 'armorGeneratedMilli' | 'statusTicks' | 'reactions'
  | 'regularActivations' | 'extraActivations' | 'rejectedExtraActivations' | 'acceptedReactions'
  | 'suppressedReactions' | 'statusStacksAdded' | 'statusStacksRemoved' | 'conversionCount'
  | 'conversionInputArmorMilli' | 'conversionInputHealingMilli' | 'conversionInputStatusStacks'
  | 'conversionOutputMilli';

const SYSTEM_WRATH: EventSource = Object.freeze({ systemId: 'wrath-of-the-maze' });
const SYSTEM_MINOTAUR: EventSource = Object.freeze({ systemId: 'minotaur-intervention' });
const EVENT_WIDTH = 8;

function safeNumber(value: bigint): number | undefined {
  return value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER) ? undefined : Number(value);
}

function allocateProportionally(total: number, weights: readonly number[]): number[] {
  const weightTotal = weights.reduce((sum, weight) => sum + BigInt(weight), 0n);
  if (total <= 0 || weightTotal === 0n) return weights.map(() => 0);
  let allocated = 0n;
  const values = weights.map(weight => {
    const share = (BigInt(total) * BigInt(weight)) / weightTotal;
    allocated += share;
    return Number(share);
  });
  let remaining = BigInt(total) - allocated;
  for (let index = 0; remaining > 0n && index < values.length; index++) {
    if (weights[index] > values[index]) {
      values[index]++;
      remaining--;
    }
  }
  return values;
}

function compareSource(left: EventSource, right: EventSource): number {
  if ('systemId' in left) return 'systemId' in right ? compareStableIds(left.systemId, right.systemId) : -1;
  if ('systemId' in right) return 1;
  return compareStableIds(left.combatantId, right.combatantId) ||
    compareStableIds(left.itemInstanceId ?? '', right.itemInstanceId ?? '') ||
    compareStableIds(left.effectId ?? '', right.effectId ?? '');
}

function compareOptionalSources(left: EventSource | undefined, right: EventSource | undefined): number {
  if (!left) return right ? -1 : 0;
  if (!right) return 1;
  return compareSource(left, right);
}

function sourceKey(source: EventSource): string {
  return 'systemId' in source
    ? JSON.stringify(['system', source.systemId])
    : JSON.stringify([source.combatantId, source.itemInstanceId ?? '', source.effectId ?? '']);
}

function comparePending(left: PendingAction, right: PendingAction): number {
  return compareStableIds(left.targetId, right.targetId) || compareSource(left.source, right.source) ||
    compareStableIds(left.rootEventId, right.rootEventId) || compareStableIds(left.parentEventId, right.parentEventId);
}

class BattleEngine {
  private readonly rules;
  private readonly actors: RuntimeActor[];
  private readonly actorById = new Map<string, RuntimeActor>();
  private readonly timers = new Map<string, Map<string, ItemTimer>>();
  private readonly events: BattleEvent[] = [];
  private readonly randomRootKeys = new Map<string, string>();
  private readonly reactionListenersFired = new Map<string, Set<string>>();
  private readonly rootReactionWork = new Map<string, number>();
  private readonly r2bResolvedListeners = new Map<string, Map<string, string>>();
  private readonly r2bExtraTargets = new Map<string, Set<string>>();
  private readonly r2bInternalCooldowns = new Map<string, number>();
  private timeMs = 0;
  private nextEventSequence = 1;
  private wrathTickNumber = 0;
  private nextWrathMs: number | undefined;
  private nextMinotaurWarningMs: number | undefined;
  private nextMinotaurAppearsMs: number | undefined;
  private nextMinotaurPulseMs: number | undefined;
  private minotaurPulseNumber = 0;
  private minotaurWarningEventId: string | undefined;
  private readonly preBatchHpMilli = new Map<string, number>();
  private schedulerWork = 0;
  private failure: InternalFailure | undefined;
  private outcome: BattleOutcome | undefined;
  private readonly isR2B: boolean;
  private r2bFinalStates: [CombatantEndState, CombatantEndState] | undefined;

  constructor(private readonly spec: BattleSpec, private readonly content: ContentRegistry) {
    this.rules = content.ruleset;
    this.isR2B = spec.rulesetVersion === R2B_RULESET_VERSION;
    this.actors = spec.combatants.map(snapshot => this.createActor(snapshot)).sort((left, right) => compareStableIds(left.snapshot.combatantId, right.snapshot.combatantId));
    for (const actor of this.actors) this.actorById.set(actor.snapshot.combatantId, actor);
    const minotaur = this.rules.minotaurIntervention;
    if (minotaur) {
      this.nextMinotaurWarningMs = minotaur.interventionStartMs - minotaur.warningLeadMs;
      this.nextMinotaurAppearsMs = minotaur.interventionStartMs;
      this.nextMinotaurPulseMs = minotaur.interventionStartMs;
    } else if (this.rules.wrathStartMs <= this.rules.maxBattleDurationMs) this.nextWrathMs = this.rules.wrathStartMs;
  }

  run(): BattleResult {
    const started = this.emit({ phase: 'start', type: 'battleStart', data: {
      seed: this.spec.seed,
      rulesetVersion: this.spec.rulesetVersion,
      contentVersion: this.spec.contentVersion,
      maxBattleDurationMs: this.rules.maxBattleDurationMs,
    } });
    if (started) {
      this.randomRootKeys.set(started.eventId, JSON.stringify(['battle-start']));
      if (this.isR2B) {
        for (const actor of this.actors) {
          this.emit({
            phase: 'start', type: 'combatantStart', source: { combatantId: actor.snapshot.combatantId },
            rootEventId: started.eventId, parentEventId: started.eventId,
            data: {
              hpMilli: actor.hpMilli,
              maxHpMilli: actor.snapshot.resolvedStats.maxHpMilli,
              staminaMilli: actor.staminaMilli,
              maxStaminaMilli: actor.snapshot.resolvedStats.maxStaminaMilli,
              ...(actor.manaMilli !== undefined && {
                manaMilli: actor.manaMilli,
                maxManaMilli: actor.snapshot.resolvedStats.maxManaMilli,
              }),
              armorMilli: actor.armorMilli,
              activationRateBps: actor.snapshot.resolvedStats.activationRateBps,
            },
          });
        }
        const startFact = this.triggerFactFromEvent(started);
        if (startFact) this.processR2BReactionWaves([startFact]);
        if (!this.failure && !this.outcome) this.checkTerminal();
        if (!this.failure && !this.outcome) {
          for (const actor of this.actors) {
            for (const item of [...actor.itemById.values()].sort((left, right) => compareStableIds(left.instanceId, right.instanceId))) {
              if (!this.consumeWork(this.itemSource(actor.snapshot.combatantId, item))) break;
              if (item.cooldownMs === undefined) continue;
              const dueAtMs = item.initialDelayMs ?? 0;
              this.setTimer(actor.snapshot.combatantId, item, dueAtMs);
              this.emit({
                phase: 'scheduler', type: 'itemTimerScheduled', source: this.itemSource(actor.snapshot.combatantId, item),
                rootEventId: started.eventId, parentEventId: started.eventId,
                data: { dueAtMs, reason: 'initial' },
              });
              if (this.failure) break;
            }
            if (this.failure) break;
          }
        }
      } else {
        for (const actor of this.actors) {
          this.emit({
            phase: 'start', type: 'combatantStart', source: { combatantId: actor.snapshot.combatantId },
            rootEventId: started.eventId, parentEventId: started.eventId,
            data: {
              hpMilli: actor.hpMilli,
              maxHpMilli: actor.snapshot.resolvedStats.maxHpMilli,
              staminaMilli: actor.staminaMilli,
              maxStaminaMilli: actor.snapshot.resolvedStats.maxStaminaMilli,
              ...(actor.manaMilli !== undefined && {
                manaMilli: actor.manaMilli,
                maxManaMilli: actor.snapshot.resolvedStats.maxManaMilli,
              }),
              armorMilli: actor.armorMilli,
              activationRateBps: actor.snapshot.resolvedStats.activationRateBps,
            },
          });
          for (const item of [...actor.itemById.values()].sort((left, right) => compareStableIds(left.instanceId, right.instanceId))) {
            if (this.failure) break;
            if (item.cooldownMs === undefined) continue;
            const dueAtMs = item.initialDelayMs ?? 0;
            this.setTimer(actor.snapshot.combatantId, item, dueAtMs);
            this.emit({
              phase: 'scheduler', type: 'itemTimerScheduled', source: this.itemSource(actor.snapshot.combatantId, item),
              rootEventId: started.eventId, parentEventId: started.eventId,
              data: { dueAtMs, reason: 'initial' },
            });
          }
        }
      }
    }

    while (!this.failure && !this.outcome) {
      const next = this.findNextTime();
      if (this.failure) break;
      if (next === undefined || next > this.rules.maxBattleDurationMs) {
        this.timeMs = this.rules.maxBattleDurationMs;
        this.finish({ type: 'timeout' });
        break;
      }
      if (next < this.timeMs) {
        this.fail('INVALID_RUNTIME_STATE', 'Scheduler produced a time earlier than the current batch.');
        break;
      }
      this.timeMs = next;
      if (this.isR2B) this.processR2BBatch();
      else this.processBatch();
      if (this.failure) break;
      this.checkTerminal();
      if (this.failure || this.outcome) break;
      if (this.timeMs >= this.rules.maxBattleDurationMs) {
        this.finish({ type: 'timeout' });
        break;
      }
    }

    if (this.failure) {
      this.outcome = {
        type: 'simulationError', code: this.failure.code, diagnostic: this.failure.diagnostic,
        ...(this.failure.source && { source: this.failure.source }),
      };
      this.emit({
        phase: 'terminal', type: 'simulationError', source: this.failure.source,
        data: { code: this.failure.code, diagnostic: this.failure.diagnostic },
      });
      this.emit({ phase: 'terminal', type: 'battleEnd', data: { outcome: 'simulationError', durationMs: this.timeMs } });
    }
    if (!this.outcome) this.outcome = { type: 'timeout' };
    return deepFreeze({
      outcome: this.outcome,
      durationMs: this.timeMs,
      finalStates: this.r2bFinalStates ?? this.actors.map(actor => this.endState(actor)).sort((left, right) => compareStableIds(left.combatantId, right.combatantId)) as unknown as [CombatantEndState, CombatantEndState],
      itemStats: this.actors.flatMap(actor => [...actor.itemStats.values()]).sort((left, right) =>
        compareStableIds(left.combatantId, right.combatantId) || compareStableIds(left.itemInstanceId, right.itemInstanceId)),
      events: this.events,
    });
  }

  private createActor(snapshot: CombatantSnapshot): RuntimeActor {
    const itemById = new Map(snapshot.activeItems.map(item => [item.instanceId, item]));
    const itemStats = new Map<string, MutableItemStats>();
    for (const item of snapshot.activeItems) {
      itemStats.set(item.instanceId, {
        combatantId: snapshot.combatantId,
        itemInstanceId: item.instanceId,
        definitionId: item.definitionId,
        acceptedActivations: 0,
        failedActivationAttempts: 0,
        rawDamageMilli: 0,
        armorAbsorbedMilli: 0,
        effectiveHpDamageMilli: 0,
        overkillMilli: 0,
        rawHealingMilli: 0,
        effectiveHealingMilli: 0,
        overhealMilli: 0,
        armorGeneratedMilli: 0,
        statusTicks: 0,
        reactions: 0,
        ...(this.isR2B && {
          regularActivations: 0,
          extraActivations: 0,
          rejectedExtraActivations: 0,
          acceptedReactions: 0,
          suppressedReactions: 0,
          statusStacksAdded: 0,
          statusStacksRemoved: 0,
          conversionCount: 0,
          conversionInputArmorMilli: 0,
          conversionInputHealingMilli: 0,
          conversionInputStatusStacks: 0,
          conversionOutputMilli: 0,
        }),
      });
    }
    return {
      snapshot,
      itemById,
      hpMilli: snapshot.resolvedStats.startingHpMilli,
      staminaMilli: snapshot.resolvedStats.startingStaminaMilli,
      ...(snapshot.resolvedStats.startingManaMilli !== undefined && { manaMilli: snapshot.resolvedStats.startingManaMilli }),
      armorMilli: snapshot.resolvedStats.startingArmorMilli,
      regenRemainder: { value: 0n },
      manaRegenRemainder: { value: 0n },
      nextRegenerationMs: this.rules.regenerationTickMs,
      statuses: new Map(),
      modifiers: new Map(),
      activationOrdinals: new Map(),
      itemStats,
    };
  }

  private findNextTime(): number | undefined {
    let next: number | undefined;
    const consider = (candidate: number) => { if (next === undefined || candidate < next) next = candidate; };
    for (const actor of this.actors) {
      if (!this.consumeWork()) return undefined;
      consider(actor.nextRegenerationMs);
      for (const modifier of actor.modifiers.values()) {
        if (!this.consumeWork(modifier.source)) return undefined;
        consider(modifier.expiresAtMs);
      }
      for (const status of actor.statuses.values()) {
        if (!this.consumeWork(status.source)) return undefined;
        if (status.nextTickMs !== undefined) consider(status.nextTickMs);
        if (this.isR2B && status.version === 'r2b') consider(status.expiresAtMs);
      }
      for (const timer of (this.timers.get(actor.snapshot.combatantId)?.values() ?? [])) {
        if (!this.consumeWork(this.itemSource(actor.snapshot.combatantId, timer.item))) return undefined;
        consider(timer.dueAtMs);
      }
    }
    if (this.nextWrathMs !== undefined) consider(this.nextWrathMs);
    if (this.nextMinotaurWarningMs !== undefined) consider(this.nextMinotaurWarningMs);
    if (this.nextMinotaurAppearsMs !== undefined) consider(this.nextMinotaurAppearsMs);
    if (this.nextMinotaurPulseMs !== undefined) consider(this.nextMinotaurPulseMs);
    return next;
  }

  private processBatch(): void {
    this.expireModifiers();
    if (this.failure) return;
    this.regenerateStamina();
    if (this.failure) return;

    const accepted: AcceptedActivation[] = [];
    const pendingScheduleLogs: ScheduledEventLog[] = [];
    const actions: PendingAction[] = [];
    this.resolveActivationIntentions(accepted, pendingScheduleLogs, actions);
    if (this.failure) return;

    this.collectBurnTicks(actions);
    this.collectWrath(actions);
    if (this.failure) return;

    const primaryDamageEvents = this.applyActions(actions.sort(comparePending), 'primary');
    if (this.failure) return;
    this.processReactionWaves(primaryDamageEvents);
    if (this.failure) return;

    this.checkTerminal();
    if (this.failure || this.outcome || this.timeMs >= this.rules.maxBattleDurationMs) return;

    for (const acceptedActivation of accepted.sort((left, right) =>
      compareStableIds(left.actorId, right.actorId) || compareStableIds(left.item.instanceId, right.item.instanceId))) {
      const actor = this.actorById.get(acceptedActivation.actorId)!;
      const item = acceptedActivation.item;
      const cooldown = this.effectiveCooldown(actor, item);
      if (cooldown === undefined) return;
      const nextAtMs = this.safeTimeAdd(this.timeMs, cooldown, this.itemSource(actor.snapshot.combatantId, item));
      if (nextAtMs === undefined) return;
      const scheduled = this.emit({
        phase: 'scheduler', type: 'itemTimerScheduled', source: this.itemSource(actor.snapshot.combatantId, item),
        rootEventId: acceptedActivation.activationEventId,
        parentEventId: acceptedActivation.activationEventId,
        data: { dueAtMs: nextAtMs, cooldownMs: cooldown, reason: 'activation' },
      });
      if (!scheduled) return;
      this.setTimer(actor.snapshot.combatantId, item, nextAtMs);
    }
    for (const scheduled of pendingScheduleLogs.sort((left, right) =>
      compareStableIds(left.actorId, right.actorId) || compareStableIds(left.item.instanceId, right.item.instanceId))) {
      this.emit({
        phase: 'scheduler', type: 'itemTimerScheduled', source: this.itemSource(scheduled.actorId, scheduled.item),
        parentEventId: scheduled.parentEventId,
        data: { dueAtMs: scheduled.dueAtMs, reason: scheduled.retry ? 'stamina-retry' : 'activation' },
      });
    }
  }

  private processR2BBatch(): void {
    this.preBatchHpMilli.clear();
    for (const actor of this.actors) this.preBatchHpMilli.set(actor.snapshot.combatantId, actor.hpMilli);
    this.expireModifiers();
    if (this.failure) return;
    this.expireR2BStatusesBeforeTime();
    if (this.failure) return;
    this.regenerateStamina();
    if (this.failure) return;

    const eventStart = this.events.length;
    const accepted: AcceptedActivation[] = [];
    const pendingScheduleLogs: ScheduledEventLog[] = [];
    const actions: PendingAction[] = [];
    this.resolveR2BActivationIntentions(accepted, pendingScheduleLogs);
    if (this.failure) return;
    this.collectR2BStatusTicks(actions);
    if (!this.rules.minotaurIntervention) this.collectWrath(actions);
    if (this.failure) return;

    this.applyActions(actions.sort(comparePending), 'primary');
    if (this.failure) return;
    this.processR2BReactionWaves(this.triggerFactsFromEvents(eventStart));
    if (this.failure || this.outcome) return;
    this.checkTerminal();
    if (this.failure || this.outcome || this.timeMs >= this.rules.maxBattleDurationMs) return;

    this.resolveMinotaurAtCurrentTime();
    if (this.failure) return;
    this.checkTerminal();
    if (this.failure || this.outcome || this.timeMs >= this.rules.maxBattleDurationMs) return;

    // Statuses expiring at this timestamp remain active through all trigger waves,
    // then are removed before a new recurring timer is calculated.
    this.expireR2BStatusesAtBoundary();
    if (this.failure) return;
    this.scheduleR2BActivations(accepted, pendingScheduleLogs);
  }

  private resolveR2BActivationIntentions(
    accepted: AcceptedActivation[],
    pendingScheduleLogs: ScheduledEventLog[],
  ): void {
    const due: ItemTimer[] = [];
    for (const actor of this.actors) {
      const timers = this.timers.get(actor.snapshot.combatantId);
      if (!timers) continue;
      for (const timer of timers.values()) if (timer.dueAtMs === this.timeMs) due.push(timer);
    }
    due.sort((left, right) => compareStableIds(left.actorId, right.actorId) || compareStableIds(left.item.instanceId, right.item.instanceId));
    for (const timer of due) {
      const itemSource = this.itemSource(timer.actorId, timer.item);
      if (!this.consumeWork(itemSource)) return;
      const actor = this.actorById.get(timer.actorId)!;
      const timers = this.timers.get(timer.actorId)!;
      timers.delete(timer.item.instanceId);
      const resourceType = timer.item.manaCostMilli !== undefined ? 'mana' : 'stamina';
      const cost = resourceType === 'mana' ? timer.item.manaCostMilli! : timer.item.staminaCostMilli;
      const available = resourceType === 'mana' ? (actor.manaMilli ?? 0) : actor.staminaMilli;
      if (available < cost) {
        const retryAtMs = this.safeTimeAdd(this.timeMs, this.rules.regenerationTickMs, itemSource);
        if (retryAtMs === undefined) return;
        timer.dueAtMs = retryAtMs;
        timers.set(timer.item.instanceId, timer);
        const failed = this.emit({
          phase: 'activation', type: 'activationRejected', source: itemSource,
          targetCombatantId: timer.actorId, tags: ['regular-activation'],
          data: { activationKind: 'regular', reason: resourceType === 'mana' ? 'insufficientMana' : 'insufficientStamina',
            ...(resourceType === 'mana' && { resource: 'mana' }),
            requiredMilli: cost, availableMilli: available, retryAtMs },
        });
        if (failed) {
          const stats = actor.itemStats.get(timer.item.instanceId)!;
          if (!this.incrementStat(stats, 'failedActivationAttempts', 1, itemSource)) return;
          pendingScheduleLogs.push({ actorId: timer.actorId, item: timer.item, dueAtMs: retryAtMs, retry: true, resource: resourceType, parentEventId: failed.eventId });
        }
        continue;
      }
      if (resourceType === 'mana') actor.manaMilli = available - cost;
      else actor.staminaMilli = available - cost;
      const current = available - cost;
      const resource = this.emit({
        phase: 'activation', type: 'resourceChanged', source: itemSource, targetCombatantId: timer.actorId,
        data: { resource: resourceType, reason: 'activationCost', amountMilli: -cost,
          ...(resourceType === 'mana' ? { manaMilli: current } : { staminaMilli: current }) },
      });
      const activation = this.emit({
        phase: 'activation', type: 'activation', source: itemSource, targetCombatantId: timer.actorId,
        parentEventId: resource?.eventId, tags: ['regular-activation'],
        data: { activationKind: 'regular', ...(resourceType === 'mana'
          ? { manaCostMilli: cost, manaMilli: current }
          : { staminaCostMilli: cost, staminaMilli: current }) },
      });
      if (!activation) return;
      const stats = actor.itemStats.get(timer.item.instanceId)!;
      if (!this.incrementStat(stats, 'acceptedActivations', 1, itemSource) ||
          !this.incrementStat(stats, 'regularActivations', 1, itemSource)) return;
      const ordinal = (actor.activationOrdinals.get(timer.item.instanceId) ?? 0) + 1;
      actor.activationOrdinals.set(timer.item.instanceId, ordinal);
      this.randomRootKeys.set(activation.eventId, JSON.stringify(['activation', timer.actorId, timer.item.instanceId, ordinal]));
      accepted.push({ actorId: timer.actorId, item: timer.item, activationEventId: activation.eventId });
    }
  }

  private scheduleR2BActivations(
    accepted: readonly AcceptedActivation[],
    pendingScheduleLogs: readonly ScheduledEventLog[],
  ): void {
    for (const acceptedActivation of [...accepted].sort((left, right) =>
      compareStableIds(left.actorId, right.actorId) || compareStableIds(left.item.instanceId, right.item.instanceId))) {
      const actor = this.actorById.get(acceptedActivation.actorId)!;
      const item = acceptedActivation.item;
      const cooldown = this.effectiveCooldown(actor, item);
      if (cooldown === undefined) return;
      const nextAtMs = this.safeTimeAdd(this.timeMs, cooldown, this.itemSource(actor.snapshot.combatantId, item));
      if (nextAtMs === undefined) return;
      const scheduled = this.emit({
        phase: 'scheduler', type: 'itemTimerScheduled', source: this.itemSource(actor.snapshot.combatantId, item),
        rootEventId: acceptedActivation.activationEventId, parentEventId: acceptedActivation.activationEventId,
        data: { dueAtMs: nextAtMs, cooldownMs: cooldown, reason: 'activation' },
      });
      if (!scheduled) return;
      if (!this.consumeWork(this.itemSource(actor.snapshot.combatantId, item))) return;
      this.setTimer(actor.snapshot.combatantId, item, nextAtMs);
    }
    for (const scheduled of [...pendingScheduleLogs].sort((left, right) =>
      compareStableIds(left.actorId, right.actorId) || compareStableIds(left.item.instanceId, right.item.instanceId))) {
      this.emit({
        phase: 'scheduler', type: 'itemTimerScheduled', source: this.itemSource(scheduled.actorId, scheduled.item),
        parentEventId: scheduled.parentEventId,
        data: { dueAtMs: scheduled.dueAtMs, reason: scheduled.retry ? `${scheduled.resource ?? 'stamina'}-retry` : 'activation' },
      });
      if (!this.consumeWork(this.itemSource(scheduled.actorId, scheduled.item))) return;
    }
  }

  private collectR2BStatusTicks(actions: PendingAction[]): void {
    const dueStatuses: R2BRuntimeStatus[] = [];
    for (const actor of this.actors) {
      const source: EventSource = { combatantId: actor.snapshot.combatantId };
      if (!this.consumeWorkUnits(actor.statuses.size, source)) return;
      for (const status of actor.statuses.values()) {
        if (status.version === 'r2b' && status.nextTickMs === this.timeMs) dueStatuses.push(status);
      }
    }
    if (!this.chargeStableStatusSort(dueStatuses, dueStatuses[0]?.source)) return;
    dueStatuses.sort((left, right) => compareStableIds(left.targetId, right.targetId) || compareStableIds(left.key, right.key));
    for (const status of dueStatuses) {
      if (!this.consumeWork(status.source)) return;
      const definition = this.statusDefinition(status.status);
      if (!definition || (definition.behavior !== 'periodicDamage' && definition.behavior !== 'periodicHeal')) {
        this.fail('INVALID_RUNTIME_STATE', 'A nonperiodic status was scheduled for a tick.', status.source);
        return;
      }
      const amount = this.safeMultiply(status.stacks, definition.amountPerStackMilli, status.source);
      if (amount === undefined) return;
      const nextTickMs = this.safeTimeAdd(this.timeMs, definition.tickIntervalMs, status.source);
      if (nextTickMs === undefined) return;
      const stacksRemoved = Math.min(status.stacks, definition.stackLossPerTick);
      const stacksAfter = status.stacks - stacksRemoved;
      const tick = this.emit({
        phase: 'primary', type: 'statusTick', source: status.source, targetCombatantId: status.targetId,
        parentEventId: status.appliedEventId, tags: ['status', status.status],
        data: {
          status: status.status,
          stacksBefore: status.stacks,
          stacksRemoved,
          stacksAfter,
          tickAmountMilli: amount,
          ...(definition.behavior === 'periodicDamage' && { damageType: definition.damageType }),
          healing: definition.behavior === 'periodicHeal',
          tickIntervalMs: definition.tickIntervalMs,
          nextTickMs,
          expiresAtMs: status.expiresAtMs,
        },
      });
      if (!tick) return;
      const sourceStats = this.itemStatsFor(status.source);
      if (sourceStats && !this.incrementStat(sourceStats, 'statusTicks', 1, status.source)) return;
      const target = this.actorById.get(status.targetId)!;
      target.statuses.set(status.key, { ...status, stacks: stacksAfter, nextTickMs });

      const sourceActorId = this.sourceActorId(status.source);
      const actorDirection: ActionTarget = status.targetId === sourceActorId ? 'self' : 'opponent';
      const action: CombatAction = definition.behavior === 'periodicDamage'
        ? { type: 'damage', target: actorDirection, damageType: definition.damageType, amountMilli: amount, allowReactions: true }
        : { type: 'heal', target: actorDirection, amountMilli: amount };
      actions.push({
        actorId: sourceActorId,
        targetId: status.targetId,
        source: status.source,
        action,
        phase: 'primary',
        rootEventId: tick.eventId,
        parentEventId: tick.eventId,
        randomKey: JSON.stringify(['status-tick', sourceKey(status.source), status.targetId, this.timeMs]),
      });
    }
  }

  private statusDefinition(status: BattleStatusId): BattleStatusDefinition | undefined {
    return this.rules.statusDefinitions?.find(definition => definition.status === status);
  }

  private expireR2BStatusesBeforeTime(): void {
    for (const actor of this.actors) {
      const source: EventSource = { combatantId: actor.snapshot.combatantId };
      if (!this.consumeWorkUnits(actor.statuses.size, source)) return;
      const expired = [...actor.statuses.values()]
        .filter((status): status is R2BRuntimeStatus => status.version === 'r2b' && status.expiresAtMs < this.timeMs);
      if (!this.chargeStableStatusSort(expired, source)) return;
      expired.sort((left, right) => compareStableIds(left.key, right.key));
      for (const status of expired) {
        if (!this.consumeWork(status.source)) return;
        actor.statuses.delete(status.key);
        this.emit({
          phase: 'expiry', type: 'statusExpired', source: status.source, targetCombatantId: status.targetId,
          rootEventId: status.rootEventId, parentEventId: status.appliedEventId, tags: ['status', status.status],
          data: {
            status: status.status,
            stacksRemaining: status.stacks,
            expiredAtMs: this.timeMs,
            reason: status.stacks <= 0 ? 'stacksDepleted' : 'durationEnded',
          },
        });
      }
    }
  }

  private expireR2BStatusesAtBoundary(): void {
    for (const actor of this.actors) {
      const source: EventSource = { combatantId: actor.snapshot.combatantId };
      if (!this.consumeWorkUnits(actor.statuses.size, source)) return;
      const expired = [...actor.statuses.values()]
        .filter((status): status is R2BRuntimeStatus => status.version === 'r2b' &&
          (status.stacks <= 0 || status.expiresAtMs <= this.timeMs));
      if (!this.chargeStableStatusSort(expired, source)) return;
      expired.sort((left, right) => compareStableIds(left.key, right.key));
      for (const status of expired) {
        if (!this.consumeWork(status.source)) return;
        actor.statuses.delete(status.key);
        this.emit({
          phase: 'expiry', type: 'statusExpired', source: status.source, targetCombatantId: status.targetId,
          rootEventId: status.rootEventId, parentEventId: status.appliedEventId, tags: ['status', status.status],
          data: {
            status: status.status,
            stacksRemaining: status.stacks,
            expiredAtMs: this.timeMs,
            reason: status.stacks <= 0 ? 'stacksDepleted' : 'durationEnded',
          },
        });
      }
    }
  }

  private totalChillSlowBps(actor: RuntimeActor): bigint {
    let total = 0n;
    for (const status of actor.statuses.values()) {
      if (!this.consumeWork(status.source)) return 0n;
      if (status.version !== 'r2b' || status.status !== 'chill' || status.stacks <= 0 || status.expiresAtMs <= this.timeMs) continue;
      const definition = this.statusDefinition('chill');
      if (!definition || definition.behavior !== 'slow') {
        this.fail('INVALID_RUNTIME_STATE', 'R2B Chill is missing its validated slow profile.', status.source);
        return 0n;
      }
      total += BigInt(status.stacks) * BigInt(definition.slowBpsPerStack);
    }
    return total;
  }

  private triggerFactFromEvent(event: BattleEvent): TriggerFact | undefined {
    const base = {
      eventId: event.eventId,
      timeMs: event.timeMs,
      rootEventId: event.rootEventId,
      ...(event.parentEventId && { parentEventId: event.parentEventId }),
      tags: event.tags,
    };
    switch (event.type) {
      case 'battleStart':
        return { ...base, kind: 'battleStart' };
      case 'activation': {
        const activationKind = event.data.activationKind;
        if (activationKind !== 'regular' && activationKind !== 'extra') return undefined;
        if (!event.targetCombatantId) return undefined;
        return {
          ...base, kind: 'activation', source: event.source, targetCombatantId: event.targetCombatantId, activationKind,
        };
      }
      case 'damage':
        if (!event.targetCombatantId || typeof event.data.damageType !== 'string' ||
            typeof event.data.rawAmountMilli !== 'number' || typeof event.data.effectiveHpDamageMilli !== 'number' ||
            typeof event.data.armorAbsorbedMilli !== 'number' || typeof event.data.overkillMilli !== 'number') return undefined;
        return {
          ...base,
          kind: 'damage',
          source: event.source,
          targetCombatantId: event.targetCombatantId,
          damageType: event.data.damageType as Extract<TriggerFact, { kind: 'damage' }>['damageType'],
          rawDamageMilli: event.data.rawAmountMilli,
          effectiveHpDamageMilli: event.data.effectiveHpDamageMilli,
          armorAbsorbedMilli: event.data.armorAbsorbedMilli,
          overkillMilli: event.data.overkillMilli,
          allowReactions: event.data.allowReactions === true,
        };
      case 'armorGained':
        if (!event.targetCombatantId || typeof event.data.amountMilli !== 'number') return undefined;
        return {
          ...base, kind: 'armor', source: event.source, targetCombatantId: event.targetCombatantId,
          armorGainedMilli: event.data.amountMilli,
        };
      case 'healing':
        if (!event.targetCombatantId || typeof event.data.effectiveHealingMilli !== 'number' ||
            typeof event.data.overhealMilli !== 'number') return undefined;
        return {
          ...base, kind: 'heal', source: event.source, targetCombatantId: event.targetCombatantId,
          effectiveHealingMilli: event.data.effectiveHealingMilli, overhealMilli: event.data.overhealMilli,
        };
      case 'statusApplied':
        if (!event.targetCombatantId || typeof event.data.status !== 'string' ||
            typeof event.data.stacksAdded !== 'number' || typeof event.data.stacksTotal !== 'number') return undefined;
        return {
          ...base, kind: 'statusApply', source: event.source, targetCombatantId: event.targetCombatantId,
          status: event.data.status as BattleStatusId,
          statusStacksAdded: event.data.stacksAdded,
          statusStacksTotal: event.data.stacksTotal,
        };
      case 'statusTick':
        if (!event.targetCombatantId || typeof event.data.status !== 'string' ||
            typeof event.data.stacksBefore !== 'number' || typeof event.data.tickAmountMilli !== 'number' ||
            typeof event.data.healing !== 'boolean') return undefined;
        return {
          ...base, kind: 'statusTick', source: event.source, targetCombatantId: event.targetCombatantId,
          status: event.data.status as BattleStatusId,
          statusStacksAtTick: event.data.stacksBefore,
          tickAmountMilli: event.data.tickAmountMilli,
          ...(typeof event.data.damageType === 'string' && {
            damageType: event.data.damageType as Extract<TriggerFact, { kind: 'damage' }>['damageType'],
          }),
          healing: event.data.healing,
        };
      default:
        return undefined;
    }
  }

  private triggerFactsFromEvents(startIndex: number): TriggerFact[] {
    const facts: TriggerFact[] = [];
    for (let index = startIndex; index < this.events.length; index++) {
      if (!this.consumeWork(this.events[index].source)) return facts;
      const fact = this.triggerFactFromEvent(this.events[index]);
      if (fact) facts.push(fact);
    }
    return facts.sort((left, right) => compareStableIds(left.rootEventId, right.rootEventId) ||
      compareOptionalSources(this.triggerFactSource(left), this.triggerFactSource(right)) ||
      compareStableIds(left.eventId, right.eventId));
  }

  private triggerFactSource(fact: TriggerFact): EventSource | undefined {
    return fact.kind === 'battleStart' ? undefined : fact.source;
  }

  private triggerView(actor: RuntimeActor): TriggerCombatantView {
    const statuses = [...actor.statuses.values()]
      .filter((status): status is R2BRuntimeStatus => status.version === 'r2b' && status.stacks > 0)
      .sort((left, right) => compareStableIds(left.key, right.key))
      .map(status => Object.freeze({ status: status.status, stacks: status.stacks }));
    return Object.freeze({
      combatantId: actor.snapshot.combatantId,
      hpMilli: actor.hpMilli,
      maxHpMilli: actor.snapshot.resolvedStats.maxHpMilli,
      staminaMilli: actor.staminaMilli,
      armorMilli: actor.armorMilli,
      statuses: Object.freeze(statuses),
      inventory: actor.snapshot.inventory,
    });
  }

  private chargeTriggerViewWork(actor: RuntimeActor): boolean {
    const statusCount = actor.statuses.size;
    const source: EventSource = { combatantId: actor.snapshot.combatantId };
    if (!this.consumeWorkUnits(2 * statusCount, source)) return false;
    return this.chargeStableStatusSort([...actor.statuses.values()], source);
  }

  private chargeStableStatusSort(statuses: readonly { readonly key: string; readonly targetId?: string }[], source?: EventSource): boolean {
    if (!this.consumeWorkUnits(statuses.length, source)) return false;
    let stringCharacters = 0;
    let maxSortKeyLength = 0;
    for (const status of statuses) {
      const sortKeyLength = status.key.length + (status.targetId?.length ?? 0);
      stringCharacters += sortKeyLength;
      maxSortKeyLength = Math.max(maxSortKeyLength, sortKeyLength);
    }
    const sortUnits = statuses.length < 2 ? 0 : statuses.length * Math.ceil(Math.log2(statuses.length)) * maxSortKeyLength;
    return this.consumeWorkUnits(stringCharacters + sortUnits, source);
  }

  private processR2BReactionWaves(initialFacts: readonly TriggerFact[]): void {
    let pendingFacts = [...initialFacts];
    while (pendingFacts.length > 0 && !this.failure && !this.outcome) {
      pendingFacts.sort((left, right) => compareStableIds(left.rootEventId, right.rootEventId) ||
        compareOptionalSources(this.triggerFactSource(left), this.triggerFactSource(right)) ||
        compareStableIds(left.eventId, right.eventId));
      const currentRoots = new Set(pendingFacts.map(fact => fact.rootEventId));
      const waveEventStart = this.events.length;
      const views = new Map<string, TriggerCombatantView>();
      for (const actor of this.actors) {
        if (!this.chargeTriggerViewWork(actor)) return;
        views.set(actor.snapshot.combatantId, this.triggerView(actor));
      }
      const actions: PendingAction[] = [];
      const extraRequests: R2BExtraActivationRequest[] = [];

      for (const fact of pendingFacts) {
        if (!this.consumeWork(this.triggerFactSource(fact))) return;
        for (const actor of this.actors) {
          for (const item of [...actor.itemById.values()].sort((left, right) => compareStableIds(left.instanceId, right.instanceId))) {
            for (const effect of item.effects) {
              const listenerSource = this.itemSource(actor.snapshot.combatantId, item, effect.id);
              if (!this.consumeWork(listenerSource)) return;
              const listener: TriggerListenerIdentity = {
                combatantId: actor.snapshot.combatantId,
                itemInstanceId: item.instanceId,
                effectId: effect.id,
              };
              if (!matchesTrigger(effect.trigger, fact, listener)) continue;
              const opponent = this.actors.find(candidate => candidate !== actor);
              if (!opponent) {
                this.fail('INVALID_RUNTIME_STATE', 'R2B trigger evaluation requires exactly two combatants.', listenerSource);
                return;
              }
              const context: TriggerContext = {
                listener,
                fact,
                owner: views.get(actor.snapshot.combatantId)!,
                opponent: views.get(opponent.snapshot.combatantId)!,
                content: this.content,
                consumeWork: units => this.consumeWorkUnits(units, listenerSource),
              };
              const candidate: R2BCandidate = {
                fact,
                listener: item,
                ownerId: actor.snapshot.combatantId,
                effect,
                identity: effectIdentity(listener.combatantId, listener.itemInstanceId, listener.effectId),
              };
              this.evaluateR2BCandidate(candidate, context, actions, extraRequests);
              if (this.failure) return;
            }
          }
        }
      }

      this.applyActions(actions.sort(comparePending), 'reaction');
      if (this.failure) return;
      this.processR2BExtraActivationRequests(extraRequests);
      if (this.failure) return;

      // Events from this batch (including accepted extra activations) must
      // produce their trigger facts before the causal wave can become terminal.
      const nextFacts = this.triggerFactsFromEvents(waveEventStart);
      if (this.failure) return;
      const nextRoots = new Set(nextFacts.map(fact => fact.rootEventId));
      for (const rootEventId of currentRoots) {
        if (!nextRoots.has(rootEventId)) this.releaseR2BRoot(rootEventId);
      }
      pendingFacts = nextFacts;
    }
  }

  private evaluateR2BCandidate(
    candidate: R2BCandidate,
    context: TriggerContext,
    actions: PendingAction[],
    extraRequests: R2BExtraActivationRequest[],
  ): void {
    const source = this.itemSource(candidate.ownerId, candidate.listener, candidate.effect.id);
    const rootWork = (this.rootReactionWork.get(candidate.fact.rootEventId) ?? 0) + 1;
    this.rootReactionWork.set(candidate.fact.rootEventId, rootWork);
    if (rootWork > this.rules.maxReactionsPerRoot) {
      this.fail('REACTION_BUDGET_EXCEEDED', 'R2B reaction-check budget exceeded for causal root ' + candidate.fact.rootEventId + '.', source);
      return;
    }
    if (!this.consumeWork(source)) return;

    const rootStates = this.r2bResolvedListeners.get(candidate.fact.rootEventId) ?? new Map<string, string>();
    this.r2bResolvedListeners.set(candidate.fact.rootEventId, rootStates);
    const priorResolution = rootStates.get(candidate.identity);
    if (priorResolution) {
      this.emitR2BSuppressed(candidate, 'rootGuard', undefined, priorResolution);
      return;
    }

    for (const _condition of candidate.effect.conditions ?? []) {
      if (!this.consumeWork(source)) return;
    }
    const report = evaluateConditions(candidate.effect.conditions, context);
    if (this.failure) return;
    if (!report.passed) {
      this.emitR2BSuppressed(candidate, 'conditionFailed', report);
      return;
    }

    const action = candidate.effect.action;
    const extraTargets = action.type === 'triggerItem' ? this.resolveR2BExtraTargets(candidate, action) : undefined;
    if (this.failure) return;
    if (action.type === 'triggerItem' && (!extraTargets || extraTargets.length === 0)) {
      this.emitR2BSuppressed(candidate, 'noTarget', report);
      return;
    }

    const readyAt = this.r2bInternalCooldowns.get(candidate.identity);
    if (readyAt !== undefined && readyAt > this.timeMs) {
      rootStates.set(candidate.identity, 'internalCooldown');
      this.emitR2BSuppressed(candidate, 'internalCooldown', report);
      return;
    }

    let chanceRollBps: number | undefined;
    if (candidate.effect.chanceBps !== undefined) {
      const chanceKey = JSON.stringify([
        'r2b-proc', this.spec.seed, candidate.fact.rootEventId,
        candidate.ownerId, candidate.listener.instanceId, candidate.effect.id,
      ]);
      chanceRollBps = keyedRandomInclusive(this.spec.seed, chanceKey, 0, BASIS_POINT_SCALE - 1);
      if (chanceRollBps >= candidate.effect.chanceBps) {
        rootStates.set(candidate.identity, 'chanceFailed');
        this.emitR2BSuppressed(candidate, 'chanceFailed', report, undefined, chanceRollBps);
        return;
      }
    }

    const cooldownMs = candidate.effect.internalCooldownMs;
    let readyAtMs: number | undefined;
    if (cooldownMs !== undefined) {
      readyAtMs = this.safeTimeAdd(this.timeMs, cooldownMs, source);
      if (readyAtMs === undefined) return;
    }
    const triggered = this.emit({
      phase: 'reaction', type: 'reactionTriggered', source, targetCombatantId: context.owner.combatantId,
      rootEventId: candidate.fact.rootEventId, parentEventId: candidate.fact.eventId,
      tags: ['reaction', candidate.effect.trigger],
      data: {
        trigger: candidate.effect.trigger,
        triggerEventId: candidate.fact.eventId,
        conditionsPassed: true,
        conditionResults: canonicalJson(report.evaluations),
        ...(candidate.effect.chanceBps !== undefined && { chanceBps: candidate.effect.chanceBps }),
        ...(chanceRollBps !== undefined && { chanceRollBps }),
      },
    });
    if (!triggered) return;
    rootStates.set(candidate.identity, 'accepted');
    if (readyAtMs !== undefined) this.r2bInternalCooldowns.set(candidate.identity, readyAtMs);
    const stats = this.actorById.get(candidate.ownerId)?.itemStats.get(candidate.listener.instanceId);
    if (!stats || !this.incrementStat(stats, 'reactions', 1, source) ||
        !this.incrementStat(stats, 'acceptedReactions', 1, source)) {
      if (!this.failure) this.fail('INVALID_RUNTIME_STATE', 'A trigger listener had no item statistics entry.', source);
      return;
    }

    if (action.type === 'triggerItem') {
      for (const targetItem of extraTargets ?? []) {
        extraRequests.push({
          fact: candidate.fact,
          ownerId: candidate.ownerId,
          sourceItem: candidate.listener,
          effect: candidate.effect,
          reactionEventId: triggered.eventId,
          targetItem,
        });
      }
      return;
    }
    const pending = this.makeR2BPendingAction(candidate, action, triggered.eventId, context);
    if (pending) actions.push(pending);
  }

  private emitR2BSuppressed(
    candidate: R2BCandidate,
    reason: string,
    report?: ConditionReport,
    priorResolution?: string,
    chanceRollBps?: number,
  ): void {
    const source = this.itemSource(candidate.ownerId, candidate.listener, candidate.effect.id);
    const suppressed = this.emit({
      phase: 'reaction', type: 'reactionSuppressed', source,
      targetCombatantId: candidate.fact.kind === 'battleStart' ? candidate.ownerId : candidate.fact.targetCombatantId,
      rootEventId: candidate.fact.rootEventId, parentEventId: candidate.fact.eventId,
      tags: ['reaction', 'suppressed'],
      data: {
        trigger: candidate.effect.trigger,
        triggerEventId: candidate.fact.eventId,
        reason,
        ...(report && { conditionsPassed: report.passed, conditionResults: canonicalJson(report.evaluations) }),
        ...(priorResolution && { priorResolution }),
        ...(candidate.effect.chanceBps !== undefined && { chanceBps: candidate.effect.chanceBps }),
        ...(chanceRollBps !== undefined && { chanceRollBps }),
      },
    });
    if (!suppressed) return;
    const stats = this.actorById.get(candidate.ownerId)?.itemStats.get(candidate.listener.instanceId);
    if (stats) this.incrementStat(stats, 'suppressedReactions', 1, source);
  }

  private resolveR2BExtraTargets(
    candidate: R2BCandidate,
    action: Extract<R2BCombatAction, { type: 'triggerItem' }>,
  ): readonly ResolvedBattleItem[] {
    const owner = this.actorById.get(candidate.ownerId);
    if (!owner) {
      this.fail('INVALID_RUNTIME_STATE', 'An extra-activation listener has no owner combatant.', this.itemSource(candidate.ownerId, candidate.listener, candidate.effect.id));
      return [];
    }
    const source = this.itemSource(candidate.ownerId, candidate.listener, candidate.effect.id);
    const result = resolveTriggerItemTargets(
      owner.snapshot.inventory,
      this.content,
      candidate.listener.instanceId,
      action,
      owner.snapshot.activeItems,
      units => this.consumeWorkUnits(units, source),
    );
    if (!result.ok) {
      if (result.code === 'WORK_BUDGET_EXCEEDED') return [];
      this.fail('INVALID_RUNTIME_STATE', 'An R2B triggerItem selector failed: ' + result.diagnostic,
        source);
      return [];
    }
    return result.value.flatMap(instanceId => {
      const item = owner.itemById.get(instanceId);
      return item ? [item] : [];
    });
  }

  private processR2BExtraActivationRequests(requests: readonly R2BExtraActivationRequest[]): void {
    const ordered = [...requests].sort((left, right) =>
      compareStableIds(left.ownerId, right.ownerId) ||
      compareStableIds(left.sourceItem.instanceId, right.sourceItem.instanceId) ||
      compareStableIds(left.effect.id, right.effect.id) ||
      compareStableIds(left.targetItem.instanceId, right.targetItem.instanceId) ||
      compareStableIds(left.fact.rootEventId, right.fact.rootEventId));

    for (const request of ordered) {
      const source = this.itemSource(request.ownerId, request.sourceItem, request.effect.id);
      if (!this.consumeWork(source)) return;
      const actor = this.actorById.get(request.ownerId);
      if (!actor) {
        this.fail('INVALID_RUNTIME_STATE', 'An extra activation request has no owner combatant.', source);
        return;
      }
      const rootId = request.fact.rootEventId;
      const reservedTargets = this.r2bExtraTargets.get(rootId) ?? new Set<string>();
      this.r2bExtraTargets.set(rootId, reservedTargets);
      const targetKey = JSON.stringify([request.ownerId, request.targetItem.instanceId]);
      const duplicateTarget = reservedTargets.has(targetKey);
      // The target reservation intentionally precedes the stamina check. A failed
      // request cannot retry within this causal root.
      if (!duplicateTarget) reservedTargets.add(targetKey);

      const resourceType = request.targetItem.manaCostMilli !== undefined ? 'mana' : 'stamina';
      const resourceCost = resourceType === 'mana' ? request.targetItem.manaCostMilli! : request.targetItem.staminaCostMilli;
      const resourceBefore = resourceType === 'mana' ? (actor.manaMilli ?? 0) : actor.staminaMilli;
      const insufficientResource = !duplicateTarget && resourceBefore < resourceCost;
      const result = duplicateTarget || insufficientResource ? 'rejected' : 'accepted';
      const reason = duplicateTarget ? 'targetAlreadyActivatedForRoot' :
        insufficientResource ? (resourceType === 'mana' ? 'insufficientMana' : 'insufficientStamina') : undefined;
      const requested = this.emit({
        phase: 'reaction', type: 'extraActivationRequested', source,
        targetCombatantId: request.ownerId,
        rootEventId: rootId,
        parentEventId: request.reactionEventId,
        tags: ['extra-activation-request'],
        data: {
          targetItemInstanceId: request.targetItem.instanceId,
          targetDefinitionId: request.targetItem.definitionId,
          ...(resourceType === 'mana'
            ? { resource: 'mana', manaCostMilli: resourceCost, manaBeforeMilli: resourceBefore }
            : { staminaCostMilli: resourceCost, staminaBeforeMilli: resourceBefore }),
          result,
          ...(reason && { reason }),
        },
      });
      if (!requested) return;

      const stats = actor.itemStats.get(request.targetItem.instanceId);
      if (!stats) {
        this.fail('INVALID_RUNTIME_STATE', 'An extra activation target has no item statistics entry.',
          this.itemSource(request.ownerId, request.targetItem));
        return;
      }
      const targetSource = this.itemSource(request.ownerId, request.targetItem);
      if (duplicateTarget) {
        const rejected = this.emit({
          phase: 'reaction', type: 'activationRejected', source: targetSource,
          targetCombatantId: request.ownerId,
          rootEventId: rootId,
          parentEventId: requested.eventId,
          tags: ['extra-activation', 'root-guard'],
          data: {
            activationKind: 'extra',
            reason: 'targetAlreadyActivatedForRoot',
            requiredMilli: resourceCost,
            availableMilli: resourceBefore,
            ...(resourceType === 'mana' && { resource: 'mana' }),
            retry: false,
          },
        });
        if (!rejected || !this.incrementStat(stats, 'rejectedExtraActivations', 1, targetSource) ||
            !this.incrementStat(stats, 'failedActivationAttempts', 1, targetSource)) return;
        continue;
      }

      if (insufficientResource) {
        const rejected = this.emit({
          phase: 'reaction', type: 'activationRejected', source: targetSource,
          targetCombatantId: request.ownerId,
          rootEventId: rootId,
          parentEventId: requested.eventId,
          tags: ['extra-activation'],
          data: {
            activationKind: 'extra',
            reason: resourceType === 'mana' ? 'insufficientMana' : 'insufficientStamina',
            requiredMilli: resourceCost,
            availableMilli: resourceBefore,
            ...(resourceType === 'mana' && { resource: 'mana' }),
            retry: false,
          },
        });
        if (!rejected || !this.incrementStat(stats, 'rejectedExtraActivations', 1, targetSource) ||
            !this.incrementStat(stats, 'failedActivationAttempts', 1, targetSource)) return;
        continue;
      }

      if (resourceType === 'mana') actor.manaMilli = resourceBefore - resourceCost;
      else actor.staminaMilli = resourceBefore - resourceCost;
      const resourceCurrent = resourceBefore - resourceCost;
      const resource = this.emit({
        phase: 'reaction', type: 'resourceChanged', source: targetSource,
        targetCombatantId: request.ownerId, rootEventId: rootId, parentEventId: requested.eventId,
        tags: ['extra-activation'],
        data: {
          resource: resourceType, reason: 'extraActivationCost',
          amountMilli: -resourceCost,
          ...(resourceType === 'mana' ? { manaMilli: resourceCurrent } : { staminaMilli: resourceCurrent }),
        },
      });
      const activation = this.emit({
        phase: 'reaction', type: 'activation', source: targetSource,
        targetCombatantId: request.ownerId, rootEventId: rootId,
        parentEventId: resource?.eventId ?? requested.eventId,
        tags: ['extra-activation'],
        data: {
          activationKind: 'extra',
          ...(resourceType === 'mana'
            ? { manaCostMilli: resourceCost, manaMilli: resourceCurrent }
            : { staminaCostMilli: resourceCost, staminaMilli: resourceCurrent }),
          triggerRequestEventId: requested.eventId,
        },
      });
      if (!activation) return;
      const ordinal = (actor.activationOrdinals.get(request.targetItem.instanceId) ?? 0) + 1;
      actor.activationOrdinals.set(request.targetItem.instanceId, ordinal);
      this.randomRootKeys.set(activation.eventId, JSON.stringify([
        'extra-activation', rootId, request.ownerId, request.sourceItem.instanceId,
        request.effect.id, request.targetItem.instanceId, ordinal,
      ]));
      if (!this.incrementStat(stats, 'acceptedActivations', 1, targetSource) ||
          !this.incrementStat(stats, 'extraActivations', 1, targetSource)) return;
    }
  }

  private releaseR2BRoot(rootEventId: string): void {
    this.r2bResolvedListeners.delete(rootEventId);
    this.r2bExtraTargets.delete(rootEventId);
    this.rootReactionWork.delete(rootEventId);
  }

  private makeR2BPendingAction(
    candidate: R2BCandidate,
    action: CombatAction,
    reactionEventId: string,
    context: TriggerContext,
  ): PendingAction | undefined {
    const source = this.itemSource(candidate.ownerId, candidate.listener, candidate.effect.id);
    if (action.type === 'triggerItem') {
      this.fail('INVALID_RUNTIME_STATE', 'triggerItem escaped its request-resolution path.', source);
      return undefined;
    }

    let resolvedAction: Exclude<CombatAction, Extract<R2BCombatAction, { type: 'convertStat' | 'triggerItem' }>> = action as Exclude<CombatAction, Extract<R2BCombatAction, { type: 'convertStat' | 'triggerItem' }>>;
    let parentEventId = reactionEventId;
    if (action.type === 'convertStat') {
      let inputValue: number;
      switch (action.source.type) {
        case 'ownerArmor':
          inputValue = context.owner.armorMilli;
          break;
        case 'eventEffectiveHealing':
          if (context.fact.kind !== 'heal') {
            this.fail('INVALID_RUNTIME_STATE', 'eventEffectiveHealing conversion did not originate from an onHeal fact.', source);
            return undefined;
          }
          inputValue = context.fact.effectiveHealingMilli;
          break;
        case 'opponentStatusStacks': {
          let stacks = 0n;
          if (!this.consumeWorkUnits(context.opponent.statuses.length, source)) return undefined;
          for (const status of context.opponent.statuses) {
            if (status.status === action.source.status) stacks += BigInt(status.stacks);
          }
          const safeStacks = safeNumber(stacks);
          if (safeStacks === undefined) {
            this.fail('ARITHMETIC_OVERFLOW', 'Status stack conversion input exceeded safe integer representation.', source);
            return undefined;
          }
          inputValue = safeStacks;
          break;
        }
      }
      const outputBig = (BigInt(inputValue) * BigInt(action.numerator)) / BigInt(action.denominator);
      const outputMilli = safeNumber(outputBig);
      if (outputMilli === undefined || outputMilli < 0) {
        this.fail('ARITHMETIC_OVERFLOW', 'Stat conversion output exceeded safe integer representation.', source);
        return undefined;
      }
      const targetId = this.resolveTarget(candidate.ownerId, action.output.target);
      if (!targetId) {
        this.fail('INVALID_RUNTIME_STATE', 'A stat conversion could not resolve its output target.', source);
        return undefined;
      }
      const conversion = this.emit({
        phase: 'reaction', type: 'conversionResolved', source, targetCombatantId: targetId,
        rootEventId: candidate.fact.rootEventId, parentEventId: reactionEventId,
        tags: ['conversion'],
        data: {
          conversionSource: action.source.type,
          inputValue,
          numerator: action.numerator,
          denominator: action.denominator,
          outputType: action.output.type,
          outputMilli,
          ...(action.source.type === 'opponentStatusStacks' && { status: action.source.status }),
          ...(action.output.type === 'damage' && { damageType: action.output.damageType }),
          target: action.output.target,
        },
      });
      if (!conversion) return undefined;
      parentEventId = conversion.eventId;
      if (action.output.type === 'damage') {
        resolvedAction = {
          type: 'damage', target: action.output.target, damageType: action.output.damageType,
          amountMilli: outputMilli, allowReactions: true,
        };
      } else if (action.output.type === 'grantArmor') {
        resolvedAction = { type: 'grantArmor', target: action.output.target, amountMilli: outputMilli };
      } else {
        resolvedAction = { type: 'heal', target: action.output.target, amountMilli: outputMilli };
      }
      const stats = this.actorById.get(candidate.ownerId)?.itemStats.get(candidate.listener.instanceId);
      if (!stats || !this.incrementStat(stats, 'conversionCount', 1, source) ||
          (action.source.type === 'ownerArmor' && !this.incrementStat(stats, 'conversionInputArmorMilli', inputValue, source)) ||
          (action.source.type === 'eventEffectiveHealing' && !this.incrementStat(stats, 'conversionInputHealingMilli', inputValue, source)) ||
          (action.source.type === 'opponentStatusStacks' && !this.incrementStat(stats, 'conversionInputStatusStacks', inputValue, source)) ||
          !this.incrementStat(stats, 'conversionOutputMilli', outputMilli, source)) {
        if (!this.failure) this.fail('INVALID_RUNTIME_STATE', 'A conversion listener had no item statistics entry.', source);
        return undefined;
      }
    } else if (!('target' in resolvedAction)) {
      this.fail('INVALID_RUNTIME_STATE', 'An R2B-only action was not resolved at its reaction boundary.', source);
      return undefined;
    }

    const target = this.resolveTarget(candidate.ownerId, resolvedAction.target);
    if (!target) {
      this.fail('INVALID_RUNTIME_STATE', 'A reaction action could not resolve its target.', source);
      return undefined;
    }
    const attackStyle = action.type === 'damage' && action.target === 'opponent' &&
      candidate.effect.trigger === 'onActivate' && candidate.fact.kind === 'activation'
      ? candidate.listener.attackStyle : undefined;
    return {
      actorId: candidate.ownerId,
      targetId: target,
      source,
      action: resolvedAction,
      phase: 'reaction',
      rootEventId: candidate.fact.rootEventId,
      parentEventId,
      randomKey: JSON.stringify([
        'r2b-reaction-action', this.spec.seed, candidate.fact.rootEventId,
        candidate.ownerId, candidate.listener.instanceId, candidate.effect.id, candidate.fact.eventId,
      ]),
      ...(attackStyle && { attackStyle }),
    };
  }

  private expireModifiers(): void {
    for (const actor of this.actors) {
      const expired = [...actor.modifiers.values()].filter(modifier => modifier.expiresAtMs <= this.timeMs)
        .sort((left, right) => compareStableIds(left.key, right.key));
      for (const modifier of expired) {
        if (!this.consumeWork(modifier.source)) return;
        actor.modifiers.delete(modifier.key);
        this.emit({
          phase: 'expiry', type: 'modifierExpired', source: modifier.source, targetCombatantId: actor.snapshot.combatantId,
          rootEventId: modifier.rootEventId, parentEventId: modifier.appliedEventId,
          data: { amountBps: modifier.amountBps, expiredAtMs: modifier.expiresAtMs },
        });
      }
    }
  }

  private regenerateStamina(): void {
    for (const actor of this.actors) {
      if (actor.nextRegenerationMs !== this.timeMs) continue;
      if (!this.consumeWork()) return;
      const rate = actor.snapshot.resolvedStats.staminaRegenerationPerSecondMilli;
      let gain = 0;
      if (actor.staminaMilli < actor.snapshot.resolvedStats.maxStaminaMilli) {
        const numerator = BigInt(rate) * BigInt(this.rules.regenerationTickMs) + actor.regenRemainder.value;
        const whole = numerator / 1_000n;
        actor.regenRemainder.value = numerator % 1_000n;
        const wholeNumber = safeNumber(whole);
        if (wholeNumber === undefined) {
          this.fail('ARITHMETIC_OVERFLOW', 'Stamina regeneration exceeded fixed-point representation.', { combatantId: actor.snapshot.combatantId });
          return;
        }
        gain = Math.min(wholeNumber, actor.snapshot.resolvedStats.maxStaminaMilli - actor.staminaMilli);
        if (gain < wholeNumber) actor.regenRemainder.value = 0n;
        actor.staminaMilli += gain;
      } else {
        actor.regenRemainder.value = 0n;
      }
      this.emit({
        phase: 'regeneration', type: 'regeneration', source: { combatantId: actor.snapshot.combatantId },
        targetCombatantId: actor.snapshot.combatantId,
        data: { amountMilli: gain, staminaMilli: actor.staminaMilli, nextAtMs: this.timeMs + this.rules.regenerationTickMs },
      });
      const manaMax = actor.snapshot.resolvedStats.maxManaMilli;
      if (actor.manaMilli !== undefined && manaMax !== undefined) {
        const manaRate = this.rules.manaRegenerationPerSecondMilli ?? 0;
        let manaGain = 0;
        if (actor.manaMilli < manaMax) {
          const numerator = BigInt(manaRate) * BigInt(this.rules.regenerationTickMs) + actor.manaRegenRemainder.value;
          const whole = numerator / 1_000n;
          actor.manaRegenRemainder.value = numerator % 1_000n;
          const wholeNumber = safeNumber(whole);
          if (wholeNumber === undefined) {
            this.fail('ARITHMETIC_OVERFLOW', 'Mana regeneration exceeded fixed-point representation.', { combatantId: actor.snapshot.combatantId });
            return;
          }
          manaGain = Math.min(wholeNumber, manaMax - actor.manaMilli);
          if (manaGain < wholeNumber) actor.manaRegenRemainder.value = 0n;
          actor.manaMilli += manaGain;
        } else {
          actor.manaRegenRemainder.value = 0n;
        }
        if (manaGain > 0) {
          this.emit({
            phase: 'regeneration', type: 'resourceChanged', source: { combatantId: actor.snapshot.combatantId },
            targetCombatantId: actor.snapshot.combatantId,
            data: { resource: 'mana', reason: 'regeneration', amountMilli: manaGain, manaMilli: actor.manaMilli, maxManaMilli: manaMax,
              nextAtMs: this.timeMs + this.rules.regenerationTickMs },
          });
        }
      }
      const next = this.safeTimeAdd(this.timeMs, this.rules.regenerationTickMs, { combatantId: actor.snapshot.combatantId });
      if (next === undefined) return;
      actor.nextRegenerationMs = next;
    }
  }

  private resolveActivationIntentions(
    accepted: AcceptedActivation[],
    pendingScheduleLogs: ScheduledEventLog[],
    actions: PendingAction[],
  ): void {
    const due: ItemTimer[] = [];
    for (const actor of this.actors) {
      const timers = this.timers.get(actor.snapshot.combatantId);
      if (!timers) continue;
      for (const timer of timers.values()) if (timer.dueAtMs === this.timeMs) due.push(timer);
    }
    due.sort((left, right) => compareStableIds(left.actorId, right.actorId) || compareStableIds(left.item.instanceId, right.item.instanceId));
    for (const timer of due) {
      if (!this.consumeWork(this.itemSource(timer.actorId, timer.item))) return;
      const actor = this.actorById.get(timer.actorId)!;
      const timers = this.timers.get(timer.actorId)!;
      timers.delete(timer.item.instanceId);
      const cost = timer.item.staminaCostMilli;
      if (actor.staminaMilli < cost) {
        const retryAtMs = this.safeTimeAdd(this.timeMs, this.rules.regenerationTickMs, this.itemSource(timer.actorId, timer.item));
        if (retryAtMs === undefined) return;
        timer.dueAtMs = retryAtMs;
        timers.set(timer.item.instanceId, timer);
        const failed = this.emit({
          phase: 'activation', type: 'activationRejected', source: this.itemSource(timer.actorId, timer.item),
          targetCombatantId: timer.actorId,
          data: { reason: 'insufficientStamina', requiredMilli: cost, availableMilli: actor.staminaMilli, retryAtMs },
        });
        if (failed) {
          const stats = actor.itemStats.get(timer.item.instanceId)!;
          if (!this.incrementStat(stats, 'failedActivationAttempts', 1, this.itemSource(timer.actorId, timer.item))) return;
          pendingScheduleLogs.push({ actorId: timer.actorId, item: timer.item, dueAtMs: retryAtMs, retry: true, parentEventId: failed.eventId });
        }
        continue;
      }
      actor.staminaMilli -= cost;
      const resource = this.emit({
        phase: 'activation', type: 'resourceChanged', source: this.itemSource(timer.actorId, timer.item), targetCombatantId: timer.actorId,
        data: { resource: 'stamina', reason: 'activationCost', amountMilli: -cost, staminaMilli: actor.staminaMilli },
      });
      const activation = this.emit({
        phase: 'activation', type: 'activation', source: this.itemSource(timer.actorId, timer.item), targetCombatantId: timer.actorId,
        parentEventId: resource?.eventId,
        data: { staminaCostMilli: cost, staminaMilli: actor.staminaMilli },
      });
      if (!activation) return;
      if (!this.incrementStat(actor.itemStats.get(timer.item.instanceId)!, 'acceptedActivations', 1, this.itemSource(timer.actorId, timer.item))) return;
      const ordinal = (actor.activationOrdinals.get(timer.item.instanceId) ?? 0) + 1;
      actor.activationOrdinals.set(timer.item.instanceId, ordinal);
      this.randomRootKeys.set(activation.eventId, JSON.stringify(['activation', timer.actorId, timer.item.instanceId, ordinal]));
      accepted.push({ actorId: timer.actorId, item: timer.item, activationEventId: activation.eventId });
      for (const effect of timer.item.effects.filter(entry => entry.trigger === 'onActivate')) {
        const pending = this.makeAction(timer.actorId, timer.item, effect, 'primary', activation.eventId, activation.eventId, ordinal);
        if (pending) actions.push(pending);
      }
    }
  }

  private collectBurnTicks(actions: PendingAction[]): void {
    const dueStatuses = this.actors.flatMap(actor => [...actor.statuses.values()]
      .filter((status): status is LegacyRuntimeStatus => status.version === 'legacy' && status.nextTickMs === this.timeMs))
      .sort((left, right) => compareStableIds(left.targetId, right.targetId) || compareStableIds(left.key, right.key));
    for (const status of dueStatuses) {
      if (!this.consumeWork(status.source)) return;
      const actor = this.actorById.get(status.targetId)!;
      const damage = this.safeMultiply(status.stacks, status.damagePerStackMilli, status.source);
      if (damage === undefined) return;
      const nextTickMs = this.safeTimeAdd(status.nextTickMs, status.tickIntervalMs, status.source);
      if (nextTickMs === undefined) return;
      const tick = this.emit({
        phase: 'primary', type: 'statusTick', source: status.source, targetCombatantId: status.targetId,
        parentEventId: status.appliedEventId,
        tags: ['status', 'burn'],
        data: { status: 'burn', stacksBefore: status.stacks, damageMilli: damage, nextTickMs, applicationRootEventId: status.rootEventId },
      });
      if (!tick) return;
      this.randomRootKeys.set(tick.eventId, JSON.stringify(['burn', sourceKey(status.source), status.targetId, this.timeMs]));
      const stats = this.itemStatsFor(status.source);
      if (stats && !this.incrementStat(stats, 'statusTicks', 1, status.source)) return;
      const stacks = status.stacks - 1;
      if (stacks <= 0 || nextTickMs > status.expiresAtMs) {
        actor.statuses.delete(status.key);
        this.emit({
          phase: 'primary', type: 'statusExpired', source: status.source, targetCombatantId: status.targetId,
          parentEventId: tick.eventId,
          data: { status: 'burn', expiredAtMs: this.timeMs, reason: stacks <= 0 ? 'stacksDepleted' : 'durationEnded' },
        });
      } else {
        actor.statuses.set(status.key, { ...status, stacks, nextTickMs });
      }
      const damageAction: Extract<CombatAction, { type: 'damage' }> = {
        type: 'damage', target: 'opponent', damageType: 'magic', amountMilli: damage, allowReactions: true,
      };
      actions.push({
        actorId: this.sourceActorId(status.source), targetId: status.targetId, source: status.source, action: damageAction,
        phase: 'primary', rootEventId: tick.eventId, parentEventId: tick.eventId,
        randomKey: sourceKey(status.source) + ':burn:' + this.timeMs,
      });
    }
  }

  private collectWrath(actions: PendingAction[]): void {
    if (this.nextWrathMs !== this.timeMs) return;
    this.wrathTickNumber++;
    const increase = this.safeMultiply(this.wrathTickNumber - 1, this.rules.wrathDamageIncreaseMilli, SYSTEM_WRATH);
    if (increase === undefined) return;
    const damage = this.safeAdd(this.rules.wrathBaseDamageMilli, increase, SYSTEM_WRATH);
    if (damage === undefined) return;
    const tick = this.emit({
      phase: 'primary', type: 'wrathTick', source: SYSTEM_WRATH, tags: ['system', 'no-reactions', 'true-damage'],
      data: { tick: this.wrathTickNumber, damageMilli: damage },
    });
    if (!tick) return;
    this.randomRootKeys.set(tick.eventId, JSON.stringify(['wrath', this.wrathTickNumber]));
    for (const actor of this.actors) {
      const action: Extract<CombatAction, { type: 'damage' }> = {
        type: 'damage', target: 'self', damageType: 'true', amountMilli: damage, allowReactions: false,
      };
      actions.push({
        actorId: actor.snapshot.combatantId, targetId: actor.snapshot.combatantId, source: SYSTEM_WRATH,
        action, phase: 'primary', rootEventId: tick.eventId, parentEventId: tick.eventId,
        randomKey: 'wrath:' + this.wrathTickNumber + ':' + actor.snapshot.combatantId,
      });
    }
    const next = this.safeTimeAdd(this.timeMs, this.rules.wrathIntervalMs, SYSTEM_WRATH);
    if (next === undefined) return;
    this.nextWrathMs = next <= this.rules.maxBattleDurationMs ? next : undefined;
  }

  private resolveMinotaurAtCurrentTime(): void {
    const rules = this.rules.minotaurIntervention;
    if (!rules) return;
    if (this.nextMinotaurWarningMs === this.timeMs) {
      if (!this.consumeWork(SYSTEM_MINOTAUR)) return;
      const warning = this.emit({
        phase: 'primary', type: 'minotaurWarning', source: SYSTEM_MINOTAUR, tags: ['system', 'environmental'],
        data: { appearsAtMs: rules.interventionStartMs, warningLeadMs: rules.warningLeadMs },
      });
      if (!warning) return;
      this.minotaurWarningEventId = warning.eventId;
      this.nextMinotaurWarningMs = undefined;
    }
    if (this.nextMinotaurAppearsMs === this.timeMs) {
      if (!this.consumeWork(SYSTEM_MINOTAUR)) return;
      const appears = this.emit({
        phase: 'primary', type: 'minotaurAppears', source: SYSTEM_MINOTAUR,
        ...(this.minotaurWarningEventId && { rootEventId: this.minotaurWarningEventId, parentEventId: this.minotaurWarningEventId }),
        tags: ['system', 'environmental'],
        data: { firstPulseMs: rules.interventionStartMs },
      });
      if (!appears) return;
      this.nextMinotaurAppearsMs = undefined;
    }
    if (this.nextMinotaurPulseMs !== this.timeMs) return;

    const pulseNumber = this.minotaurPulseNumber + 1;
    const hardStop = this.timeMs === rules.hardStopMs;
    let damageMilli: number;
    if (hardStop) {
      damageMilli = Math.max(this.rules.maxHpMilli, ...this.actors.map(actor => actor.snapshot.resolvedStats.maxHpMilli));
    } else {
      const increase = this.safeMultiply(pulseNumber - 1, rules.pulseDamageIncreaseMilli, SYSTEM_MINOTAUR);
      if (increase === undefined) return;
      const damage = this.safeAdd(rules.basePulseDamageMilli, increase, SYSTEM_MINOTAUR);
      if (damage === undefined) return;
      damageMilli = damage;
    }
    if (!this.consumeWorkUnits(this.actors.length + 1, SYSTEM_MINOTAUR)) return;
    const pulse = this.emit({
      phase: 'primary', type: 'minotaurPulse', source: SYSTEM_MINOTAUR,
      ...(this.minotaurWarningEventId && { rootEventId: this.minotaurWarningEventId, parentEventId: this.minotaurWarningEventId }),
      tags: ['system', 'environmental', 'no-reactions', 'true-damage'],
      data: { pulse: pulseNumber, damageMilli, hardStop },
    });
    if (!pulse) return;

    this.minotaurPulseNumber = pulseNumber;
    const equalRuleDamage = this.actors.map(actor => {
      const beforeHpMilli = actor.hpMilli;
      const effectiveHpDamageMilli = Math.min(beforeHpMilli, damageMilli);
      return {
        actor,
        effectiveHpDamageMilli,
        nextHpMilli: Math.max(0, beforeHpMilli - damageMilli),
        overkillMilli: damageMilli - effectiveHpDamageMilli,
      };
    });
    for (const change of equalRuleDamage) change.actor.hpMilli = change.nextHpMilli;
    for (const { actor, effectiveHpDamageMilli, nextHpMilli, overkillMilli } of equalRuleDamage) {
      const hit = this.emit({
        phase: 'primary', type: 'damage', source: SYSTEM_MINOTAUR, targetCombatantId: actor.snapshot.combatantId,
        rootEventId: pulse.eventId, parentEventId: pulse.eventId,
        tags: ['true', 'environmental', 'no-reactions'],
        data: {
          damageType: 'true', rawAmountMilli: damageMilli, armorAbsorbedMilli: 0,
          hpPressureMilli: damageMilli, effectiveHpDamageMilli, overkillMilli,
          hpAfterBatchMilli: nextHpMilli, allowReactions: false, minotaurPulse: pulseNumber, hardStop,
        },
      });
      if (!hit) return;
    }
    if (hardStop) this.nextMinotaurPulseMs = undefined;
    else {
      const next = this.safeTimeAdd(this.timeMs, rules.pulseIntervalMs, SYSTEM_MINOTAUR);
      if (next === undefined) return;
      this.nextMinotaurPulseMs = next <= rules.hardStopMs ? next : undefined;
    }
  }

  private applyActions(actions: readonly PendingAction[], phase: 'primary' | 'reaction'): DamageEventRef[] {
    const ordered = [...actions].sort(comparePending);
    const damageIntents: DamageIntent[] = [];
    const healIntents: HealIntent[] = [];
    for (const pending of ordered) {
      if (this.failure) return [];
      if (!this.consumeWork(pending.source)) return [];
      const action = pending.action;
      switch (action.type) {
        case 'damage': {
          const baseAmount = this.resolveDamageAmount(action, pending.randomKey, pending.source);
          if (baseAmount === undefined) return [];
          const critical = this.applyCriticalHit(pending, baseAmount);
          if (!critical) return [];
          damageIntents.push({ ...pending, action, ...critical, phase });
          break;
        }
        case 'heal':
          healIntents.push({ ...pending, action, phase });
          break;
        case 'grantArmor':
          this.applyArmor(pending, action.amountMilli, phase);
          break;
        case 'applyStatus':
          if ('damagePerStackMilli' in action) this.applyBurn(pending, action, phase);
          else if (this.isR2B) this.applyR2BStatus(pending, action, phase);
          else this.fail('INVALID_RUNTIME_STATE', 'An R2B status action reached a legacy ruleset.', pending.source);
          break;
        case 'modifyStat':
          this.applyModifier(pending, action, phase);
          break;
        case 'gainResource':
          this.applyResourceGain(pending, action.amountMilli, phase);
          break;
        case 'removeStatus':
          if (this.isR2B) this.applyR2BStatusRemoval(pending, action, phase);
          else this.fail('INVALID_RUNTIME_STATE', 'A status removal action reached a legacy ruleset.', pending.source);
          break;
        case 'convertStat':
        case 'triggerItem':
          this.fail('INVALID_RUNTIME_STATE', 'A deferred R2B action was not resolved at its reaction boundary.', pending.source);
          break;
      }
    }
    if (this.failure) return [];
    return this.resolveDamageAndHealing(damageIntents, healIntents, phase);
  }

  private resolveDamageAndHealing(
    damageIntents: readonly DamageIntent[], healIntents: readonly HealIntent[], phase: 'primary' | 'reaction',
  ): DamageEventRef[] {
    const byTargetDamage = new Map<string, DamageResolutionEntry[]>();
    const byTargetHeal = new Map<string, HealResolutionEntry[]>();
    for (const intent of damageIntents) {
      const list = byTargetDamage.get(intent.targetId) ?? [];
      list.push({ intent, armorAbsorbedMilli: 0, hpPressureMilli: intent.amountMilli, effectiveHpDamageMilli: 0, overkillMilli: 0 });
      byTargetDamage.set(intent.targetId, list);
    }
    for (const intent of healIntents) {
      const list = byTargetHeal.get(intent.targetId) ?? [];
      list.push({ intent, effectiveHealingMilli: 0, overhealMilli: 0 });
      byTargetHeal.set(intent.targetId, list);
    }
    const targetIds = [...new Set([...byTargetDamage.keys(), ...byTargetHeal.keys()])].sort(compareStableIds);
    const emitted: DamageEventRef[] = [];
    for (const targetId of targetIds) {
      const actor = this.actorById.get(targetId);
      if (!actor) {
        this.fail('INVALID_RUNTIME_STATE', 'An effect targeted a missing combatant.');
        return [];
      }
      const hits = (byTargetDamage.get(targetId) ?? []).sort((left, right) => comparePending(left.intent, right.intent));
      const heals = (byTargetHeal.get(targetId) ?? []).sort((left, right) => comparePending(left.intent, right.intent));
      const armorBefore = actor.armorMilli;
      const physical = hits.filter(entry => entry.intent.action.damageType === 'physical');
      const physicalTotal = this.safeSum(physical.map(entry => entry.intent.amountMilli), physical[0]?.intent.source);
      if (physicalTotal === undefined) return [];
      const absorbed = Math.min(armorBefore, physicalTotal);
      const absorption = allocateProportionally(absorbed, physical.map(entry => entry.intent.amountMilli));
      physical.forEach((entry, index) => {
        entry.armorAbsorbedMilli = absorption[index];
        entry.hpPressureMilli = entry.intent.amountMilli - entry.armorAbsorbedMilli;
      });
      actor.armorMilli -= absorbed;

      const pressure = this.safeSum(hits.map(entry => entry.hpPressureMilli), hits[0]?.intent.source);
      const healing = this.safeSum(heals.map(entry => entry.intent.action.amountMilli), heals[0]?.intent.source);
      if (pressure === undefined || healing === undefined) return [];
      const capacitySource = hits[0]?.intent.source ?? heals[0]?.intent.source;
      const healCapacity = this.safeAdd(actor.snapshot.resolvedStats.maxHpMilli - actor.hpMilli, pressure, capacitySource);
      if (healCapacity === undefined) return [];
      const effectiveHealing = Math.min(healing, healCapacity);
      const hpDamageCapacity = this.safeAdd(actor.hpMilli, effectiveHealing, capacitySource);
      if (hpDamageCapacity === undefined) return [];
      const effectiveDamage = Math.min(pressure, hpDamageCapacity);
      const damageShares = allocateProportionally(effectiveDamage, hits.map(entry => entry.hpPressureMilli));
      const healShares = allocateProportionally(effectiveHealing, heals.map(entry => entry.intent.action.amountMilli));
      hits.forEach((entry, index) => {
        entry.effectiveHpDamageMilli = damageShares[index];
        entry.overkillMilli = entry.hpPressureMilli - entry.effectiveHpDamageMilli;
      });
      heals.forEach((entry, index) => {
        entry.effectiveHealingMilli = healShares[index];
        entry.overhealMilli = entry.intent.action.amountMilli - entry.effectiveHealingMilli;
      });
      const netLoss = BigInt(pressure) - BigInt(healing);
      const resultingHp = BigInt(actor.hpMilli) - netLoss;
      actor.hpMilli = Number(resultingHp < 0n ? 0n : resultingHp > BigInt(actor.snapshot.resolvedStats.maxHpMilli)
        ? BigInt(actor.snapshot.resolvedStats.maxHpMilli) : resultingHp);

      for (const hit of hits) {
        const event = this.emit({
          phase, type: 'damage', source: hit.intent.source, targetCombatantId: targetId,
          rootEventId: hit.intent.rootEventId, parentEventId: hit.intent.parentEventId,
          tags: [hit.intent.action.damageType, ...(hit.intent.attackStyle ? [hit.intent.attackStyle] : []),
            ...(hit.intent.criticalHit ? ['critical'] : []), ...(hit.intent.action.allowReactions === false ? ['no-reactions'] : [])],
          data: {
            damageType: hit.intent.action.damageType,
            rawAmountMilli: hit.intent.amountMilli,
            armorAbsorbedMilli: hit.armorAbsorbedMilli,
            hpPressureMilli: hit.hpPressureMilli,
            effectiveHpDamageMilli: hit.effectiveHpDamageMilli,
            overkillMilli: hit.overkillMilli,
            hpAfterBatchMilli: actor.hpMilli,
            allowReactions: hit.intent.action.allowReactions !== false && !('systemId' in hit.intent.source),
            ...(hit.intent.attackStyle && {
              attackStyle: hit.intent.attackStyle,
              criticalHit: hit.intent.criticalHit === true,
              criticalChanceBps: hit.intent.criticalChanceBps ?? 0,
              ...(hit.intent.criticalHit && {
                criticalMultiplierBps: hit.intent.criticalMultiplierBps ?? 0,
                criticalDamageBonusMilli: hit.intent.criticalDamageBonusMilli ?? 0,
              }),
            }),
          },
        });
        if (event) emitted.push({
          event,
          source: hit.intent.source,
          targetId,
          allowReactions: hit.intent.action.allowReactions !== false && !('systemId' in hit.intent.source),
        });
        const stats = this.itemStatsFor(hit.intent.source);
        if (stats && (!this.incrementStat(stats, 'rawDamageMilli', hit.intent.amountMilli, hit.intent.source) ||
            !this.incrementStat(stats, 'armorAbsorbedMilli', hit.armorAbsorbedMilli, hit.intent.source) ||
            !this.incrementStat(stats, 'effectiveHpDamageMilli', hit.effectiveHpDamageMilli, hit.intent.source) ||
            !this.incrementStat(stats, 'overkillMilli', hit.overkillMilli, hit.intent.source))) return [];
      }
      for (const heal of heals) {
        this.emit({
          phase, type: 'healing', source: heal.intent.source, targetCombatantId: targetId,
          rootEventId: heal.intent.rootEventId, parentEventId: heal.intent.parentEventId,
          tags: ['healing'],
          data: {
            rawHealingMilli: heal.intent.action.amountMilli,
            effectiveHealingMilli: heal.effectiveHealingMilli,
            overhealMilli: heal.overhealMilli,
            hpAfterBatchMilli: actor.hpMilli,
          },
        });
        const stats = this.itemStatsFor(heal.intent.source);
        if (stats && (!this.incrementStat(stats, 'rawHealingMilli', heal.intent.action.amountMilli, heal.intent.source) ||
            !this.incrementStat(stats, 'effectiveHealingMilli', heal.effectiveHealingMilli, heal.intent.source) ||
            !this.incrementStat(stats, 'overhealMilli', heal.overhealMilli, heal.intent.source))) return [];
      }
    }
    return emitted;
  }

  private processReactionWaves(initialDamage: readonly DamageEventRef[]): void {
    let pendingDamage = [...initialDamage];
    while (pendingDamage.length > 0 && !this.failure) {
      const candidates = this.findReactionCandidates(pendingDamage);
      if (this.failure) return;
      const actions: PendingAction[] = [];
      for (const candidate of candidates) {
        const { damage, listener, ownerId, effect } = candidate;
        const reactionCount = (this.rootReactionWork.get(damage.event.rootEventId) ?? 0) + 1;
        this.rootReactionWork.set(damage.event.rootEventId, reactionCount);
        if (reactionCount > this.rules.maxReactionsPerRoot) {
          this.fail('REACTION_BUDGET_EXCEEDED', 'Reaction work budget exceeded for causal root ' + damage.event.rootEventId + '.', this.itemSource(ownerId, listener, effect.id));
          return;
        }
        if (!this.consumeWork(this.itemSource(ownerId, listener, effect.id))) return;
        const fired = this.reactionListenersFired.get(damage.event.rootEventId) ?? new Set<string>();
        this.reactionListenersFired.set(damage.event.rootEventId, fired);
        if (fired.has(candidate.listenerKey)) {
          this.emit({
            phase: 'reaction', type: 'reactionSuppressed', source: this.itemSource(ownerId, listener, effect.id),
            targetCombatantId: damage.targetId, rootEventId: damage.event.rootEventId, parentEventId: damage.event.eventId,
            tags: ['reaction', 'deduplicated'],
            data: { listenerKey: candidate.listenerKey, reason: 'listenerAlreadyFiredForRoot' },
          });
          continue;
        }
        fired.add(candidate.listenerKey);
        const actor = this.actorById.get(ownerId)!;
        const stats = actor.itemStats.get(listener.instanceId)!;
        if (!this.incrementStat(stats, 'reactions', 1, this.itemSource(ownerId, listener, effect.id))) return;
        const pending = this.makeAction(
          ownerId, listener, effect, 'reaction', damage.event.rootEventId, damage.event.eventId,
          undefined, JSON.stringify(['reaction', this.randomRootKeys.get(damage.event.rootEventId) ?? sourceKey(damage.source),
            ownerId, listener.instanceId, effect.id]),
        );
        if (pending) actions.push(pending);
      }
      if (this.failure || actions.length === 0) return;
      pendingDamage = this.applyActions(actions.sort(comparePending), 'reaction');
    }
  }

  private findReactionCandidates(damageEvents: readonly DamageEventRef[]): ReactionCandidate[] {
    const candidates: ReactionCandidate[] = [];
    const orderedDamage = [...damageEvents].filter(entry => entry.allowReactions &&
      typeof entry.event.data.rawAmountMilli === 'number' && entry.event.data.rawAmountMilli > 0)
      .sort((left, right) => compareStableIds(left.event.rootEventId, right.event.rootEventId) ||
        compareSource(left.source, right.source) || compareStableIds(left.targetId, right.targetId) || compareStableIds(left.event.eventId, right.event.eventId));
    for (const damage of orderedDamage) {
      if (!this.consumeWork(damage.source)) return [];
      if (!('systemId' in damage.source) && damage.source.itemInstanceId) {
        const sourceActor = this.actorById.get(damage.source.combatantId);
        const sourceItem = sourceActor?.itemById.get(damage.source.itemInstanceId);
        for (const effect of sourceItem?.effects.filter(itemEffect => itemEffect.trigger === 'onOwnHit') ?? []) {
          candidates.push({
            listener: sourceItem!, ownerId: sourceActor!.snapshot.combatantId, effect, damage,
            listenerKey: sourceKey(this.itemSource(sourceActor!.snapshot.combatantId, sourceItem!, effect.id)),
          });
        }
      }
      const target = this.actorById.get(damage.targetId)!;
      for (const item of [...target.itemById.values()].sort((left, right) => compareStableIds(left.instanceId, right.instanceId))) {
        for (const effect of item.effects.filter(itemEffect => itemEffect.trigger === 'onDamageTaken')) {
          candidates.push({
            listener: item, ownerId: target.snapshot.combatantId, effect, damage,
            listenerKey: sourceKey(this.itemSource(target.snapshot.combatantId, item, effect.id)),
          });
        }
      }
    }
    return candidates.sort((left, right) =>
      compareStableIds(left.damage.event.rootEventId, right.damage.event.rootEventId) ||
      compareStableIds(left.ownerId, right.ownerId) || compareStableIds(left.listener.instanceId, right.listener.instanceId) ||
      compareStableIds(left.effect.id, right.effect.id) || compareStableIds(left.damage.event.eventId, right.damage.event.eventId));
  }

  private makeAction(
    actorId: string,
    item: ResolvedBattleItem,
    effect: BattleEffect,
    phase: 'primary' | 'reaction',
    rootEventId: string,
    parentEventId: string,
    activationOrdinal?: number,
    randomScope?: string,
  ): PendingAction | undefined {
    if (!('target' in effect.action)) {
      this.fail('INVALID_RUNTIME_STATE', 'An R2B-only action reached the legacy effect path.', this.itemSource(actorId, item, effect.id));
      return undefined;
    }
    const target = this.resolveTarget(actorId, effect.action.target);
    if (!target) {
      this.fail('INVALID_RUNTIME_STATE', 'Battle action could not resolve its target.', this.itemSource(actorId, item, effect.id));
      return undefined;
    }
    const randomKey = randomScope ?? (activationOrdinal === undefined
      ? JSON.stringify(['reaction', this.randomRootKeys.get(rootEventId) ?? rootEventId, actorId, item.instanceId, effect.id])
      : JSON.stringify(['activation', actorId, item.instanceId, effect.id, activationOrdinal]));
    return {
      actorId, targetId: target, source: this.itemSource(actorId, item, effect.id), action: effect.action,
      phase, rootEventId, parentEventId, randomKey,
    };
  }

  private resolveDamageAmount(
    action: Extract<CombatAction, { type: 'damage' }>, randomKey: string, source: EventSource,
  ): number | undefined {
    if ('amountMilli' in action) return action.amountMilli;
    const amount = keyedRandomInclusive(this.spec.seed, randomKey, action.minAmountMilli, action.maxAmountMilli);
    if (!Number.isSafeInteger(amount) || amount < 0) {
      this.fail('ARITHMETIC_OVERFLOW', 'Seeded damage roll exceeded fixed-point representation.', source);
      return undefined;
    }
    return amount;
  }

  private applyCriticalHit(
    pending: PendingAction, baseAmountMilli: number,
  ): Pick<DamageIntent, 'amountMilli'|'criticalChanceBps'|'criticalHit'|'criticalMultiplierBps'|'criticalDamageBonusMilli'> | undefined {
    const rules = this.rules.criticalStrikes;
    // DEX critical chance is a ranged-attack rule in this Expedition pass.
    // Explicit melee and spell hits remain direct damage, but do not roll crits.
    if (!rules || pending.attackStyle !== 'ranged') return { amountMilli: baseAmountMilli };
    const actor = this.actorById.get(pending.actorId);
    if (!actor) {
      this.fail('INVALID_RUNTIME_STATE', 'A typed attack has no source combatant.', pending.source);
      return undefined;
    }
    const chanceBps = Math.min(rules.maximumChanceBps, actor.snapshot.baseStats.criticalChanceBps ?? 0);
    if (baseAmountMilli <= 0 || chanceBps <= 0) return { amountMilli: baseAmountMilli, criticalChanceBps: chanceBps, criticalHit: false };
    const rootKey = this.randomRootKeys.get(pending.rootEventId) ?? pending.rootEventId;
    const itemId = 'itemInstanceId' in pending.source ? pending.source.itemInstanceId ?? '' : '';
    const effectId = 'effectId' in pending.source ? pending.source.effectId ?? '' : '';
    const criticalKey = JSON.stringify(['expedition-critical-hit', rootKey, pending.actorId, itemId, effectId]);
    const rollBps = keyedRandomInclusive(this.spec.seed, criticalKey, 0, BASIS_POINT_SCALE - 1);
    if (rollBps >= chanceBps) return { amountMilli: baseAmountMilli, criticalChanceBps: chanceBps, criticalHit: false };
    const criticalDamageBonusMilli = actor.snapshot.baseStats.criticalDamageBonusMilli ?? 0;
    const amplified = (BigInt(baseAmountMilli) * BigInt(rules.baseDamageMultiplierBps)) / BigInt(BASIS_POINT_SCALE) + BigInt(criticalDamageBonusMilli);
    if (amplified > BigInt(Number.MAX_SAFE_INTEGER)) {
      this.fail('ARITHMETIC_OVERFLOW', 'Critical damage exceeded the safe fixed-point range.', pending.source);
      return undefined;
    }
    return {
      amountMilli: Number(amplified), criticalChanceBps: chanceBps, criticalHit: true,
      criticalMultiplierBps: rules.baseDamageMultiplierBps, criticalDamageBonusMilli,
    };
  }

  private applyArmor(pending: PendingAction, amountMilli: number, phase: 'primary' | 'reaction'): void {
    const actor = this.actorById.get(pending.targetId)!;
    const total = this.safeAdd(actor.armorMilli, amountMilli, pending.source);
    if (total === undefined) return;
    actor.armorMilli = total;
    this.emit({
      phase, type: 'armorGained', source: pending.source, targetCombatantId: actor.snapshot.combatantId,
      rootEventId: pending.rootEventId, parentEventId: pending.parentEventId, tags: ['armor'],
      data: { amountMilli, armorMilli: actor.armorMilli },
    });
    const stats = this.itemStatsFor(pending.source);
    if (stats) this.incrementStat(stats, 'armorGeneratedMilli', amountMilli, pending.source);
  }

  private applyResourceGain(pending: PendingAction, amountMilli: number, phase: 'primary' | 'reaction'): void {
    const actor = this.actorById.get(pending.targetId)!;
    const before = actor.staminaMilli;
    const raw = this.safeAdd(before, amountMilli, pending.source);
    if (raw === undefined) return;
    actor.staminaMilli = Math.min(raw, actor.snapshot.resolvedStats.maxStaminaMilli);
    this.emit({
      phase, type: 'resourceChanged', source: pending.source, targetCombatantId: actor.snapshot.combatantId,
      rootEventId: pending.rootEventId, parentEventId: pending.parentEventId,
      data: { resource: 'stamina', reason: 'itemGain', amountMilli: actor.staminaMilli - before, staminaMilli: actor.staminaMilli, wastedMilli: raw - actor.staminaMilli },
    });
  }

  private applyBurn(
    pending: PendingAction,
    action: LegacyApplyStatusAction,
    phase: 'primary' | 'reaction',
  ): void {
    const target = this.actorById.get(pending.targetId)!;
    const key = sourceKey(pending.source) + ':' + target.snapshot.combatantId + ':burn';
    const expiresAtMs = this.safeTimeAdd(this.timeMs, action.durationMs, pending.source);
    if (expiresAtMs === undefined) return;
    const old = target.statuses.get(key);
    if (old && old.version !== 'legacy') {
      this.fail('INVALID_RUNTIME_STATE', 'Legacy Burn state collided with an R2B status ledger entry.', pending.source);
      return;
    }
    const stacks = this.safeAdd(old?.stacks ?? 0, action.stacks, pending.source);
    if (stacks === undefined) return;
    const expiry = Math.max(old?.expiresAtMs ?? 0, expiresAtMs);
    const applied = this.emit({
      phase, type: 'statusApplied', source: pending.source, targetCombatantId: target.snapshot.combatantId,
      rootEventId: pending.rootEventId, parentEventId: pending.parentEventId, tags: ['status', 'burn'],
      data: {
        status: 'burn', stacksAdded: action.stacks, stacksTotal: stacks, damagePerStackMilli: action.damagePerStackMilli,
        tickIntervalMs: action.tickIntervalMs, expiresAtMs: expiry, refresh: old !== undefined,
      },
    });
    if (!applied) return;
    const firstTickMs = old?.nextTickMs ?? this.safeTimeAdd(this.timeMs, action.tickIntervalMs, pending.source);
    if (firstTickMs === undefined) return;
    target.statuses.set(key, {
      version: 'legacy',
      status: 'burn',
      key,
      targetId: target.snapshot.combatantId,
      source: pending.source,
      stacks,
      damagePerStackMilli: action.damagePerStackMilli,
      tickIntervalMs: action.tickIntervalMs,
      nextTickMs: firstTickMs,
      expiresAtMs: expiry,
      rootEventId: old?.rootEventId ?? pending.rootEventId,
      appliedEventId: applied.eventId,
    });
  }

  private applyR2BStatus(
    pending: PendingAction,
    action: Extract<R2BCombatAction, { type: 'applyStatus' }>,
    phase: 'primary' | 'reaction',
  ): void {
    const target = this.actorById.get(pending.targetId);
    const definition = this.statusDefinition(action.status);
    if (!target || !definition || !Number.isSafeInteger(action.stacks) || action.stacks <= 0) {
      this.fail('INVALID_RUNTIME_STATE', 'R2B status action has no valid target, profile, or positive stack amount.', pending.source);
      return;
    }
    const sourceCharacters = 'systemId' in pending.source
      ? pending.source.systemId.length
      : pending.source.combatantId.length + (pending.source.itemInstanceId?.length ?? 0) + (pending.source.effectId?.length ?? 0);
    const statusIdentityWork = 2 * (target.snapshot.combatantId.length + action.status.length + sourceCharacters) + 16;
    if (!this.consumeWorkUnits(statusIdentityWork, pending.source)) return;
    const key = JSON.stringify(['r2b-status', target.snapshot.combatantId, action.status, sourceKey(pending.source)]);
    const expiresAtMs = this.safeTimeAdd(this.timeMs, definition.durationMs, pending.source);
    if (expiresAtMs === undefined) return;
    const old = target.statuses.get(key);
    if (old && old.version !== 'r2b') {
      this.fail('INVALID_RUNTIME_STATE', 'R2B status state collided with a legacy status entry.', pending.source);
      return;
    }
    const stacks = this.safeAdd(old?.stacks ?? 0, action.stacks, pending.source);
    if (stacks === undefined) return;
    let firstTickMs: number | undefined;
    if (definition.behavior === 'periodicDamage' || definition.behavior === 'periodicHeal') {
      firstTickMs = old?.nextTickMs ?? this.safeTimeAdd(this.timeMs, definition.tickIntervalMs, pending.source);
      if (firstTickMs === undefined) return;
    }
    const applied = this.emit({
      phase, type: 'statusApplied', source: pending.source, targetCombatantId: target.snapshot.combatantId,
      rootEventId: pending.rootEventId, parentEventId: pending.parentEventId, tags: ['status', action.status],
      data: {
        status: action.status,
        stacksAdded: action.stacks,
        stacksTotal: stacks,
        expiresAtMs,
        ...(firstTickMs !== undefined && { nextTickMs: firstTickMs }),
        refresh: old !== undefined,
      },
    });
    if (!applied) return;
    target.statuses.set(key, {
      version: 'r2b',
      status: action.status,
      key,
      targetId: target.snapshot.combatantId,
      source: pending.source,
      stacks,
      expiresAtMs,
      ...(firstTickMs !== undefined && { nextTickMs: firstTickMs }),
      rootEventId: old?.rootEventId ?? pending.rootEventId,
      appliedEventId: applied.eventId,
    });
    const stats = this.itemStatsFor(pending.source);
    if (stats) this.incrementStat(stats, 'statusStacksAdded', action.stacks, pending.source);
  }

  private applyR2BStatusRemoval(
    pending: PendingAction,
    action: Extract<R2BCombatAction, { type: 'removeStatus' }>,
    phase: 'primary' | 'reaction',
  ): void {
    const target = this.actorById.get(pending.targetId);
    if (!target) {
      this.fail('INVALID_RUNTIME_STATE', 'Status removal targeted a missing combatant.', pending.source);
      return;
    }
    let remaining = action.stacks === 'all' ? undefined : BigInt(action.stacks);
    if (!this.consumeWorkUnits(target.statuses.size, pending.source)) return;
    const matches = [...target.statuses.values()]
      .filter((status): status is R2BRuntimeStatus => status.version === 'r2b' && status.status === action.status);
    if (!this.chargeStableStatusSort(matches, pending.source)) return;
    matches.sort((left, right) => compareStableIds(left.key, right.key));
    for (const status of matches) {
      if (!this.consumeWork(pending.source)) return;
      if (!this.consumeWorkUnits(status.key.length + sourceKey(status.source).length, pending.source)) return;
      if (remaining === 0n) break;
      const removed = remaining === undefined || remaining > BigInt(status.stacks)
        ? status.stacks
        : Number(remaining);
      if (removed <= 0) continue;
      const after = status.stacks - removed;
      const removedEvent = this.emit({
        phase, type: 'statusRemoved', source: pending.source, targetCombatantId: target.snapshot.combatantId,
        rootEventId: pending.rootEventId, parentEventId: pending.parentEventId, tags: ['status', action.status],
        data: {
          status: action.status,
          sourceStatusIdentity: sourceKey(status.source),
          stacksBefore: status.stacks,
          stacksRemoved: removed,
          stacksAfter: after,
        },
      });
      if (!removedEvent) return;
      if (after === 0) target.statuses.delete(status.key);
      else target.statuses.set(status.key, { ...status, stacks: after });
      const stats = this.itemStatsFor(pending.source);
      if (stats && !this.incrementStat(stats, 'statusStacksRemoved', removed, pending.source)) return;
      if (remaining !== undefined) remaining -= BigInt(removed);
    }
  }

  private applyModifier(
    pending: PendingAction,
    action: Extract<CombatAction, { type: 'modifyStat' }>,
    phase: 'primary' | 'reaction',
  ): void {
    const target = this.actorById.get(pending.targetId)!;
    const key = sourceKey(pending.source);
    const expiresAtMs = this.safeTimeAdd(this.timeMs, action.durationMs, pending.source);
    if (expiresAtMs === undefined) return;
    const candidate: RuntimeModifier = {
      key, source: pending.source, amountBps: action.amountBps, expiresAtMs,
      rootEventId: pending.rootEventId, appliedEventId: pending.parentEventId,
    };
    const currentModifiers = [...target.modifiers.values()].filter(modifier => modifier.key !== key).map(modifier => modifier.amountBps);
    const totalRate = this.safeSum([target.snapshot.resolvedStats.activationRateBps, ...currentModifiers, action.amountBps], pending.source);
    if (totalRate === undefined) return;
    const usesSpatialSynergies = this.spec.rulesetVersion === R2A_RULESET_VERSION || this.isR2B;
    if (!usesSpatialSynergies && totalRate <= -BASIS_POINT_SCALE) {
      this.fail('INVALID_RUNTIME_STATE', 'Activation-rate modifiers produced a nonpositive cooldown denominator.', pending.source);
      return;
    }
    if (usesSpatialSynergies) {
      for (const item of target.itemById.values()) {
        if (item.cooldownMs === undefined) continue;
        const itemRate = this.safeSum([
          totalRate,
          item.synergyBonuses?.activationRateBps ?? 0,
        ], this.itemSource(target.snapshot.combatantId, item));
        if (itemRate === undefined) return;
        if (itemRate <= -BASIS_POINT_SCALE) {
          this.fail('INVALID_RUNTIME_STATE', 'Activation-rate modifiers produced a nonpositive item cooldown denominator.', this.itemSource(target.snapshot.combatantId, item));
          return;
        }
      }
    }
    const applied = this.emit({
      phase, type: 'modifierApplied', source: pending.source, targetCombatantId: target.snapshot.combatantId,
      rootEventId: pending.rootEventId, parentEventId: pending.parentEventId, tags: ['stat', 'activationRate'],
      data: { stat: 'activationRateBps', amountBps: action.amountBps, totalRateBps: totalRate, expiresAtMs, stacking: 'refresh' },
    });
    if (applied) target.modifiers.set(key, { ...candidate, appliedEventId: applied.eventId });
  }

  private resolveActivationRate(actor: RuntimeActor, source?: EventSource, itemLocalRateBps = 0): number | undefined {
    const rate = this.safeSum([
      actor.snapshot.resolvedStats.activationRateBps,
      ...[...actor.modifiers.values()].map(modifier => modifier.amountBps),
      itemLocalRateBps,
    ], source);
    if (rate === undefined) return undefined;
    if (this.spec.rulesetVersion !== R2A_RULESET_VERSION && !this.isR2B && rate <= -BASIS_POINT_SCALE) {
      this.fail('INVALID_RUNTIME_STATE', 'Activation-rate total produced a nonpositive cooldown denominator.', source);
      return undefined;
    }
    return rate;
  }

  private effectiveCooldown(actor: RuntimeActor, item: ResolvedBattleItem): number | undefined {
    if (item.cooldownMs === undefined) return undefined;
    const source = this.itemSource(actor.snapshot.combatantId, item);
    const rate = this.resolveActivationRate(actor, source);
    if (rate === undefined) return undefined;
    const cooldown = this.isR2B
      ? resolveEffectiveCooldownWithSlowMs(
          item.cooldownMs,
          rate,
          item.synergyBonuses?.activationRateBps ?? 0,
          this.totalChillSlowBps(actor),
          this.rules.minCooldownMs,
        )
      : resolveEffectiveCooldownMs(
          item.cooldownMs,
          rate,
          item.synergyBonuses?.activationRateBps ?? 0,
          this.rules.minCooldownMs,
        );
    if (!cooldown.ok) {
      this.fail(cooldown.code === 'ARITHMETIC_OVERFLOW' ? 'ARITHMETIC_OVERFLOW' : 'INVALID_RUNTIME_STATE', cooldown.diagnostic, source);
      return undefined;
    }
    return cooldown.value;
  }

  private checkTerminal(): void {
    if (this.failure || this.outcome) return;
    const dead = this.actors.filter(actor => actor.hpMilli <= 0);
    if (dead.length === 2) {
      if (!this.rules.minotaurIntervention) this.finish({ type: 'draw' });
      else this.finish(this.resolveMinotaurTiebreak());
    }
    else if (dead.length === 1) this.finish({ type: 'victory', winnerId: this.actors.find(actor => actor.hpMilli > 0)!.snapshot.combatantId });
  }

  private resolveMinotaurTiebreak(): Extract<BattleOutcome, { type: 'victory' }> {
    const [first, second] = this.actors;
    const firstHp = this.preBatchHpMilli.get(first.snapshot.combatantId) ?? first.hpMilli;
    const secondHp = this.preBatchHpMilli.get(second.snapshot.combatantId) ?? second.hpMilli;
    const relativeHealthComparison = BigInt(firstHp) * BigInt(second.snapshot.resolvedStats.maxHpMilli) -
      BigInt(secondHp) * BigInt(first.snapshot.resolvedStats.maxHpMilli);
    if (relativeHealthComparison !== 0n) {
      return {
        type: 'victory',
        winnerId: relativeHealthComparison > 0n ? first.snapshot.combatantId : second.snapshot.combatantId,
        reason: 'minotaur-relative-hp',
      };
    }
    const stableIds = [first.snapshot.combatantId, second.snapshot.combatantId].sort(compareStableIds) as [string, string];
    const selected = keyedRandomInclusive(this.spec.seed, JSON.stringify(['minotaur-simultaneous-ko', stableIds[0], stableIds[1]]), 0, 1);
    return { type: 'victory', winnerId: stableIds[selected], reason: 'minotaur-seed-tiebreak' };
  }

  private finish(outcome: BattleOutcome): void {
    if (this.outcome || this.failure) return;
    if (this.isR2B) {
      const finalStates = this.actors.map(actor => this.endState(actor))
        .sort((left, right) => compareStableIds(left.combatantId, right.combatantId));
      if (this.failure) return;
      this.r2bFinalStates = finalStates as [CombatantEndState, CombatantEndState];
    }
    this.outcome = outcome;
    this.emit({ phase: 'terminal', type: 'battleEnd', data: {
      outcome: outcome.type,
      ...(outcome.type === 'victory' && { winnerId: outcome.winnerId }),
      ...(outcome.type === 'victory' && outcome.reason && { reason: outcome.reason }),
      durationMs: this.timeMs,
    } });
  }

  private endState(actor: RuntimeActor): CombatantEndState {
    const statuses: ActiveStatusState[] = this.isR2B
      ? this.endR2BStatuses(actor)
      : [...actor.statuses.values()]
          .filter((status): status is LegacyRuntimeStatus => status.version === 'legacy')
          .sort((left, right) => compareStableIds(left.key, right.key))
          .map(status => ({
            status: 'burn' as const, source: status.source, stacks: status.stacks, nextTickMs: status.nextTickMs,
            ticksRemaining: Math.max(0, Math.floor((status.expiresAtMs - status.nextTickMs) / status.tickIntervalMs) + 1),
          }));
    const rate = this.resolveActivationRate(actor) ?? actor.snapshot.resolvedStats.activationRateBps;
    return {
      combatantId: actor.snapshot.combatantId,
      hpMilli: actor.hpMilli,
      maxHpMilli: actor.snapshot.resolvedStats.maxHpMilli,
      staminaMilli: actor.staminaMilli,
      maxStaminaMilli: actor.snapshot.resolvedStats.maxStaminaMilli,
      ...(actor.manaMilli !== undefined && actor.snapshot.resolvedStats.maxManaMilli !== undefined && {
        manaMilli: actor.manaMilli,
        maxManaMilli: actor.snapshot.resolvedStats.maxManaMilli,
      }),
      armorMilli: actor.armorMilli,
      activationRateBps: rate,
      statuses,
    };
  }

  private endR2BStatuses(actor: RuntimeActor): ActiveStatusState[] {
    if (this.failure) return [];
    const source: EventSource = { combatantId: actor.snapshot.combatantId };
    const ledgerSize = actor.statuses.size;
    // Charge map materialization and filtering before reading the ledger.
    if (!this.consumeWorkUnits(ledgerSize * 2, source)) return [];
    const statuses = [...actor.statuses.values()]
      .filter((status): status is R2BRuntimeStatus => status.version === 'r2b' && status.stacks > 0);
    if (!this.chargeStableStatusSort(statuses, source)) return [];
    if (!this.consumeWorkUnits(statuses.length, source)) return [];
    statuses.sort((left, right) => compareStableIds(left.key, right.key));
    return statuses.map(status => ({
      status: status.status,
      source: status.source,
      stacks: status.stacks,
      expiresAtMs: status.expiresAtMs,
      ...(status.nextTickMs !== undefined && { nextTickMs: status.nextTickMs }),
    }));
  }

  private emit(input: EventInput): BattleEvent | undefined {
    if (this.events.length >= this.rules.maxEventsPerBattle) {
      this.fail('EVENT_BUDGET_EXCEEDED', 'Battle event budget exceeded.', input.source);
      return undefined;
    }
    const eventId = 'event-' + String(this.nextEventSequence++).padStart(EVENT_WIDTH, '0');
    const event: BattleEvent = {
      eventId,
      timeMs: input.timeMs ?? this.timeMs,
      phase: input.phase,
      type: input.type,
      ...(input.source && { source: input.source }),
      ...(input.targetCombatantId && { targetCombatantId: input.targetCombatantId }),
      rootEventId: input.rootEventId ?? eventId,
      ...(input.parentEventId && { parentEventId: input.parentEventId }),
      tags: [...new Set(input.tags ?? [])].sort(compareStableIds),
      data: input.data ?? {},
    };
    this.events.push(event);
    return event;
  }

  private fail(code: SimulationErrorCode, diagnostic: string, source?: EventSource): void {
    if (!this.failure) this.failure = { code, diagnostic, ...(source && { source }) };
  }

  private consumeWork(source?: EventSource): boolean {
    return this.consumeWorkUnits(1, source);
  }

  private consumeWorkUnits(units: number, source?: EventSource): boolean {
    if (Number.isNaN(units) || units < 0) {
      this.fail('INVALID_RUNTIME_STATE', 'Deterministic scheduler work accounting received an invalid unit count.', source);
      return false;
    }
    if (units === 0) return true;
    if (!Number.isFinite(units) || units > this.rules.maxSchedulerWork - this.schedulerWork || !Number.isSafeInteger(units)) {
      this.schedulerWork = this.rules.maxSchedulerWork + 1;
      this.fail('SCHEDULER_BUDGET_EXCEEDED', 'Deterministic scheduler work budget exceeded.', source);
      return false;
    }
    this.schedulerWork += units;
    return true;
  }

  private safeAdd(left: number, right: number, source?: EventSource): number | undefined {
    const value = safeNumber(BigInt(left) + BigInt(right));
    if (value === undefined) this.fail('ARITHMETIC_OVERFLOW', 'Fixed-point addition exceeded safe integer representation.', source);
    return value;
  }

  private safeSum(values: readonly number[], source?: EventSource): number | undefined {
    let total = 0n;
    for (const value of values) total += BigInt(value);
    const result = safeNumber(total);
    if (result === undefined) this.fail('ARITHMETIC_OVERFLOW', 'Fixed-point accumulation exceeded safe integer representation.', source);
    return result;
  }

  private safeMultiply(left: number, right: number, source?: EventSource): number | undefined {
    const result = safeNumber(BigInt(left) * BigInt(right));
    if (result === undefined) this.fail('ARITHMETIC_OVERFLOW', 'Fixed-point multiplication exceeded safe integer representation.', source);
    return result;
  }

  private safeTimeAdd(time: number, delay: number, source?: EventSource): number | undefined {
    const result = this.safeAdd(time, delay, source);
    if (result !== undefined && result < 0) {
      this.fail('ARITHMETIC_OVERFLOW', 'Scheduled time became negative.', source);
      return undefined;
    }
    return result;
  }

  private incrementStat(
    stats: MutableItemStats,
    key: MutableItemStatKey,
    amount: number,
    source?: EventSource,
  ): boolean {
    const next = this.safeAdd(stats[key] ?? 0, amount, source);
    if (next === undefined) return false;
    stats[key] = next;
    return true;
  }

  private itemStatsFor(source: EventSource): MutableItemStats | undefined {
    return 'systemId' in source || !source.itemInstanceId ? undefined : this.actorById.get(source.combatantId)?.itemStats.get(source.itemInstanceId);
  }

  private resolveTarget(actorId: string, target: ActionTarget): string | undefined {
    if (target === 'self') return actorId;
    return this.actors.find(actor => actor.snapshot.combatantId !== actorId)?.snapshot.combatantId;
  }

  private sourceActorId(source: EventSource): string {
    return 'systemId' in source ? this.actors[0].snapshot.combatantId : source.combatantId;
  }

  private itemSource(combatantId: string, item: ResolvedBattleItem, effectId?: string): EventSource {
    return {
      combatantId,
      itemInstanceId: item.instanceId,
      definitionId: item.definitionId,
      ...(effectId && { effectId }),
    };
  }

  private setTimer(actorId: string, item: ResolvedBattleItem, dueAtMs: number): void {
    const timers = this.timers.get(actorId) ?? new Map<string, ItemTimer>();
    timers.set(item.instanceId, { actorId, item, dueAtMs });
    this.timers.set(actorId, timers);
  }
}

export function simulateBattle(input: unknown, content: ContentRegistry): BattleSimulationResult {
  const validated: ValidationResult<BattleSpec> = validateBattleSpec(input, content);
  if (!validated.ok) return { ok: false, code: validated.code, diagnostic: validated.diagnostic };
  try {
    return { ok: true, value: new BattleEngine(validated.value, content).run() };
  } catch (error) {
    const diagnostic = error instanceof Error ? error.message : 'Unexpected deterministic simulator failure.';
    const source: EventSource = Object.freeze({ systemId: 'simulator' });
    const fallback: BattleOutcome = { type: 'simulationError', code: 'INVALID_RUNTIME_STATE', diagnostic, source };
    const result: BattleResult = {
      outcome: fallback,
      durationMs: 0,
      finalStates: validated.value.combatants.map(snapshot => ({
        combatantId: snapshot.combatantId,
        hpMilli: snapshot.resolvedStats.startingHpMilli,
        maxHpMilli: snapshot.resolvedStats.maxHpMilli,
        staminaMilli: snapshot.resolvedStats.startingStaminaMilli,
        maxStaminaMilli: snapshot.resolvedStats.maxStaminaMilli,
        ...(snapshot.resolvedStats.startingManaMilli !== undefined && snapshot.resolvedStats.maxManaMilli !== undefined && {
          manaMilli: snapshot.resolvedStats.startingManaMilli,
          maxManaMilli: snapshot.resolvedStats.maxManaMilli,
        }),
        armorMilli: snapshot.resolvedStats.startingArmorMilli,
        activationRateBps: snapshot.resolvedStats.activationRateBps,
        statuses: [],
      })).sort((left, right) => compareStableIds(left.combatantId, right.combatantId)) as unknown as [CombatantEndState, CombatantEndState],
      itemStats: [],
      events: [],
    };
    return { ok: true, value: deepFreeze(result) };
  }
}

export function serializeBattleResult(result: BattleResult): string {
  return canonicalJson(result);
}
