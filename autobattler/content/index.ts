export {
  BASIS_POINT_SCALE, COMBAT_STAT_SCALE, CONTENT_VERSION, RULESET_VERSION,
  R2A_CONTENT_VERSION, R2A_RULESET_VERSION, R2B_CONTENT_VERSION, R2B_RULESET_VERSION, DEFAULT_BATTLE_RULESET, R2B_BATTLE_RULESET,
  R2B_STATUS_DEFINITIONS,
  DEFAULT_INVENTORY_RULES, canonicalJson, compareStableIds, deepFreeze, hasOnly, isIdentifier,
  isNonnegativeInteger, isPositiveInteger, isRecord, isSafeInteger, validationFailure, validationSuccess,
  type ActionTarget, type BaseCombatantStats, type BattleCondition, type BattleEffect,
  type BattleItemDefinition, type BattleItemTier, type BattleRuleset, type BattleSpec,
  type MinotaurInterventionRules,
  type BattleStatusDefinition, type BattleStatusId, type BattleConversionSource, type BattleConversionOutput,
  type BattleSynergyGeometry, type BattleSynergyStat, type BattleSynergyRecipient,
  type BattleSynergySelector, type BattleSynergyRule, type BattleSynergyContribution, type BattleSynergyBonusTotals,
  type CombatAction, type CombatantBuildInput, type CombatantSnapshot, type ContentErrorCode,
  type ContentPackageInput, type DamageType, type EffectTrigger, type PassiveBonuses,
  type ResolvedBattleItem, type ValidationFailure, type ValidationResult,
  type Cell, type InventoryItemDefinition, type InventoryRules, type InventoryState, type Rotation,
} from './model';
export { ContentRegistry } from './registry';
export { FIXTURE_CONTENT, FIXTURE_CONTENT_INPUT } from './fixtures';
export { R2A_FIXTURE_CONTENT, R2A_FIXTURE_CONTENT_INPUT } from './r2aFixtures';
export { R2B_FIXTURE_CONTENT, R2B_FIXTURE_CONTENT_INPUT, R2B_STUDIO_SCENARIOS } from './r2bFixtures';
export type { R2BFixturePlacement, R2BFixtureCombatant, R2BStudioScenario } from './r2bFixtures';
