import type { CombatantSnapshot } from '../../../../autobattler/content';
import type { BattleEvent, BattleResult, EventSource } from '../../../../autobattler/combat';

export interface BattleReplayStatus {
  readonly key: string;
  readonly combatantId: string;
  readonly label: string;
  readonly stacks: number;
  readonly expiresAtMs?: number;
  readonly nextTickMs?: number;
  readonly kind: 'status' | 'modifier';
}

export interface BattleReplayCombatantFrame {
  readonly combatantId: string;
  readonly hpMilli: number;
  readonly maxHpMilli: number;
  readonly staminaMilli: number;
  readonly maxStaminaMilli: number;
  readonly armorMilli: number;
  readonly activationRateBps: number;
  readonly statuses: readonly BattleReplayStatus[];
}

export interface BattleReplayTimer {
  readonly combatantId: string;
  readonly itemInstanceId: string;
  readonly dueAtMs: number;
  readonly durationMs: number;
}

export interface BattleReplayFrame {
  readonly timeMs: number;
  readonly combatants: Readonly<Record<string, BattleReplayCombatantFrame>>;
  /** JSON tuple keys keep IDs from opposite boards distinct even when they contain delimiters. */
  readonly itemTimers: Readonly<Record<string, BattleReplayTimer>>;
  readonly eventBatch: readonly BattleEvent[];
}

export interface BattleReplayBatch {
  readonly timeMs: number;
  readonly events: readonly BattleEvent[];
}

export interface BattleReplayCheckpoint {
  /** Highest batch index already applied to the checkpoint frame; `-1` is the initial frame. */
  readonly afterBatchIndex: number;
  readonly frame: BattleReplayFrame;
}

export interface BattleReplayTimeline {
  readonly batches: readonly BattleReplayBatch[];
  readonly checkpoints: readonly BattleReplayCheckpoint[];
  readonly cooldowns: ReadonlyMap<string, number>;
}

export function replayTimerKey(combatantId: string, instanceId: string): string {
  return JSON.stringify([combatantId, instanceId]);
}

function sourceKey(source?: EventSource): string {
  if (!source || !('combatantId' in source)) return JSON.stringify(['system']);
  return JSON.stringify([source.combatantId, source.itemInstanceId ?? source.definitionId ?? 'source', source.effectId ?? '']);
}

function statusSourceIdentity(event: BattleEvent): string {
  return typeof event.data.sourceStatusIdentity === 'string'
    ? event.data.sourceStatusIdentity
    : sourceKey(event.source);
}

function statusKey(targetCombatantId: string, sourceIdentity: string, status: string): string {
  return JSON.stringify([targetCombatantId, sourceIdentity, status]);
}

function startingFrame(snapshots: readonly CombatantSnapshot[]): BattleReplayFrame {
  const combatants = Object.create(null) as Record<string, BattleReplayCombatantFrame>;
  for (const snapshot of snapshots) {
    const stats = snapshot.resolvedStats;
    combatants[snapshot.combatantId] = {
      combatantId: snapshot.combatantId,
      hpMilli: stats.startingHpMilli,
      maxHpMilli: stats.maxHpMilli,
      staminaMilli: stats.startingStaminaMilli,
      maxStaminaMilli: stats.maxStaminaMilli,
      armorMilli: stats.startingArmorMilli,
      activationRateBps: stats.activationRateBps,
      statuses: [],
    };
  }
  return { timeMs: 0, combatants, itemTimers: {}, eventBatch: [] };
}

function applyEventBatch(
  previous: BattleReplayFrame,
  events: readonly BattleEvent[],
  cooldowns: ReadonlyMap<string, number>,
): BattleReplayFrame {
  const combatants: Record<string, BattleReplayCombatantFrame> = { ...previous.combatants };
  const timers: Record<string, BattleReplayTimer> = { ...previous.itemTimers };
  const statuses = new Map<string, BattleReplayStatus>();
  for (const frame of Object.values(combatants)) {
    for (const status of frame.statuses) statuses.set(status.key, status);
  }

  for (const event of events) {
    const sourceCombatantId = event.source && 'combatantId' in event.source ? event.source.combatantId : undefined;
    if (event.type === 'combatantStart' && sourceCombatantId && combatants[sourceCombatantId]) {
      const old = combatants[sourceCombatantId];
      combatants[sourceCombatantId] = {
        ...old,
        hpMilli: Number(event.data.hpMilli ?? old.hpMilli),
        maxHpMilli: Number(event.data.maxHpMilli ?? old.maxHpMilli),
        staminaMilli: Number(event.data.staminaMilli ?? old.staminaMilli),
        maxStaminaMilli: Number(event.data.maxStaminaMilli ?? old.maxStaminaMilli),
        armorMilli: Number(event.data.armorMilli ?? old.armorMilli),
      };
    }

    const stateTarget = event.targetCombatantId ?? sourceCombatantId;
    const old = stateTarget ? combatants[stateTarget] : undefined;
    if (old && stateTarget) {
      if (event.type === 'resourceChanged' || event.type === 'regeneration') {
        combatants[stateTarget] = { ...old, staminaMilli: Number(event.data.staminaMilli ?? old.staminaMilli) };
      } else if (event.type === 'damage' || event.type === 'healing') {
        const absorbed = Number(event.data.armorAbsorbedMilli ?? 0);
        combatants[stateTarget] = {
          ...old,
          hpMilli: Number(event.data.hpAfterBatchMilli ?? old.hpMilli),
          armorMilli: Math.max(0, old.armorMilli - absorbed),
        };
      } else if (event.type === 'armorGained') {
        combatants[stateTarget] = { ...old, armorMilli: Number(event.data.armorMilli ?? old.armorMilli) };
      } else if (event.type === 'modifierApplied') {
        combatants[stateTarget] = { ...old, activationRateBps: Number(event.data.totalRateBps ?? old.activationRateBps) };
      } else if (event.type === 'modifierExpired') {
        combatants[stateTarget] = { ...old, activationRateBps: old.activationRateBps - Number(event.data.amountBps ?? 0) };
      }
    }

    if (event.type === 'itemTimerScheduled' && sourceCombatantId && event.source && 'itemInstanceId' in event.source && event.source.itemInstanceId) {
      const itemInstanceId = event.source.itemInstanceId;
      const key = replayTimerKey(sourceCombatantId, itemInstanceId);
      const dueAtMs = Number(event.data.dueAtMs);
      const scheduledIntervalMs = dueAtMs - event.timeMs;
      const timerDuration = event.data.cooldownMs ?? (Number.isFinite(scheduledIntervalMs) ? scheduledIntervalMs : cooldowns.get(key) ?? 1);
      const durationMs = Math.max(1, Number(timerDuration));
      timers[key] = { combatantId: sourceCombatantId, itemInstanceId, dueAtMs, durationMs };
    }

    const statusName = String(event.data.status ?? 'status');
    if ((event.type === 'statusApplied' || event.type === 'statusTick' || event.type === 'statusExpired' || event.type === 'statusRemoved') && event.targetCombatantId) {
      const key = statusKey(event.targetCombatantId, statusSourceIdentity(event), statusName);
      if (event.type === 'statusApplied') {
        statuses.set(key, {
          key, combatantId: event.targetCombatantId, label: statusName, stacks: Number(event.data.stacksTotal ?? event.data.stacksAdded ?? 1),
          ...(typeof event.data.expiresAtMs === 'number' && { expiresAtMs: event.data.expiresAtMs }),
          ...(typeof event.data.nextTickMs === 'number' && { nextTickMs: event.data.nextTickMs }), kind: 'status',
        });
      } else if (event.type === 'statusTick') {
        const current = statuses.get(key);
        const remainingStacks = Number(event.data.stacksAfter ?? event.data.stacksRemaining ?? (Number(event.data.stacksBefore ?? current?.stacks ?? 1) - Number(event.data.stacksRemoved ?? 1)));
        if (current && remainingStacks > 0) statuses.set(key, {
          ...current,
          stacks: remainingStacks,
          ...(typeof event.data.nextTickMs === 'number' && { nextTickMs: event.data.nextTickMs }),
        });
        else statuses.delete(key);
      } else if (event.type === 'statusRemoved') {
        const current = statuses.get(key);
        const remainingStacks = Number(event.data.stacksAfter ?? 0);
        if (current && remainingStacks > 0) statuses.set(key, { ...current, stacks: remainingStacks });
        else statuses.delete(key);
      } else statuses.delete(key);
    }
    if (event.type === 'modifierApplied' && event.targetCombatantId) {
      const key = JSON.stringify([event.targetCombatantId, sourceKey(event.source), 'modifier']);
      statuses.set(key, {
        key, combatantId: event.targetCombatantId, label: 'Activation rate', stacks: 1, expiresAtMs: Number(event.data.expiresAtMs), kind: 'modifier',
      });
    } else if (event.type === 'modifierExpired' && event.targetCombatantId) {
      statuses.delete(JSON.stringify([event.targetCombatantId, sourceKey(event.source), 'modifier']));
    }
  }

  for (const [combatantId, frame] of Object.entries(combatants)) {
    combatants[combatantId] = {
      ...frame,
      statuses: [...statuses.values()].filter(status => status.combatantId === combatantId),
    };
  }
  return { timeMs: events[0]?.timeMs ?? previous.timeMs, combatants, itemTimers: timers, eventBatch: events };
}

/** Build a presentation timeline from the real, timestamp-batched simulator events. */
export function buildBattleReplayTimeline(
  result: BattleResult,
  snapshots: readonly CombatantSnapshot[],
): BattleReplayTimeline {
  const cooldowns = new Map<string, number>();
  for (const snapshot of snapshots) {
    for (const item of snapshot.activeItems) {
      if (item.cooldownMs !== undefined) cooldowns.set(replayTimerKey(snapshot.combatantId, item.instanceId), item.cooldownMs);
    }
  }
  const batches: BattleReplayBatch[] = [];
  let index = 0;
  while (index < result.events.length) {
    const batchTime = result.events[index].timeMs;
    const batch: BattleEvent[] = [];
    while (index < result.events.length && result.events[index].timeMs === batchTime) batch.push(result.events[index++]);
    batches.push({ timeMs: batchTime, events: batch });
  }
  const checkpoints: BattleReplayCheckpoint[] = [{ afterBatchIndex: -1, frame: startingFrame(snapshots) }];
  let frame = checkpoints[0].frame;
  for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
    const batch = batches[batchIndex];
    frame = applyEventBatch(frame, batch.events, cooldowns);
    if ((batchIndex + 1) % 64 === 0) checkpoints.push({ afterBatchIndex: batchIndex, frame });
  }
  return Object.freeze({ batches: Object.freeze(batches), checkpoints: Object.freeze(checkpoints), cooldowns });
}

export function deriveBattleReplayFrame(
  timeline: BattleReplayTimeline,
  timeMs: number,
  durationMs: number,
): BattleReplayFrame {
  const target = Math.max(0, Math.min(timeMs, durationMs));
  let targetBatchIndex = -1;
  let low = 0;
  let high = timeline.batches.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    if (timeline.batches[middle].timeMs <= target) {
      targetBatchIndex = middle;
      low = middle + 1;
    } else high = middle - 1;
  }
  let checkpointIndex = 0;
  low = 0;
  high = timeline.checkpoints.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    if (timeline.checkpoints[middle].afterBatchIndex <= targetBatchIndex) {
      checkpointIndex = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  const checkpoint = timeline.checkpoints[checkpointIndex];
  let frame = checkpoint.frame;
  for (let index = checkpoint.afterBatchIndex + 1; index <= targetBatchIndex; index++) {
    frame = applyEventBatch(frame, timeline.batches[index].events, timeline.cooldowns);
  }
  return { ...frame, timeMs: target };
}

export function formatBattleMilli(valueMilli: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(valueMilli / 1_000);
}

export function advanceBattleReplayTime(timeMs: number, elapsedMs: number, speed: 1 | 2 | 4, durationMs: number): number {
  return Math.max(0, Math.min(durationMs, timeMs + Math.max(0, elapsedMs) * speed));
}

export function battleOutcomeLabel(result: BattleResult, heroId: string): string {
  switch (result.outcome.type) {
    case 'victory': return result.outcome.winnerId === heroId ? 'Victory' : 'Defeat';
    case 'draw': return 'Draw';
    case 'timeout': return 'Timeout';
    case 'simulationError': return 'Simulation Error';
  }
}
