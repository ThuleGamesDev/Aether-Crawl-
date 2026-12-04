import type { BattleOutcome } from '../combat';
import type { BaseCombatantStats, BattleRuleset } from '../content/model';

export type ExpeditionHeroId = 'hoplite' | 'stormcaller' | 'pyromancer';
export interface HeroAttributes {
  readonly strength: number;
  readonly dexterity: number;
  readonly intelligence: number;
  readonly vitality: number;
}
export interface HeroProgress {
  readonly heroId: ExpeditionHeroId;
  readonly level: number;
  readonly xpIntoLevel: number;
  readonly attributes: HeroAttributes;
  readonly awardedBattleIds: readonly string[];
}
export type HeroXpAward = Readonly<{
  progress: HeroProgress;
  awardedXp: number;
  levelsGained: number;
  status: 'awarded' | 'duplicate' | 'unresolved';
}>;

export const HERO_PROGRESSION_TUNING = Object.freeze({
  firstLevelXp: 40,
  xpPerLevelStep: 30,
  victoryXp: 40,
  defeatXp: 12,
  attributePerLevel: 1,
  hpMilliPerVitality: 1_000,
  staminaMilliPerVitality: 1_000,
  baseManaMilli: 10_000,
  manaMilliPerIntelligence: 1_000,
  meleeDamageMilliPerFiveStrength: 1_000,
  rangedDamageMilliPerFiveDexterity: 1_000,
  spellDamageMilliPerFiveIntelligence: 1_000,
  baseCriticalChanceBps: 0,
  criticalChanceBpsPerDexterity: 250,
  criticalDamageMilliPerFiveStrength: 1_000,
  maximumCriticalChanceBps: 5_000,
  baselineAttribute: 5,
  baselineVitality: 10,
  baseHpMilli: 64_000,
});

export const HERO_START_ATTRIBUTES: Readonly<Record<ExpeditionHeroId, HeroAttributes>> = Object.freeze({
  hoplite: Object.freeze({ strength: 10, dexterity: 5, intelligence: 5, vitality: 10 }),
  stormcaller: Object.freeze({ strength: 5, dexterity: 10, intelligence: 8, vitality: 7 }),
  pyromancer: Object.freeze({ strength: 4, dexterity: 5, intelligence: 13, vitality: 8 }),
});

export function xpRequiredForNextLevel(level: number): number {
  return HERO_PROGRESSION_TUNING.firstLevelXp + Math.max(0, level - 1) * HERO_PROGRESSION_TUNING.xpPerLevelStep;
}

export function createHeroProgress(heroId: ExpeditionHeroId): HeroProgress {
  const attributes = HERO_START_ATTRIBUTES[heroId];
  return {
    heroId,
    level: 1,
    xpIntoLevel: 0,
    attributes: { ...attributes },
    awardedBattleIds: [],
  };
}

/**
 * Map Expedition attributes through explicit attack metadata into the R2B
 * snapshot. Delivery type, not damage type, chooses the damage attribute.
 */
export function expeditionBaseStats(
  progress: HeroProgress,
  ruleset: BattleRuleset,
  startingHpMilli = expeditionMaxHpMilli(progress),
): BaseCombatantStats {
  const derived = deriveExpeditionStats(progress,ruleset);
  return {
    maxHpMilli: derived.maxHpMilli,
    startingHpMilli: Math.max(1, Math.min(derived.maxHpMilli, startingHpMilli)),
    maxStaminaMilli: derived.maxStaminaMilli,
    startingStaminaMilli: derived.maxStaminaMilli,
    ...(derived.maxManaMilli !== undefined && { maxManaMilli: derived.maxManaMilli, startingManaMilli: derived.maxManaMilli }),
    staminaRegenerationPerSecondMilli: ruleset.staminaRegenerationPerSecondMilli,
    startingArmorMilli: 0,
    activationRateBps: 0,
    meleeDamageBonusMilli: derived.meleeDamageBonusMilli,
    rangedDamageBonusMilli: derived.rangedDamageBonusMilli,
    spellDamageBonusMilli: derived.spellDamageBonusMilli,
    criticalChanceBps: derived.criticalChanceBps,
    criticalDamageBonusMilli: derived.criticalDamageBonusMilli,
  };
}

export function deriveExpeditionStats(progress: HeroProgress, ruleset: BattleRuleset) {
  const vitalityDelta = progress.attributes.vitality - HERO_PROGRESSION_TUNING.baselineVitality;
  const attributeOffset = (attribute: number) => Math.floor(Math.max(0, attribute - HERO_PROGRESSION_TUNING.baselineAttribute) / 5);
  return {
    maxHpMilli: Math.max(1_000, HERO_PROGRESSION_TUNING.baseHpMilli + vitalityDelta * HERO_PROGRESSION_TUNING.hpMilliPerVitality),
    maxStaminaMilli: Math.max(1_000, ruleset.maxStaminaMilli + vitalityDelta * HERO_PROGRESSION_TUNING.staminaMilliPerVitality),
    ...(ruleset.maxManaMilli !== undefined && { maxManaMilli: Math.max(1_000,
      HERO_PROGRESSION_TUNING.baseManaMilli + progress.attributes.intelligence * HERO_PROGRESSION_TUNING.manaMilliPerIntelligence) }),
    meleeDamageBonusMilli: attributeOffset(progress.attributes.strength) * HERO_PROGRESSION_TUNING.meleeDamageMilliPerFiveStrength,
    rangedDamageBonusMilli: attributeOffset(progress.attributes.dexterity) * HERO_PROGRESSION_TUNING.rangedDamageMilliPerFiveDexterity,
    spellDamageBonusMilli: attributeOffset(progress.attributes.intelligence) * HERO_PROGRESSION_TUNING.spellDamageMilliPerFiveIntelligence,
    criticalChanceBps: Math.min(ruleset.criticalStrikes?.maximumChanceBps ?? HERO_PROGRESSION_TUNING.maximumCriticalChanceBps,
      HERO_PROGRESSION_TUNING.baseCriticalChanceBps + Math.max(0, progress.attributes.dexterity - HERO_PROGRESSION_TUNING.baselineAttribute) *
        HERO_PROGRESSION_TUNING.criticalChanceBpsPerDexterity),
    criticalDamageBonusMilli: attributeOffset(progress.attributes.strength) * HERO_PROGRESSION_TUNING.criticalDamageMilliPerFiveStrength,
  };
}

export function expeditionMaxHpMilli(progress: HeroProgress): number {
  return Math.max(1_000, HERO_PROGRESSION_TUNING.baseHpMilli +
    (progress.attributes.vitality - HERO_PROGRESSION_TUNING.baselineVitality) * HERO_PROGRESSION_TUNING.hpMilliPerVitality);
}

/** Only resolved wins/losses earn XP; the simulator's draw/error/timeout outcomes are no-ops. */
export function awardResolvedBattleXp(progress: HeroProgress, battleId: string, outcome: BattleOutcome): HeroXpAward {
  if (!battleId.trim() || outcome.type !== 'victory') {
    return { progress, awardedXp: 0, levelsGained: 0, status: 'unresolved' };
  }
  if (progress.awardedBattleIds.includes(battleId)) {
    return { progress, awardedXp: 0, levelsGained: 0, status: 'duplicate' };
  }

  const awardedXp = outcome.winnerId === progress.heroId
    ? HERO_PROGRESSION_TUNING.victoryXp
    : HERO_PROGRESSION_TUNING.defeatXp;
  let level = progress.level;
  let xpIntoLevel = progress.xpIntoLevel + awardedXp;
  let levelsGained = 0;
  const attributes = { ...progress.attributes };
  while (xpIntoLevel >= xpRequiredForNextLevel(level)) {
    xpIntoLevel -= xpRequiredForNextLevel(level);
    level++;
    levelsGained++;
    attributes.strength += HERO_PROGRESSION_TUNING.attributePerLevel;
    attributes.dexterity += HERO_PROGRESSION_TUNING.attributePerLevel;
    attributes.intelligence += HERO_PROGRESSION_TUNING.attributePerLevel;
    attributes.vitality += HERO_PROGRESSION_TUNING.attributePerLevel;
  }

  return {
    status: 'awarded',
    awardedXp,
    levelsGained,
    progress: {
      ...progress,
      level,
      xpIntoLevel,
      attributes,
      awardedBattleIds: [...progress.awardedBattleIds, battleId],
    },
  };
}
