import {
  BASIS_POINT_SCALE, R2A_RULESET_VERSION, canonicalJson, compareStableIds, deepFreeze,
  type ActionTarget, type BattleEffect, type BattleSpec, type CombatAction, type CombatantSnapshot,
  type ResolvedBattleItem, type ValidationResult,
} from '../content/model';
import type { ContentRegistry } from '../content/registry';
import { validateBattleSpec } from '../build/resolver';
import { keyedRandomInclusive } from './rng';
import { resolveEffectiveCooldownMs } from './cooldown';
import type {
  ActiveStatusState, BattleEvent, BattleOutcome, BattleResult, BattleSimulationResult, CombatantEndState,
  EventPhase, EventSource, EventType, ItemBattleStats, SimulationErrorCode,
} from './model';

interface RuntimeStatus {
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
  armorMilli: number;
  readonly regenRemainder: { value: bigint };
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
}

interface DamageIntent extends PendingAction {
  readonly action: Extract<CombatAction, { type: 'damage' }>;
  readonly amountMilli: number;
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

const SYSTEM_WRATH: EventSource = Object.freeze({ systemId: 'wrath-of-the-maze' });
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
  private timeMs = 0;
  private nextEventSequence = 1;
  private wrathTickNumber = 0;
  private nextWrathMs: number | undefined;
  private schedulerWork = 0;
  private failure: InternalFailure | undefined;
  private outcome: BattleOutcome | undefined;

  constructor(private readonly spec: BattleSpec, private readonly content: ContentRegistry) {
    this.rules = content.ruleset;
    this.actors = spec.combatants.map(snapshot => this.createActor(snapshot)).sort((left, right) => compareStableIds(left.snapshot.combatantId, right.snapshot.combatantId));
    for (const actor of this.actors) this.actorById.set(actor.snapshot.combatantId, actor);
    if (this.rules.wrathStartMs <= this.rules.maxBattleDurationMs) this.nextWrathMs = this.rules.wrathStartMs;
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
      for (const actor of this.actors) {
        this.emit({
          phase: 'start', type: 'combatantStart', source: { combatantId: actor.snapshot.combatantId },
          rootEventId: started.eventId, parentEventId: started.eventId,
          data: {
            hpMilli: actor.hpMilli,
            maxHpMilli: actor.snapshot.resolvedStats.maxHpMilli,
            staminaMilli: actor.staminaMilli,
            maxStaminaMilli: actor.snapshot.resolvedStats.maxStaminaMilli,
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
      this.processBatch();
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
      finalStates: this.actors.map(actor => this.endState(actor)).sort((left, right) => compareStableIds(left.combatantId, right.combatantId)) as unknown as [CombatantEndState, CombatantEndState],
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
      });
    }
    return {
      snapshot,
      itemById,
      hpMilli: snapshot.resolvedStats.startingHpMilli,
      staminaMilli: snapshot.resolvedStats.startingStaminaMilli,
      armorMilli: snapshot.resolvedStats.startingArmorMilli,
      regenRemainder: { value: 0n },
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
        consider(status.nextTickMs);
      }
      for (const timer of (this.timers.get(actor.snapshot.combatantId)?.values() ?? [])) {
        if (!this.consumeWork(this.itemSource(actor.snapshot.combatantId, timer.item))) return undefined;
        consider(timer.dueAtMs);
      }
    }
    if (this.nextWrathMs !== undefined) consider(this.nextWrathMs);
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
    const dueStatuses = this.actors.flatMap(actor => [...actor.statuses.values()].filter(status => status.nextTickMs === this.timeMs))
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
          const amount = this.resolveDamageAmount(action, pending.randomKey, pending.source);
          if (amount === undefined) return [];
          damageIntents.push({ ...pending, action, amountMilli: amount, phase });
          break;
        }
        case 'heal':
          healIntents.push({ ...pending, action, phase });
          break;
        case 'grantArmor':
          this.applyArmor(pending, action.amountMilli, phase);
          break;
        case 'applyStatus':
          this.applyBurn(pending, action, phase);
          break;
        case 'modifyStat':
          this.applyModifier(pending, action, phase);
          break;
        case 'gainResource':
          this.applyResourceGain(pending, action.amountMilli, phase);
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
          tags: [hit.intent.action.damageType, ...(hit.intent.action.allowReactions === false ? ['no-reactions'] : [])],
          data: {
            damageType: hit.intent.action.damageType,
            rawAmountMilli: hit.intent.amountMilli,
            armorAbsorbedMilli: hit.armorAbsorbedMilli,
            hpPressureMilli: hit.hpPressureMilli,
            effectiveHpDamageMilli: hit.effectiveHpDamageMilli,
            overkillMilli: hit.overkillMilli,
            hpAfterBatchMilli: actor.hpMilli,
            allowReactions: hit.intent.action.allowReactions !== false && !('systemId' in hit.intent.source),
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
    action: Extract<CombatAction, { type: 'applyStatus' }>,
    phase: 'primary' | 'reaction',
  ): void {
    const target = this.actorById.get(pending.targetId)!;
    const key = sourceKey(pending.source) + ':' + target.snapshot.combatantId + ':burn';
    const expiresAtMs = this.safeTimeAdd(this.timeMs, action.durationMs, pending.source);
    if (expiresAtMs === undefined) return;
    const old = target.statuses.get(key);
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
    const usesSpatialSynergies = this.spec.rulesetVersion === R2A_RULESET_VERSION;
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
    if (this.spec.rulesetVersion !== R2A_RULESET_VERSION && rate <= -BASIS_POINT_SCALE) {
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
    const cooldown = resolveEffectiveCooldownMs(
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
    if (dead.length === 2) this.finish({ type: 'draw' });
    else if (dead.length === 1) this.finish({ type: 'victory', winnerId: this.actors.find(actor => actor.hpMilli > 0)!.snapshot.combatantId });
  }

  private finish(outcome: BattleOutcome): void {
    if (this.outcome || this.failure) return;
    this.outcome = outcome;
    this.emit({ phase: 'terminal', type: 'battleEnd', data: {
      outcome: outcome.type,
      ...(outcome.type === 'victory' && { winnerId: outcome.winnerId }),
      durationMs: this.timeMs,
    } });
  }

  private endState(actor: RuntimeActor): CombatantEndState {
    const statuses: ActiveStatusState[] = [...actor.statuses.values()].sort((left, right) => compareStableIds(left.key, right.key)).map(status => ({
      status: 'burn', source: status.source, stacks: status.stacks, nextTickMs: status.nextTickMs,
      ticksRemaining: Math.max(0, Math.floor((status.expiresAtMs - status.nextTickMs) / status.tickIntervalMs) + 1),
    }));
    const rate = this.resolveActivationRate(actor) ?? actor.snapshot.resolvedStats.activationRateBps;
    return {
      combatantId: actor.snapshot.combatantId,
      hpMilli: actor.hpMilli,
      maxHpMilli: actor.snapshot.resolvedStats.maxHpMilli,
      staminaMilli: actor.staminaMilli,
      maxStaminaMilli: actor.snapshot.resolvedStats.maxStaminaMilli,
      armorMilli: actor.armorMilli,
      activationRateBps: rate,
      statuses,
    };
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
    this.schedulerWork++;
    if (this.schedulerWork > this.rules.maxSchedulerWork) {
      this.fail('SCHEDULER_BUDGET_EXCEEDED', 'Deterministic scheduler work budget exceeded.', source);
      return false;
    }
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
    key: keyof Pick<MutableItemStats, 'acceptedActivations' | 'failedActivationAttempts' | 'rawDamageMilli' | 'armorAbsorbedMilli' | 'effectiveHpDamageMilli' | 'overkillMilli' | 'rawHealingMilli' | 'effectiveHealingMilli' | 'overhealMilli' | 'armorGeneratedMilli' | 'statusTicks' | 'reactions'>,
    amount: number,
    source?: EventSource,
  ): boolean {
    const next = this.safeAdd(stats[key], amount, source);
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
