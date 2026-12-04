export type BattleOutcome =
  | Readonly<{ type: 'victory'; winnerId: string; reason?: 'minotaur-relative-hp' | 'minotaur-seed-tiebreak' }>
  | Readonly<{ type: 'draw' }>
  | Readonly<{ type: 'timeout' }>
  | Readonly<{ type: 'simulationError'; code: SimulationErrorCode; diagnostic: string; source?: EventSource }>;

export type SimulationErrorCode =
  | 'EVENT_BUDGET_EXCEEDED' | 'REACTION_BUDGET_EXCEEDED' | 'SCHEDULER_BUDGET_EXCEEDED'
  | 'ARITHMETIC_OVERFLOW' | 'INVALID_RUNTIME_STATE';

export type EventPhase = 'start' | 'expiry' | 'regeneration' | 'activation' | 'primary' | 'reaction' | 'scheduler' | 'terminal';
export type EventType =
  | 'battleStart' | 'combatantStart' | 'itemTimerScheduled' | 'regeneration' | 'resourceChanged'
  | 'activation' | 'activationRejected' | 'modifierApplied' | 'modifierExpired'
  | 'armorGained' | 'damage' | 'healing' | 'statusApplied' | 'statusTick' | 'statusExpired'
  | 'reactionTriggered' | 'reactionSuppressed' | 'extraActivationRequested' | 'conversionResolved' | 'statusRemoved'
  | 'minotaurWarning' | 'minotaurAppears' | 'minotaurPulse'
  | 'wrathTick' | 'battleEnd' | 'simulationError';

export type EventSource =
  | Readonly<{ combatantId: string; itemInstanceId?: string; definitionId?: string; effectId?: string }>
  | Readonly<{ systemId: string }>;

export interface BattleEvent {
  readonly eventId: string;
  readonly timeMs: number;
  readonly phase: EventPhase;
  readonly type: EventType;
  readonly source?: EventSource;
  readonly targetCombatantId?: string;
  readonly rootEventId: string;
  readonly parentEventId?: string;
  readonly tags: readonly string[];
  readonly data: Readonly<Record<string, string | number | boolean>>;
}

export interface ItemBattleStats {
  readonly combatantId: string;
  readonly itemInstanceId: string;
  readonly definitionId: string;
  readonly acceptedActivations: number;
  readonly failedActivationAttempts: number;
  readonly rawDamageMilli: number;
  readonly armorAbsorbedMilli: number;
  readonly effectiveHpDamageMilli: number;
  readonly overkillMilli: number;
  readonly rawHealingMilli: number;
  readonly effectiveHealingMilli: number;
  readonly overhealMilli: number;
  readonly armorGeneratedMilli: number;
  readonly statusTicks: number;
  readonly reactions: number;
  /** R2B-only counters. Omitted from R1B/R2A results to preserve their serialization. */
  readonly regularActivations?: number;
  readonly extraActivations?: number;
  readonly rejectedExtraActivations?: number;
  readonly acceptedReactions?: number;
  readonly suppressedReactions?: number;
  readonly statusStacksAdded?: number;
  readonly statusStacksRemoved?: number;
  readonly conversionCount?: number;
  readonly conversionInputArmorMilli?: number;
  readonly conversionInputHealingMilli?: number;
  readonly conversionInputStatusStacks?: number;
  readonly conversionOutputMilli?: number;
}

export interface LegacyActiveStatusState {
  readonly status: 'burn';
  readonly source: EventSource;
  readonly stacks: number;
  readonly nextTickMs: number;
  readonly ticksRemaining: number;
}

export interface R2BActiveStatusState {
  readonly status: 'burn' | 'poison' | 'bleed' | 'shock' | 'chill' | 'regeneration';
  readonly source: EventSource;
  readonly stacks: number;
  readonly expiresAtMs: number;
  readonly nextTickMs?: number;
}

export type ActiveStatusState = LegacyActiveStatusState | R2BActiveStatusState;

export interface CombatantEndState {
  readonly combatantId: string;
  readonly hpMilli: number;
  readonly maxHpMilli: number;
  readonly staminaMilli: number;
  readonly maxStaminaMilli: number;
  readonly manaMilli?: number;
  readonly maxManaMilli?: number;
  readonly armorMilli: number;
  readonly activationRateBps: number;
  readonly statuses: readonly ActiveStatusState[];
}

export interface BattleResult {
  readonly outcome: BattleOutcome;
  readonly durationMs: number;
  readonly finalStates: readonly [CombatantEndState, CombatantEndState];
  readonly itemStats: readonly ItemBattleStats[];
  readonly events: readonly BattleEvent[];
}

export type BattleSimulationResult =
  | Readonly<{ ok: true; value: BattleResult }>
  | Readonly<{ ok: false; code: string; diagnostic: string }>;
