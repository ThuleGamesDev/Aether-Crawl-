export { simulateBattle, serializeBattleResult } from './simulator';
export { resolveEffectiveCooldownMs } from './cooldown';
export { resolveEffectiveCooldownWithSlowMs } from './cooldown';
export { effectIdentity, evaluateConditions, matchesTrigger, resolveTriggerItemTargets } from './r2bTriggers';
export type {
  ConditionEvaluation, ConditionFailureReason, ConditionReport, TriggerCombatantView, TriggerContext,
  TriggerFact, TriggerFactBase, TriggerListenerIdentity, TriggerStatusView,
} from './r2bTriggers';
export type {
  ActiveStatusState, BattleEvent, BattleOutcome, BattleResult, BattleSimulationResult,
  CombatantEndState, EventPhase, EventSource, EventType, ItemBattleStats, SimulationErrorCode,
} from './model';
export type { EffectiveCooldownResult } from './cooldown';
