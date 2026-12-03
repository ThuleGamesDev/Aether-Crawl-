import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  canonicalJson,
  R2B_RULESET_VERSION,
  type BaseCombatantStats,
  type BattleItemTier,
  type BattleSynergyStat,
  type BattleSpec,
  type CombatantSnapshot,
  type ContentPackageInput,
} from '../../../../autobattler/content';
import {
  createBattleSpec,
  resolveCombatantSnapshot,
} from '../../../../autobattler/build';
import { resolveEffectiveCooldownMs, serializeBattleResult, simulateBattle, type BattleEvent, type BattleResult, type ItemBattleStats } from '../../../../autobattler/combat';
import { biomeVisuals, classPortraits, enemyVisuals } from '../../../../data/assetRegistry';
import { resolveAssetUrl } from '../../../../services/assetUrl';
import type { BattleSandboxProps, StudioSide } from '../contracts';
import {
  advanceBattleReplayTime,
  battleOutcomeLabel,
  buildBattleReplayTimeline,
  deriveBattleReplayFrame,
  formatBattleMilli,
  replayTimerKey,
  type BattleReplayBatch,
  type BattleReplayFrame,
  type BattleReplayTimeline,
} from './replay';
import {
  makeSeedSequence,
  sumSafeAggregate,
  type SeedSweepProgress,
  type SeedSweepReport,
  type SeedSweepWorkerMessage,
  type SeedSweepWorkerReply,
} from './seedSweep';
import { validateStudioWorkload } from './workload';
import { makeItemTooltipData } from '../../itemTooltipData';
import './battleSandbox.css';

type BuildCheck = Readonly<{
  ok: true;
  hero: CombatantSnapshot;
  opponent: CombatantSnapshot;
}> | Readonly<{ ok: false; diagnostic: string }>;

export interface SynergyModifierPresentation {
  readonly applicable: boolean;
  readonly effectiveBps: number;
  readonly reason?: string;
}

/** Preserves the resolver bonus for inspection while showing zero where the item cannot apply it. */
export function resolveSynergyModifierPresentation(
  tier: BattleItemTier | undefined,
  stat: BattleSynergyStat,
  bonusBps: number,
): SynergyModifierPresentation {
  let reason: string | undefined;
  if (!tier) reason = 'item tier data is unavailable.';
  else if (stat === 'activationRateBps' && tier.cooldownMs === undefined) reason = 'item has no timer.';
  else if (stat === 'damageBonusBps' && !tier.effects.some(effect => effect.action.type === 'damage')) reason = 'item has no direct damage action.';
  else if (stat === 'armorBonusBps' && !tier.effects.some(effect => effect.action.type === 'grantArmor')) reason = 'item has no armor action.';
  else if (stat === 'healingBonusBps' && !tier.effects.some(effect => effect.action.type === 'heal')) reason = 'item has no healing action.';
  return {
    applicable: reason === undefined,
    effectiveBps: reason === undefined ? bonusBps : 0,
    ...(reason && bonusBps !== 0 && { reason: `Not applicable · ${reason}` }),
  };
}

interface BattleSession {
  readonly spec: BattleSpec;
  readonly result: BattleResult;
  readonly hero: CombatantSnapshot;
  readonly opponent: CombatantSnapshot;
  readonly setupRevision: number;
  readonly setupIdentity: string;
}

type SweepState =
  | Readonly<{ status: 'idle' }>
  | Readonly<{ status: 'running' | 'cancelling'; progress: SeedSweepProgress }>
  | Readonly<{ status: 'cancelled'; progress: SeedSweepProgress }>
  | Readonly<{ status: 'complete'; report: SeedSweepReport }>
  | Readonly<{ status: 'error'; diagnostic: string }>;

type BattleSpeed = 1 | 2 | 4;
type EventFilter = 'all' | 'combat' | 'activation' | 'status' | 'resources';

const UINT32_MAX = 0xffff_ffff;
const SWEEP_SIZES = [10, 50, 100] as const;
const HERO_PORTRAIT = classPortraits.PALADIN;
const OPPONENT_PORTRAIT = enemyVisuals['bronze_gateward']?.sprite ?? '/assets/maze/enemies/bronze_gateward.png';

function safeNumber(value: string): number | undefined {
  if (!/^\d+$/.test(value.trim())) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

function decimalToFixedUnits(rawValue: string, scale: number): number | undefined {
  const value = rawValue.trim();
  if (!/^-?\d+(?:\.\d*)?$/.test(value)) return undefined;
  const negative = value.startsWith('-');
  const unsigned = negative ? value.slice(1) : value;
  const [wholeText, fractionText = ''] = unsigned.split('.');
  const decimalPlaces = scale === 1_000 ? 3 : 2;
  if (fractionText.length > decimalPlaces) return undefined;
  const whole = BigInt(wholeText || '0');
  const fraction = BigInt((fractionText + '0'.repeat(decimalPlaces)).slice(0, decimalPlaces) || '0');
  const magnitude = whole * BigInt(scale) + fraction * BigInt(scale / (10 ** decimalPlaces));
  const valueBig = negative ? -magnitude : magnitude;
  if (valueBig > BigInt(Number.MAX_SAFE_INTEGER) || valueBig < BigInt(Number.MIN_SAFE_INTEGER)) return undefined;
  return Number(valueBig);
}

function formatFixedUnits(value: number, scale: number, places: number): string {
  const sign = value < 0 ? '-' : '';
  const absolute = Math.abs(value);
  const whole = Math.floor(absolute / scale);
  const decimals = String(absolute % scale).padStart(places, '0').replace(/0+$/, '');
  return `${sign}${whole}${decimals ? `.${decimals}` : ''}`;
}

function hashFingerprint(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193);
  return `fnv1a32-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function secondsLabel(milliseconds: number): string {
  return `${(milliseconds / 1_000).toFixed(milliseconds % 1_000 === 0 ? 0 : 1)}s`;
}

function timestampLabel(milliseconds: number): string {
  const whole = Math.floor(Math.max(0, milliseconds));
  const minutes = Math.floor(whole / 60_000).toString().padStart(2, '0');
  const seconds = Math.floor((whole % 60_000) / 1_000).toString().padStart(2, '0');
  const fraction = (whole % 1_000).toString().padStart(3, '0');
  return `${minutes}:${seconds}.${fraction}`;
}

function buildCheck(props: BattleSandboxProps): BuildCheck {
  if (props.hero.combatantId === props.opponent.combatantId) {
    return { ok: false, diagnostic: 'Hero and opponent require different combatant IDs.' };
  }
  const hero = resolveCombatantSnapshot({
    combatantId: props.hero.combatantId, baseStats: props.hero.baseStats, inventory: props.hero.inventory,
  }, props.content);
  if (!hero.ok) return { ok: false, diagnostic: `${props.hero.label}: ${hero.code} — ${hero.diagnostic}` };
  const opponent = resolveCombatantSnapshot({
    combatantId: props.opponent.combatantId, baseStats: props.opponent.baseStats, inventory: props.opponent.inventory,
  }, props.content);
  if (!opponent.ok) return { ok: false, diagnostic: `${props.opponent.label}: ${opponent.code} — ${opponent.diagnostic}` };
  return { ok: true, hero: hero.value, opponent: opponent.value };
}

function currentSetupIdentity(
  content: BattleSandboxProps['content'],
  hero: BattleSandboxProps['hero'],
  opponent: BattleSandboxProps['opponent'],
  seed: number,
): string {
  return canonicalJson({
    contentVersion: content.contentVersion,
    rulesetVersion: content.ruleset.version,
    seed,
    hero: { combatantId: hero.combatantId, baseStats: hero.baseStats, inventory: hero.inventory },
    opponent: { combatantId: opponent.combatantId, baseStats: opponent.baseStats, inventory: opponent.inventory },
  });
}

function contentPackageForWorker(content: BattleSandboxProps['content']): ContentPackageInput {
  const ids = content.getDefinitionIds();
  return {
    contentVersion: content.contentVersion,
    inventoryRules: content.inventoryRules,
    inventoryDefinitions: ids.flatMap(id => {
      const definition = content.getInventoryDefinition(id);
      return definition ? [definition] : [];
    }),
    battleItems: ids.flatMap(id => {
      const item = content.getBattleItem(id);
      return item ? [item] : [];
    }),
    ruleset: content.ruleset,
  };
}

function downloadText(filename: string, content: string, mimeType: string): void {
  const blobUrl = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 0);
}

function resultCsv(report: SeedSweepReport): string {
  const isR2B = report.schemaVersion === 'ab-r2b-seed-sweep-v2';
  const baseItemRow = (row: SeedSweepReport['itemTotals'][number]) => [
    row.combatantId, row.itemInstanceId, row.definitionId, row.acceptedActivations, row.rejectedActivations,
    (row.rawDamageMilli / 1_000).toFixed(3), 'HP', (row.effectiveHpDamageMilli / 1_000).toFixed(3), 'HP',
    (row.armorAbsorbedMilli / 1_000).toFixed(3), 'HP', (row.effectiveHealingMilli / 1_000).toFixed(3), 'HP',
    (row.armorGeneratedMilli / 1_000).toFixed(3), 'HP', (row.overkillMilli / 1_000).toFixed(3), 'HP',
    (row.overhealMilli / 1_000).toFixed(3), 'HP', row.statusTicks, row.reactions,
  ];
  const itemRows = report.schemaVersion === 'ab-r2b-seed-sweep-v2'
    ? report.itemTotals.map(row => [
      ...baseItemRow(row), row.regularActivations, row.extraActivations, row.rejectedExtraActivations,
      row.acceptedReactions, row.suppressedReactions, row.statusStacksAdded, row.statusStacksRemoved,
      row.conversionCount, (row.conversionInputArmorMilli / 1_000).toFixed(3), 'armor',
      (row.conversionInputHealingMilli / 1_000).toFixed(3), 'HP', row.conversionInputStatusStacks,
      (row.conversionOutputMilli / 1_000).toFixed(3), 'milli',
    ].join(','))
    : report.itemTotals.map(row => baseItemRow(row).join(','));
  const lines = [
    isR2B ? '# AB-R2B Seed Sweep' : '# AB-R1C1 Seed Sweep',
    `# schemaVersion,${report.schemaVersion}`,
    `# contentVersion,${report.contentVersion}`,
    `# rulesetVersion,${report.rulesetVersion}`,
    `# setupFingerprint,${report.setupFingerprint}`,
    `# startingSeed,${report.startingSeed}`,
    `# seedWrap,${report.seedWrap}`,
    `# seeds,${report.seeds.join(' ')}`,
    `# attempted,${report.attempted}`,
    `# victory,${report.outcomes.victory}`,
    `# defeat,${report.outcomes.defeat}`,
    `# draw,${report.outcomes.draw}`,
    `# timeout,${report.outcomes.timeout}`,
    `# error,${report.outcomes.error}`,
    `# validCompletedBattles,${report.validCompletedBattles}`,
    `# medianCompletedDurationMs,${report.medianCompletedDurationMs ?? ''}`,
    isR2B
      ? 'combatantId,itemInstanceId,definitionId,acceptedActivations,rejectedActivations,rawDamage,rawDamageUnit,effectiveDamage,effectiveDamageUnit,armorAbsorbed,armorAbsorbedUnit,effectiveHealing,effectiveHealingUnit,armorGenerated,armorGeneratedUnit,overkill,overkillUnit,overheal,overhealUnit,statusTicks,reactions,regularActivations,extraActivations,rejectedExtraActivations,acceptedReactions,suppressedReactions,statusStacksAdded,statusStacksRemoved,conversionCount,conversionInputArmor,conversionInputArmorUnit,conversionInputHealing,conversionInputHealingUnit,conversionInputStatusStacks,conversionOutput,conversionOutputUnit'
      : 'combatantId,itemInstanceId,definitionId,acceptedActivations,rejectedActivations,rawDamage,rawDamageUnit,effectiveDamage,effectiveDamageUnit,armorAbsorbed,armorAbsorbedUnit,effectiveHealing,effectiveHealingUnit,armorGenerated,armorGeneratedUnit,overkill,overkillUnit,overheal,overhealUnit,statusTicks,reactions',
    ...itemRows,
  ];
  return `${lines.join('\n')}\n`;
}

function eventCategory(event: BattleEvent): EventFilter {
  if (event.type === 'activation' || event.type === 'activationRejected' || event.type === 'itemTimerScheduled' || event.type === 'extraActivationRequested') return 'activation';
  if (event.type === 'statusApplied' || event.type === 'statusTick' || event.type === 'statusExpired' || event.type === 'statusRemoved' || event.type === 'modifierApplied' || event.type === 'modifierExpired' || event.type === 'reactionTriggered' || event.type === 'reactionSuppressed') return 'status';
  if (event.type === 'resourceChanged' || event.type === 'regeneration') return 'resources';
  if (event.type === 'damage' || event.type === 'healing' || event.type === 'armorGained' || event.type === 'conversionResolved' || event.type === 'wrathTick' || event.type === 'battleEnd' || event.type === 'simulationError') return 'combat';
  return 'all';
}

function eventText(
  event: BattleEvent,
  content: BattleSandboxProps['content'],
  sideLabel: (combatantId: string) => string,
): string {
  const source = event.source && 'combatantId' in event.source ? event.source : undefined;
  const itemName = source?.definitionId ? content.getInventoryDefinition(source.definitionId)?.name ?? source.definitionId : 'Battle';
  const target = event.targetCombatantId ? sideLabel(event.targetCombatantId) : 'the arena';
  const amount = (name: string) => typeof event.data[name] === 'number' ? formatBattleMilli(Number(event.data[name])) : undefined;
  switch (event.type) {
    case 'activation': return `${itemName} ${event.data.activationKind === 'extra' ? 'received an extra activation' : 'activated'} for ${sideLabel(source?.combatantId ?? '')}.`;
    case 'activationRejected': return `${itemName} ${event.data.activationKind === 'extra' ? 'extra activation' : 'activation'} was rejected (${String(event.data.reason ?? 'rejected')}).`;
    case 'damage': return `${itemName} dealt ${amount('effectiveHpDamageMilli') ?? amount('rawAmountMilli') ?? '—'} effective damage to ${target}.`;
    case 'healing': return `${itemName} restored ${amount('effectiveHealingMilli') ?? '—'} health to ${target}.`;
    case 'armorGained': return `${itemName} generated ${amount('amountMilli') ?? '—'} armor for ${target}.`;
    case 'statusApplied': return `${String(event.data.status ?? 'Effect')} applied to ${target} (${String(event.data.stacksAdded ?? event.data.stacksTotal ?? 1)} stack).`;
    case 'statusTick': return event.data.healing === true
      ? `${String(event.data.status ?? 'Status')} restored ${amount('tickAmountMilli') ?? '—'} health to ${target}.`
      : `${String(event.data.status ?? 'Status')} ticked on ${target} for ${amount('tickAmountMilli') ?? amount('damageMilli') ?? '—'} damage.`;
    case 'statusExpired': return `${String(event.data.status ?? 'Status')} expired on ${target}.`;
    case 'statusRemoved': return `${String(event.data.status ?? 'Status')} · ${String(event.data.stacksRemoved ?? 'some')} stack(s) removed from ${target}.`;
    case 'modifierApplied': return `Activation-rate effect applied to ${target}.`;
    case 'modifierExpired': return `Activation-rate effect expired on ${target}.`;
    case 'resourceChanged': return `${sideLabel(event.targetCombatantId ?? source?.combatantId ?? '')} stamina changed to ${amount('staminaMilli') ?? '—'}.`;
    case 'regeneration': return `${sideLabel(event.targetCombatantId ?? source?.combatantId ?? '')} regenerated stamina.`;
    case 'reactionTriggered': return `${itemName} accepted ${String(event.data.trigger ?? 'a trigger')} after matching a simulator event.`;
    case 'reactionSuppressed': return `${itemName} ${String(event.data.trigger ?? 'reaction')} was suppressed (${String(event.data.reason ?? 'condition not met')}).`;
    case 'extraActivationRequested': return `${itemName} requested an extra activation for ${String(event.data.targetItemInstanceId ?? event.data.targetDefinitionId ?? 'a linked item')} (${String(event.data.result ?? event.data.requestResult ?? event.data.reason ?? 'queued')}).`;
    case 'conversionResolved': {
      const sourceType = String(event.data.conversionSource ?? event.data.sourceType ?? 'input');
      const input = typeof event.data.inputValue === 'number'
        ? sourceType === 'opponentStatusStacks' ? `${event.data.inputValue} stacks` : formatBattleMilli(Number(event.data.inputValue))
        : String(event.data.sourceValue ?? '—');
      const output = typeof event.data.outputMilli === 'number' ? formatBattleMilli(Number(event.data.outputMilli)) : amount('outputAmountMilli') ?? '—';
      return `${itemName} converted ${input} ${sourceType} → ${String(event.data.outputType ?? 'output')} ${output} for ${target}.`;
    }
    case 'wrathTick': return `Wrath damage affected ${target}.`;
    case 'simulationError': return `Simulator diagnostic: ${String(event.data.diagnostic ?? event.data.code ?? 'unknown error')}`;
    case 'battleEnd': return `Battle ended: ${String(event.data.outcome ?? 'complete')}.`;
    default: return `${event.type} · ${event.phase}`;
  }
}

function useStatEditor(
  label: string,
  value: number,
  scale: 1_000 | 100,
  places: number,
  invalidNegative: boolean,
  onCommit: (next: number) => void,
) {
  const [draft, setDraft] = useState(() => formatFixedUnits(value, scale, places));
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!focused) setDraft(formatFixedUnits(value, scale, places));
  }, [value, scale, places, focused]);
  const commit = () => {
    setFocused(false);
    const parsed = decimalToFixedUnits(draft, scale);
    if (parsed === undefined || (invalidNegative && parsed < 0)) {
      setError(`${label} must use at most ${places} decimal places and stay within the supported integer range.`);
      setDraft(formatFixedUnits(value, scale, places));
      return;
    }
    setError('');
    onCommit(parsed);
  };
  return { draft, setDraft, setFocused, commit, error };
}

function StatField({
  label, value, unit, scale, places, allowNegative = false, onChange,
}: {
  label: string; value: number; unit: string; scale: 1_000 | 100; places: number;
  allowNegative?: boolean; onChange: (value: number) => void;
}) {
  const state = useStatEditor(label, value, scale, places, !allowNegative, onChange);
  return <label className="ab-studio-stat-field">
    <span>{label}</span>
    <span className="ab-studio-stat-input"><input
      aria-label={`${label} (${unit})`}
      inputMode="decimal"
      value={state.draft}
      onFocus={() => state.setFocused(true)}
      onChange={event => state.setDraft(event.currentTarget.value)}
      onBlur={state.commit}
    /><small>{unit}</small></span>
    {state.error && <small className="ab-studio-field-error">{state.error}</small>}
  </label>;
}

function StatsEditor({
  side, label, stats, disabled, onStatsChange,
}: {
  side: StudioSide; label: string; stats: BaseCombatantStats; disabled: boolean;
  onStatsChange: BattleSandboxProps['onStatsChange'];
}) {
  const set = (key: keyof BaseCombatantStats, value: number) => onStatsChange(side, { ...stats, [key]: value });
  return <fieldset className="ab-studio-stats-editor" disabled={disabled}>
    <legend>{label} Base Stats</legend>
    <div className="ab-studio-stat-grid">
      <StatField label="Maximum health" value={stats.maxHpMilli} unit="HP" scale={1_000} places={3} onChange={value => set('maxHpMilli', value)} />
      <StatField label="Starting health" value={stats.startingHpMilli} unit="HP" scale={1_000} places={3} onChange={value => set('startingHpMilli', value)} />
      <StatField label="Maximum stamina" value={stats.maxStaminaMilli} unit="stamina" scale={1_000} places={3} onChange={value => set('maxStaminaMilli', value)} />
      <StatField label="Starting stamina" value={stats.startingStaminaMilli} unit="stamina" scale={1_000} places={3} onChange={value => set('startingStaminaMilli', value)} />
      <StatField label="Stamina regeneration" value={stats.staminaRegenerationPerSecondMilli} unit="/ second" scale={1_000} places={3} onChange={value => set('staminaRegenerationPerSecondMilli', value)} />
      <StatField label="Starting armor" value={stats.startingArmorMilli} unit="armor" scale={1_000} places={3} onChange={value => set('startingArmorMilli', value)} />
      <StatField label="Activation rate" value={stats.activationRateBps} unit="%" scale={100} places={2} allowNegative onChange={value => set('activationRateBps', value)} />
    </div>
  </fieldset>;
}

function ResourceLine({ label, current, max, kind }: { label: string; current: number; max: number; kind: 'health' | 'stamina' }) {
  const ratio = max > 0 ? Math.max(0, Math.min(1, current / max)) : 0;
  return <div className={`ab-studio-resource ${kind}`}>
    <div><span>{label}</span><strong>{formatBattleMilli(current)} / {formatBattleMilli(max)}</strong></div>
    <span className="ab-studio-resource-track"><span style={{ width: `${ratio * 100}%` }} /></span>
  </div>;
}

function BattleCombatantCard({
  snapshot, frame, timers, label, portrait, side, content, timeMs,
}: {
  snapshot: CombatantSnapshot; frame: BattleReplayFrame | undefined; timers: BattleReplayFrame['itemTimers'];
  label: string; portrait: string; side: 'hero' | 'opponent'; content: BattleSandboxProps['content']; timeMs: number;
}) {
  const current = frame?.combatants[snapshot.combatantId];
  const hp = current?.hpMilli ?? snapshot.resolvedStats.startingHpMilli;
  const stamina = current?.staminaMilli ?? snapshot.resolvedStats.startingStaminaMilli;
  const armor = current?.armorMilli ?? snapshot.resolvedStats.startingArmorMilli;
  const statuses = current?.statuses ?? [];
  return <article className={`ab-studio-duelist ${side}`}>
    <div className="ab-studio-duelist-title"><span>{side === 'hero' ? 'PLAYER BUILD' : 'OPPOSING BUILD'}</span><strong>{label}</strong></div>
    <div className="ab-studio-duelist-portrait"><img src={resolveAssetUrl(portrait)} alt={`${label} portrait`} /><span className="ab-studio-portrait-shade" /></div>
    <ResourceLine label="Health" current={hp} max={current?.maxHpMilli ?? snapshot.resolvedStats.maxHpMilli} kind="health" />
    <ResourceLine label="Stamina" current={stamina} max={current?.maxStaminaMilli ?? snapshot.resolvedStats.maxStaminaMilli} kind="stamina" />
    <div className="ab-studio-combat-readout"><span>Armor <b>{formatBattleMilli(armor)}</b></span><span>Rate <b>{formatFixedUnits(current?.activationRateBps ?? snapshot.resolvedStats.activationRateBps, 100, 2)}%</b></span></div>
    <div className="ab-studio-statuses" data-testid="ab-r2b-status-chips" aria-label={`${label} active effects`}>
      {statuses.length ? statuses.map(status => <span className={status.kind} key={status.key}>{status.label}{status.stacks > 1 ? ` ×${status.stacks}` : ''}{status.expiresAtMs !== undefined ? ` · ${Math.max(0, status.expiresAtMs - timeMs)}ms` : ''}{status.nextTickMs !== undefined ? ` · tick ${Math.max(0, status.nextTickMs - timeMs)}ms` : ''}</span>) : <i>No active effects</i>}
    </div>
    <div className="ab-studio-timers" aria-label={`${label} item activation timers`}>
      <strong>ITEM TIMERS</strong>
      {snapshot.activeItems.filter(item => item.cooldownMs !== undefined).map(item => {
        const timer = timers[replayTimerKey(snapshot.combatantId, item.instanceId)];
        const dueAt = timer?.dueAtMs ?? 0;
        const duration = Math.max(1, timer?.durationMs ?? item.cooldownMs ?? 1);
        const remaining = timer ? Math.max(0, dueAt - timeMs) : 0;
        const ratio = timer ? Math.max(0, Math.min(1, remaining / duration)) : 0;
        const name = content.getInventoryDefinition(item.definitionId)?.name ?? item.definitionId;
        const localRate = item.synergyBonuses?.activationRateBps ?? 0;
        return <div className="ab-studio-timer" key={replayTimerKey(snapshot.combatantId, item.instanceId)} data-item-id={item.instanceId} data-local-activation-rate-bps={localRate}>
          <span title={`${name} · ${item.instanceId} · global ${formatFixedUnits(snapshot.resolvedStats.activationRateBps, 100, 2)}% + local ${formatFixedUnits(localRate, 100, 2)}%`}>
            {name}<small>{localRate ? `local +${formatFixedUnits(localRate, 100, 2)}%` : 'global rate only'}</small>
          </span>
          <span className="ab-studio-timer-track"><i style={{ width: `${ratio * 100}%` }} /></span>
          <small>{timer && remaining > 0 ? secondsLabel(remaining) : 'Ready'}</small>
        </div>;
      })}
      {!snapshot.activeItems.some(item => item.cooldownMs !== undefined) && <i>No timed items</i>}
    </div>
  </article>;
}

function outcomeClass(result: BattleResult, heroId: string): string {
  if (result.outcome.type === 'simulationError') return 'error';
  if (result.outcome.type === 'draw' || result.outcome.type === 'timeout') return 'neutral';
  return result.outcome.winnerId === heroId ? 'victory' : 'loss';
}

function ResultSummary({
  session, heroLabel, opponentLabel, content,
}: { session: BattleSession; heroLabel: string; opponentLabel: string; content: BattleSandboxProps['content'] }) {
  const { result } = session;
  const isR2B = content.ruleset.version === R2B_RULESET_VERSION;
  const metric = (combatantId: string, key: keyof ItemBattleStats) => {
    return sumSafeAggregate(result.itemStats.filter(row => row.combatantId === combatantId)
      .map(row => typeof row[key] === 'number' ? row[key] as number : 0));
  };
  const showMetric = (value: number | undefined, fixedPoint: boolean) =>
    value === undefined ? 'Exceeds safe integer range' : fixedPoint ? formatBattleMilli(value) : value.toLocaleString('en-US');
  const sides = [
    { id: session.hero.combatantId, label: heroLabel },
    { id: session.opponent.combatantId, label: opponentLabel },
  ];
  return <section className="ab-studio-result" aria-label="Battle result">
    <header className={`ab-studio-result-heading ${outcomeClass(result, session.hero.combatantId)}`}>
      <div><span>SIMULATOR RESULT</span><strong>{battleOutcomeLabel(result, session.hero.combatantId)}</strong></div>
      <small>{secondsLabel(result.durationMs)} · {result.durationMs.toLocaleString('en-US')} ms</small>
    </header>
    {result.outcome.type === 'simulationError' && <p className="ab-studio-diagnostic"><b>{result.outcome.code}</b> · {result.outcome.diagnostic}</p>}
    <div className="ab-studio-result-sides">
      {sides.map(side => <section key={side.id}>
        <h4>{side.label}</h4>
        <div className="ab-studio-result-metrics">
          <span>Raw / effective damage <b>{showMetric(metric(side.id, 'rawDamageMilli'), true)} / {showMetric(metric(side.id, 'effectiveHpDamageMilli'), true)}</b></span>
          <span>Armor absorbed / generated <b>{showMetric(metric(side.id, 'armorAbsorbedMilli'), true)} / {showMetric(metric(side.id, 'armorGeneratedMilli'), true)}</b></span>
          <span>Effective healing <b>{showMetric(metric(side.id, 'effectiveHealingMilli'), true)}</b></span>
          <span>Overkill <b>{showMetric(metric(side.id, 'overkillMilli'), true)}</b></span>
          <span>Overheal <b>{showMetric(metric(side.id, 'overhealMilli'), true)}</b></span>
          <span>Accepted / rejected activations <b>{showMetric(metric(side.id, 'acceptedActivations'), false)} / {showMetric(metric(side.id, 'failedActivationAttempts'), false)}</b></span>
          <span>Status ticks / reactions <b>{showMetric(metric(side.id, 'statusTicks'), false)} / {showMetric(metric(side.id, 'reactions'), false)}</b></span>
          {isR2B && <span data-testid="ab-r2b-extra-activation">Regular / extra / rejected extra <b>{showMetric(metric(side.id, 'regularActivations'), false)} / {showMetric(metric(side.id, 'extraActivations'), false)} / {showMetric(metric(side.id, 'rejectedExtraActivations'), false)}</b></span>}
          {isR2B && <span>Accepted / suppressed reactions <b>{showMetric(metric(side.id, 'acceptedReactions'), false)} / {showMetric(metric(side.id, 'suppressedReactions'), false)}</b></span>}
          {isR2B && <span>Status stacks added / removed <b>{showMetric(metric(side.id, 'statusStacksAdded'), false)} / {showMetric(metric(side.id, 'statusStacksRemoved'), false)}</b></span>}
          {isR2B && <span>Conversions · input armor / healing / status stacks <b>{showMetric(metric(side.id, 'conversionCount'), false)} · {showMetric(metric(side.id, 'conversionInputArmorMilli'), true)} / {showMetric(metric(side.id, 'conversionInputHealingMilli'), true)} / {showMetric(metric(side.id, 'conversionInputStatusStacks'), false)}</b></span>}
          {isR2B && <span>Converted output <b>{showMetric(metric(side.id, 'conversionOutputMilli'), true)}</b></span>}
        </div>
        <div className="ab-studio-item-summary">
          {result.itemStats.filter(row => row.combatantId === side.id).map(row => <div key={`${row.combatantId}:${row.itemInstanceId}`}>
            <span>{content.getInventoryDefinition(row.definitionId)?.name ?? row.definitionId}<small>{row.itemInstanceId}</small></span>
            <b>{formatBattleMilli(row.effectiveHpDamageMilli)} effective dmg · {row.acceptedActivations}/{row.failedActivationAttempts} activations</b>
            <small>Overkill {formatBattleMilli(row.overkillMilli)} · overheal {formatBattleMilli(row.overhealMilli)} · armor {formatBattleMilli(row.armorGeneratedMilli)} · healing {formatBattleMilli(row.effectiveHealingMilli)}</small>
            {isR2B && <small data-r2b-item-counters>{row.regularActivations ?? 0} regular / {row.extraActivations ?? 0} extra / {row.rejectedExtraActivations ?? 0} rejected extra · {row.acceptedReactions ?? 0} accepted / {row.suppressedReactions ?? 0} suppressed · {row.conversionCount ?? 0} conversions</small>}
          </div>)}
          {!result.itemStats.some(row => row.combatantId === side.id) && <small>No active item contributions.</small>}
        </div>
      </section>)}
    </div>
  </section>;
}

function EventTimeline({
  batches, content, hero, opponent, onSeek,
}: {
  batches: readonly BattleReplayBatch[]; content: BattleSandboxProps['content'];
  hero: BattleSandboxProps['hero']; opponent: BattleSandboxProps['opponent']; onSeek: (timeMs: number) => void;
}) {
  const [filter, setFilter] = useState<EventFilter>('all');
  const labels = new Map([[hero.combatantId, hero.label], [opponent.combatantId, opponent.label]]);
  const sideLabel = (id: string) => labels.get(id) ?? (id || 'combatant');
  const recentCount = batches.reduce((total, batch) => total + batch.events.length, 0);
  return <section className="ab-studio-event-timeline" aria-label="Combat event timeline">
    <header><div><span>RECENT EVENT BATCHES</span><strong>Showing {recentCount} recent simulator events</strong></div>
      <label>Filter<select aria-label="Event filter" value={filter} onChange={event => setFilter(event.currentTarget.value as EventFilter)}>
        <option value="all">All</option><option value="combat">Combat</option><option value="activation">Activations</option><option value="status">Effects</option><option value="resources">Resources</option>
      </select></label>
    </header>
    <div className="ab-studio-event-list">
      {batches.map((batch, index) => {
        const matching = filter === 'all' ? batch.events : batch.events.filter(event => eventCategory(event) === filter);
        const shown = matching.slice(0, 16);
        return <details className="ab-studio-event-batch" key={`${batch.timeMs}:${index}`} open={index === batches.length - 1}>
          <summary className="ab-studio-event-seek" onClick={() => onSeek(batch.timeMs)}>
            <time>{timestampLabel(batch.timeMs)}</time><span>{matching.length} simultaneous events</span><i>Seek here</i>
          </summary>
          <div className="ab-studio-event-batch-rows">
            {shown.map(event => <article key={event.eventId}>
              <button type="button" className="ab-studio-event-row" onClick={() => onSeek(event.timeMs)}>
                <span>{eventText(event, content, sideLabel)}</span><small>{event.eventId}</small>
              </button>
              <details><summary>causal links</summary><small>event {event.eventId} · root {event.rootEventId}{event.parentEventId ? ` · parent ${event.parentEventId}` : ''}{event.targetCombatantId ? ` · target ${sideLabel(event.targetCombatantId)}` : ''}</small></details>
            </article>)}
            {matching.length > shown.length && <p className="ab-studio-muted">Showing {shown.length} of {matching.length} events in this timestamp batch.</p>}
            {!matching.length && <p className="ab-studio-muted">No events match this filter in this batch.</p>}
          </div>
        </details>;
      })}
      {!batches.length && <p className="ab-studio-muted">No simulator events have occurred by this replay time.</p>}
    </div>
  </section>;
}

const R2B_CHAIN_EVENT_TYPES = new Set([
  'reactionTriggered', 'reactionSuppressed', 'extraActivationRequested', 'conversionResolved',
  'statusApplied', 'statusTick', 'statusRemoved', 'statusExpired',
]);

function isR2BChainEvent(event: BattleEvent): boolean {
  return R2B_CHAIN_EVENT_TYPES.has(event.type) ||
    (event.type === 'activation' && event.data.activationKind === 'extra') ||
    (event.type === 'activationRejected' && event.data.activationKind === 'extra');
}

function eventScalarDetails(event: BattleEvent): readonly [string, string][] {
  const keys = [
    'trigger', 'triggerEventId', 'conditionsPassed', 'conditionResults', 'reason', 'priorResolution', 'chanceBps', 'chanceRollBps',
    'targetItemInstanceId', 'targetDefinitionId', 'requestResult', 'result', 'staminaCostMilli', 'staminaBeforeMilli', 'requiredMilli', 'availableMilli',
    'conversionSource', 'inputValue', 'sourceType', 'sourceValue', 'numerator', 'denominator', 'outputType', 'damageType', 'outputMilli', 'outputAmountMilli', 'target',
    'status', 'stacksAdded', 'stacksTotal', 'stacksBefore', 'stacksRemoved', 'stacksAfter', 'stacksAtTick',
    'tickAmountMilli', 'nextTickMs', 'expiresAtMs', 'sourceStatusIdentity',
  ] as const;
  return keys.flatMap(key => event.data[key] === undefined
    ? []
    : [[key, String(event.data[key])] as [string, string]]);
}

export function R2BChainInspector({
  result, timeMs, content, hero, opponent, onSeek,
}: {
  result: BattleResult; timeMs: number; content: BattleSandboxProps['content'];
  hero: BattleSandboxProps['hero']; opponent: BattleSandboxProps['opponent']; onSeek: (timeMs: number) => void;
}) {
  const events = useMemo(() => result.events.filter(isR2BChainEvent), [result]);
  let low = 0;
  let high = events.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (events[middle].timeMs <= timeMs) low = middle + 1;
    else high = middle;
  }
  const visible = events.slice(Math.max(0, low - 48), low);
  const roots = new Map<string, BattleEvent[]>();
  for (const event of visible) {
    const entries = roots.get(event.rootEventId) ?? [];
    entries.push(event);
    roots.set(event.rootEventId, entries);
  }
  const sideLabels = new Map([[hero.combatantId, hero.label], [opponent.combatantId, opponent.label]]);
  const sideLabel = (id: string) => sideLabels.get(id) ?? id;

  return <section className="ab-studio-chain-inspector" data-testid="ab-r2b-chain-inspector" aria-label="R2B trigger chain inspector">
    <header><div><span>R2B CAUSAL TRACE</span><strong>Trigger, status and conversion events</strong></div><small>{visible.length} recent simulator events · roots are grouped by causal ID</small></header>
    {[...roots.entries()].map(([rootId, chain]) => <details className="ab-studio-chain-root" key={rootId} open={roots.size === 1}>
      <summary><span>Root {rootId}</span><small>{chain.length} events · {timestampLabel(chain[0].timeMs)}–{timestampLabel(chain[chain.length - 1].timeMs)}</small></summary>
      <ol>
        {chain.map(event => {
          const source = event.source && 'combatantId' in event.source ? event.source : undefined;
          const details = eventScalarDetails(event);
          const conditionResults = typeof event.data.conditionResults === 'string' ? event.data.conditionResults : undefined;
          return <li key={event.eventId} data-testid="ab-r2b-chain-step" data-event-id={event.eventId} data-root-event-id={event.rootEventId} data-parent-event-id={event.parentEventId ?? ''} data-event-type={event.type}>
            <div className={`ab-studio-chain-step ${event.type}`}>
              <button type="button" onClick={() => onSeek(event.timeMs)} aria-label={`Seek to ${event.type} event ${event.eventId}`}>
                <time>{timestampLabel(event.timeMs)}</time><strong>{event.type}</strong>
              </button>
              <p>{eventText(event, content, sideLabel)}{source?.itemInstanceId ? ` · ${source.itemInstanceId}` : ''}</p>
              <small>event {event.eventId} · root {event.rootEventId}{event.parentEventId ? ` · parent ${event.parentEventId}` : ''}</small>
              {details.length > 0 && <dl>{details.filter(([key]) => key !== 'conditionResults').map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>}
              {conditionResults && <details className="ab-studio-chain-conditions"><summary>Condition evaluation</summary><pre>{conditionResults}</pre></details>}
            </div>
          </li>;
        })}
      </ol>
    </details>)}
    {visible.length === 0 && <p className="ab-studio-muted">No R2B trigger-chain events have occurred by this replay time.</p>}
  </section>;
}

function recentEventBatches(timeline: BattleReplayTimeline | null, timeMs: number): readonly BattleReplayBatch[] {
  if (!timeline?.batches.length) return [];
  let low = 0;
  let high = timeline.batches.length - 1;
  let lastVisible = -1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    if (timeline.batches[middle].timeMs <= timeMs) { lastVisible = middle; low = middle + 1; }
    else high = middle - 1;
  }
  const recent: BattleReplayBatch[] = [];
  let visibleRows = 0;
  for (let index = lastVisible; index >= 0 && visibleRows < 100 && recent.length < 24; index--) {
    const batch = timeline.batches[index];
    recent.push(batch);
    visibleRows += Math.min(batch.events.length, 16);
  }
  return recent.reverse();
}

function ResolvedBuildSummary({ label, snapshot, content }: { label: string; snapshot: CombatantSnapshot; content: BattleSandboxProps['content'] }) {
  const resolvedItems = snapshot.activeItems.map(item => {
    const definition = content.getInventoryDefinition(item.definitionId);
    const tier = content.getBattleItem(item.definitionId)?.tiers.find(record => record.tier === item.tier);
    const bonuses = item.synergyBonuses ?? { activationRateBps: 0, damageBonusBps: 0, armorBonusBps: 0, healingBonusBps: 0 };
    const cooldown = item.cooldownMs === undefined
      ? undefined
      : resolveEffectiveCooldownMs(item.cooldownMs, snapshot.resolvedStats.activationRateBps, bonuses.activationRateBps, content.ruleset.minCooldownMs);
    const tooltip = definition && tier ? makeItemTooltipData(definition, tier, item.placement.rotation, {
      bonuses,
      contributions: item.synergyContributions,
      resolvedItem: item,
      globalActivationRateBps: snapshot.resolvedStats.activationRateBps,
      effectiveCooldownMs: cooldown?.ok ? cooldown.value : undefined,
      statusDefinitions: content.ruleset.statusDefinitions,
    }) : undefined;
    return { item, definition, tier, bonuses, cooldown, tooltip };
  });
  return <div className="ab-studio-resolved-build">
    <strong>{label}</strong>
    <span>{formatBattleMilli(snapshot.resolvedStats.startingHpMilli)} / {formatBattleMilli(snapshot.resolvedStats.maxHpMilli)} HP</span>
    <span>{formatBattleMilli(snapshot.resolvedStats.startingStaminaMilli)} / {formatBattleMilli(snapshot.resolvedStats.maxStaminaMilli)} stamina</span>
    <span>{formatBattleMilli(snapshot.resolvedStats.startingArmorMilli)} armor · {formatFixedUnits(snapshot.resolvedStats.activationRateBps, 100, 2)}% global rate</span>
    {resolvedItems.some(({ item }) => item.synergyBonuses) && <details className="ab-studio-resolved-items" open>
      <summary>Resolved spatial modifiers · {resolvedItems.filter(({ item }) => item.synergyBonuses).length} placed items</summary>
      {resolvedItems.filter(({ item }) => item.synergyBonuses).map(({ item, definition, tier, bonuses, cooldown, tooltip }) => <article key={item.instanceId} data-item-id={item.instanceId}>
        <strong>{definition?.name ?? item.definitionId}</strong>
        {([
          ['activationRateBps', 'Item-local rate'],
          ['damageBonusBps', 'Direct damage'],
          ['armorBonusBps', 'Armor actions'],
          ['healingBonusBps', 'Healing actions'],
        ] as const).map(([stat, label]) => {
          const value = bonuses[stat];
          const presentation = resolveSynergyModifierPresentation(tier, stat, value);
          const stored = `${value > 0 ? '+' : ''}${formatFixedUnits(value, 100, 2)}%`;
          const effective = `${presentation.effectiveBps > 0 ? '+' : ''}${formatFixedUnits(presentation.effectiveBps, 100, 2)}%`;
          return <span key={stat}
            data-resolved-stat={stat}
            data-applicability={presentation.applicable ? 'applicable' : 'not-applicable'}
            data-base-bps="0"
            data-bonus-bps={value}
            data-effective-bps={presentation.effectiveBps}
            aria-label={`${label}: base 0%, stored bonus ${stored}, effective ${effective}${presentation.reason ? `, ${presentation.reason}` : ''}`}>
            {label} · base 0% + stored bonus {stored} → effective {effective}
            {presentation.reason && <small className="is-not-applicable">{presentation.reason}</small>}
          </span>;
        })}
        {item.cooldownMs !== undefined && cooldown?.ok && <span data-resolved-stat="cooldownMs" data-base-ms={item.cooldownMs} data-effective-ms={cooldown.value}>Timer · {formatFixedUnits(item.cooldownMs, 1_000, 3)}s → {formatFixedUnits(cooldown.value, 1_000, 3)}s</span>}
        {tooltip?.actionValues.map(value => <small key={value}>{value}</small>)}
        {item.synergyContributions?.map((entry, index) => <small key={`${entry.sourceInstanceId}:${entry.ruleId}:${entry.matchedInstanceId}:${index}`}>
          {entry.sourceInstanceId} · {entry.ruleId} · {entry.matchedInstanceId} → {entry.recipientInstanceId} · {formatFixedUnits(entry.amountBps, 100, 2)}% {entry.stat}
        </small>)}
      </article>)}
    </details>}
  </div>;
}

export function BattleSandbox(props: BattleSandboxProps) {
  const { content, hero, opponent, seed, setupRevision, onSeedChange, onStatsChange, onReplayLockChange } = props;
  const isR2BPackage = content.ruleset.version === R2B_RULESET_VERSION;
  const [seedDraft, setSeedDraft] = useState(String(seed));
  const [seedError, setSeedError] = useState('');
  const [session, setSession] = useState<BattleSession | null>(null);
  const [mode, setMode] = useState<'setup' | 'replay'>('setup');
  const [technicalError, setTechnicalError] = useState('');
  const [playing, setPlaying] = useState(false);
  const [timeMs, setTimeMs] = useState(0);
  const [speed, setSpeed] = useState<BattleSpeed>(1);
  const [sweepState, setSweepState] = useState<SweepState>({ status: 'idle' });
  const [sweepCount, setSweepCount] = useState<(typeof SWEEP_SIZES)[number]>(10);
  const timeRef = useRef(0);
  const workerRef = useRef<Worker | null>(null);
  const activeSweepRef = useRef(0);
  const replayLockRef = useRef(onReplayLockChange);

  useEffect(() => { replayLockRef.current = onReplayLockChange; }, [onReplayLockChange]);
  const build = useMemo(() => buildCheck(props), [content, hero, opponent]);
  const identity = useMemo(() => currentSetupIdentity(content, hero, opponent, seed), [content, hero, opponent, seed]);
  const setupFingerprint = useMemo(() => hashFingerprint(identity), [identity]);
  const stale = Boolean(session && (session.setupRevision !== setupRevision || session.setupIdentity !== identity));
  const replayLocked = Boolean(mode === 'replay' && session && !stale);
  const contentPackage = useMemo(() => contentPackageForWorker(content), [content]);

  useEffect(() => {
    setSeedDraft(String(seed));
    setSeedError('');
  }, [seed]);

  useEffect(() => {
    replayLockRef.current(replayLocked);
    return () => replayLockRef.current(false);
  }, [replayLocked]);

  useEffect(() => {
    if (stale) {
      setPlaying(false);
      setMode('setup');
      timeRef.current = 0;
      setTimeMs(0);
    }
  }, [stale]);

  useEffect(() => {
    if (!workerRef.current || sweepState.status !== 'running') return;
    const progress = sweepState.progress;
    workerRef.current.postMessage({ type: 'cancel', runId: activeSweepRef.current } satisfies SeedSweepWorkerMessage);
    setSweepState({ status: 'cancelling', progress });
  }, [identity]);

  useEffect(() => {
    if (!playing || !session || !replayLocked) return undefined;
    let request = 0;
    let previous = 0;
    let lastPublish = 0;
    const tick = (now: number) => {
      if (!previous) previous = now;
      const elapsed = Math.max(0, now - previous);
      previous = now;
      const next = advanceBattleReplayTime(timeRef.current, elapsed, speed, session.result.durationMs);
      timeRef.current = next;
      if (now - lastPublish >= 40 || next >= session.result.durationMs) {
        setTimeMs(next);
        lastPublish = now;
      }
      if (next >= session.result.durationMs) {
        setPlaying(false);
        return;
      }
      request = window.requestAnimationFrame(tick);
    };
    request = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(request);
  }, [playing, session, replayLocked, speed]);

  useEffect(() => () => {
    workerRef.current?.terminate();
    workerRef.current = null;
    replayLockRef.current(false);
  }, []);

  const timeline = useMemo(() => {
    if (!session) return null;
    return buildBattleReplayTimeline(session.result, [session.hero, session.opponent]);
  }, [session]);
  const frame = useMemo<BattleReplayFrame | undefined>(() => {
    if (!session || !timeline) return undefined;
    return deriveBattleReplayFrame(timeline, timeMs, session.result.durationMs);
  }, [session, timeline, timeMs]);
  const recentBatches = useMemo(() => recentEventBatches(timeline, timeMs), [timeline, timeMs]);

  const runBattle = () => {
    setTechnicalError('');
    if (seed < 0 || seed > UINT32_MAX || !Number.isSafeInteger(seed)) {
      setTechnicalError('Battle seed must be an unsigned 32-bit integer.');
      return;
    }
    if (!build.ok) {
      setTechnicalError(build.diagnostic);
      return;
    }
    const workload = validateStudioWorkload(content.ruleset, 1);
    if (!workload.ok) {
      setTechnicalError(workload.diagnostic);
      return;
    }
    const specResult = createBattleSpec(seed, build.hero, build.opponent, content);
    if (!specResult.ok) {
      setTechnicalError(`${specResult.code}: ${specResult.diagnostic}`);
      return;
    }
    const simulation = simulateBattle(specResult.value, content);
    if (!simulation.ok) {
      setTechnicalError(`${simulation.code}: ${simulation.diagnostic}`);
      setSession(null);
      setMode('setup');
      return;
    }
    setSession(Object.freeze({
      spec: specResult.value,
      result: simulation.value,
      hero: build.hero,
      opponent: build.opponent,
      setupRevision,
      setupIdentity: identity,
    }));
    timeRef.current = 0;
    setTimeMs(0);
    setPlaying(false);
    setMode('replay');
  };

  const setPlaybackTime = (next: number) => {
    const duration = session?.result.durationMs ?? 0;
    const clamped = Math.max(0, Math.min(next, duration));
    timeRef.current = clamped;
    setTimeMs(clamped);
  };
  const togglePlayback = () => {
    if (!session || !replayLocked) return;
    if (timeRef.current >= session.result.durationMs) setPlaybackTime(0);
    setPlaying(value => !value);
  };
  const restartPlayback = () => {
    if (!session || !replayLocked) return;
    setPlaybackTime(0);
    setPlaying(session.result.durationMs > 0);
  };
  const editSetup = () => {
    setPlaying(false);
    replayLockRef.current(false);
    setMode('setup');
  };

  const finishSeedInput = () => {
    const parsed = safeNumber(seedDraft);
    if (parsed === undefined || parsed < 0 || parsed > UINT32_MAX) {
      setSeedError('Seed must be an integer from 0 to 4,294,967,295.');
      setSeedDraft(String(seed));
      return;
    }
    setSeedError('');
    onSeedChange(parsed);
  };

  const handleStatsChange: BattleSandboxProps['onStatsChange'] = (side, stats) => onStatsChange(side, stats);

  const stopSweep = () => {
    const worker = workerRef.current;
    if (!worker || sweepState.status !== 'running') return;
    const progress = sweepState.progress;
    activeSweepRef.current++;
    worker.terminate();
    workerRef.current = null;
    setSweepState({ status: 'cancelled', progress });
  };

  const startSweep = (count: (typeof SWEEP_SIZES)[number]) => {
    if (!build.ok || mode === 'replay' || !Number.isSafeInteger(seed) || seed < 0 || seed > UINT32_MAX) return;
    const workload = validateStudioWorkload(content.ruleset, count);
    if (!workload.ok) {
      setSweepState({ status: 'error', diagnostic: workload.diagnostic });
      return;
    }
    workerRef.current?.terminate();
    const runId = activeSweepRef.current + 1;
    activeSweepRef.current = runId;
    setSweepCount(count);
    setSweepState({ status: 'running', progress: { completed: 0, total: count, currentSeed: seed } });
    try { makeSeedSequence(seed, count); }
    catch (error) {
      setSweepState({ status: 'error', diagnostic: error instanceof Error ? error.message : 'Invalid seed sequence.' });
      return;
    }
    const worker = new Worker(new URL('./sweepWorker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    worker.onmessage = (event: MessageEvent<SeedSweepWorkerReply>) => {
      if (event.data.runId !== activeSweepRef.current) return;
      if (event.data.type === 'progress') {
        const progress = event.data.progress;
        setSweepState(current => current.status === 'cancelling'
          ? { status: 'cancelling', progress }
          : { status: 'running', progress });
      } else if (event.data.type === 'complete') {
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        setSweepState({ status: 'complete', report: event.data.report });
      } else if (event.data.type === 'cancelled') {
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        setSweepState({ status: 'cancelled', progress: event.data.progress });
      } else {
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        setSweepState({ status: 'error', diagnostic: event.data.diagnostic });
      }
    };
    worker.onerror = event => {
      worker.terminate();
      if (workerRef.current === worker) workerRef.current = null;
      setSweepState({ status: 'error', diagnostic: event.message || 'Seed sweep worker failed.' });
    };
    worker.postMessage({
      type: 'run', runId, content: contentPackage,
      combatants: [build.hero, build.opponent], heroId: hero.combatantId,
      setupFingerprint, startingSeed: seed, count,
    } satisfies SeedSweepWorkerMessage);
  };

  const exportBattle = () => {
    if (!session) return;
    const contentText = JSON.stringify({
      schemaVersion: content.ruleset.version === R2B_RULESET_VERSION ? 'ab-r2b-battle-export-v1' : 'ab-r1c1-battle-export-v1',
      contentVersion: content.contentVersion,
      rulesetVersion: content.ruleset.version,
      spec: session.spec,
      result: JSON.parse(serializeBattleResult(session.result)),
    }, null, 2);
    downloadText(`${content.ruleset.version === R2B_RULESET_VERSION ? 'ab-r2b' : 'ab-r1c1'}-battle-${session.spec.seed}.json`, `${contentText}\n`, 'application/json');
  };
  const exportSweepJson = () => sweepState.status === 'complete' && downloadText(
    `${sweepState.report.schemaVersion === 'ab-r2b-seed-sweep-v2' ? 'ab-r2b' : 'ab-r1c1'}-seed-sweep-${sweepState.report.startingSeed}-${sweepState.report.seedCount}.json`,
    `${JSON.stringify(sweepState.report, null, 2)}\n`, 'application/json',
  );
  const exportSweepCsv = () => sweepState.status === 'complete' && downloadText(
    `${sweepState.report.schemaVersion === 'ab-r2b-seed-sweep-v2' ? 'ab-r2b' : 'ab-r1c1'}-seed-sweep-${sweepState.report.startingSeed}-${sweepState.report.seedCount}.csv`, resultCsv(sweepState.report), 'text/csv',
  );

  const liveFrame = frame;
  const previewError = build.ok ? '' : build.diagnostic;
  const sweepStale = sweepState.status === 'complete' && sweepState.report.setupFingerprint !== setupFingerprint;

  return <section className="ab-studio-battle-sandbox" aria-label="Battle simulator and replay">
    <header className="ab-studio-battle-header">
      <div><span>DETERMINISTIC SANDBOX</span><h2>{mode === 'replay' && session ? 'Battle Replay' : 'Battle Setup'}</h2></div>
      <div className="ab-studio-battle-actions">
        {mode === 'replay' && session && <button type="button" onClick={editSetup}>Return to Setup</button>}
        {mode === 'setup' && <button type="button" className="primary" disabled={!build.ok} onClick={runBattle}>Run Battle</button>}
      </div>
    </header>

    {technicalError && <p className="ab-studio-diagnostic" role="alert">Technical error · {technicalError}</p>}
    {stale && session && <p className="ab-studio-diagnostic" role="status">This result belongs to an earlier build or content version. Run a new battle to replace it.</p>}

    {mode === 'setup' && <div className="ab-studio-setup">
      <div className="ab-studio-duel-preview">
        <div className="ab-studio-portrait-pair"><img src={resolveAssetUrl(HERO_PORTRAIT)} alt="Hero class portrait" /><span>VS</span><img src={resolveAssetUrl(OPPONENT_PORTRAIT)} alt="Opponent portrait" /></div>
        <div className="ab-studio-duel-copy"><span>BUILD TEST · NO EXPEDITION STATE</span><strong>{hero.label} <i>versus</i> {opponent.label}</strong><p>{isR2BPackage ? 'R2B fixtures use the shared R1A/R2A geometry resolver and the deterministic trigger simulator; staging remains inactive.' : 'Board-placed items enter versioned snapshots and are resolved by the active content package; staging remains inactive.'}</p></div>
      </div>
      {props.fixtureScenarios && props.selectedFixtureScenario && props.onFixtureScenarioChange && <section className="ab-r2b-fixture-picker" data-testid="ab-r2b-selected-fixture" data-fixture-id={props.selectedFixtureScenario.id}>
        <label><span>R2B test fixture</span><select data-testid="ab-r2b-fixture-picker" aria-label="R2B test fixture" value={props.selectedFixtureScenario.id} onChange={event => props.onFixtureScenarioChange?.(event.currentTarget.value)}>
          {props.fixtureScenarios.map(scenario => <option key={scenario.id} value={scenario.id}>{scenario.name}</option>)}
        </select></label>
        <div><strong>{props.selectedFixtureScenario.name}</strong><p>{props.selectedFixtureScenario.description}</p></div>
        <small>Test hypothesis · not a balance approval · seed {props.selectedFixtureScenario.seed}</small>
      </section>}
      <div className="ab-studio-seed-row">
        <label>Deterministic seed <span><input aria-label="Battle seed" inputMode="numeric" value={seedDraft} onChange={event => setSeedDraft(event.currentTarget.value)} onBlur={finishSeedInput} onKeyDown={event => event.key === 'Enter' && finishSeedInput()} /><small>uint32</small></span></label>
        <p>Same content, builds and seed produce the same simulator result.</p>
        {seedError && <small role="alert">{seedError}</small>}
      </div>
      <div className="ab-studio-resolved-grid">
        {build.ok ? <><ResolvedBuildSummary label={hero.label} snapshot={build.hero} content={content} /><ResolvedBuildSummary label={opponent.label} snapshot={build.opponent} content={content} /></>
          : <p className="ab-studio-diagnostic" role="alert">Build validation · {previewError}</p>}
      </div>
      <div className="ab-studio-base-stats">
        <StatsEditor side="hero" label={hero.label} stats={hero.baseStats} disabled={false} onStatsChange={handleStatsChange} />
        <StatsEditor side="opponent" label={opponent.label} stats={opponent.baseStats} disabled={false} onStatsChange={handleStatsChange} />
      </div>
      <section className="ab-studio-sweep" aria-label="Seed sweep analysis">
        <div className="ab-studio-sweep-heading"><div><span>BOUNDED ANALYSIS</span><strong>Seed Sweep</strong></div><p>Uses the same immutable builds and deterministic simulator as a direct battle. R2B dynamic counters are versioned in the report; no event logs are retained.</p></div>
        <div className="ab-studio-sweep-actions">
          {SWEEP_SIZES.map(count => <button type="button" key={count} disabled={!build.ok || sweepState.status === 'running' || sweepState.status === 'cancelling'} aria-pressed={sweepCount === count} onClick={() => startSweep(count)}>{count} seeds</button>)}
          {(sweepState.status === 'running' || sweepState.status === 'cancelling') && <button type="button" className="danger" disabled={sweepState.status === 'cancelling'} onClick={stopSweep}>{sweepState.status === 'cancelling' ? 'Cancelling…' : 'Cancel'}</button>}
        </div>
        {sweepState.status === 'running' || sweepState.status === 'cancelling' ? <div className="ab-studio-sweep-progress" role="status">
          <progress value={sweepState.progress.completed} max={sweepState.progress.total} />
          <span>{sweepState.status === 'cancelling' ? 'Cancelling after the current battle' : 'Simulating'} · {sweepState.progress.completed}/{sweepState.progress.total} · next seed {sweepState.progress.currentSeed}</span>
        </div> : null}
        {sweepState.status === 'cancelled' && <p className="ab-studio-muted">Sweep cancelled after {sweepState.progress.completed} of {sweepState.progress.total} battles. Partial results are not presented as a completed sample.</p>}
        {sweepState.status === 'error' && <p className="ab-studio-diagnostic" role="alert">Seed sweep error · {sweepState.diagnostic}</p>}
        {sweepState.status === 'complete' ? <div className="ab-studio-sweep-results">
          {sweepStale && <p className="ab-studio-diagnostic" role="status">This aggregate belongs to a previous build or content version.</p>}
          <div className="ab-studio-sweep-result-bar"><b>{sweepState.report.attempted} seeds · denominator {sweepState.report.attempted}</b><span>{sweepState.report.validCompletedBattles} valid completed · median {sweepState.report.medianCompletedDurationMs === null ? '—' : `${sweepState.report.medianCompletedDurationMs.toLocaleString('en-US')} ms`}</span>
            <div>{sweepState.report.outcomes.victory} W · {sweepState.report.outcomes.defeat} L · {sweepState.report.outcomes.draw} D · {sweepState.report.outcomes.timeout} timeout · {sweepState.report.outcomes.error} errors</div>
          </div>
          <div className="ab-studio-sweep-downloads"><button type="button" onClick={exportSweepJson}>Export JSON</button><button type="button" onClick={exportSweepCsv}>Export CSV</button></div>
          <details><summary>First-seed direct comparison record · {sweepState.report.firstBattleSummary.seed}</summary><pre>{JSON.stringify(sweepState.report.firstBattleSummary, null, 2)}</pre></details>
          {sweepState.report.technicalErrorSamples.length > 0 && <details><summary>Technical failure samples ({sweepState.report.technicalErrorSamples.length})</summary>{sweepState.report.technicalErrorSamples.map(sample => <p key={`${sample.seed}:${sample.code}`}>Seed {sample.seed} · {sample.code} · {sample.diagnostic}</p>)}</details>}
          {sweepState.report.itemTotals.length > 0 && <details><summary>Per-item aggregate · milli values converted in export</summary><div className="ab-studio-sweep-items">{sweepState.report.schemaVersion === 'ab-r2b-seed-sweep-v2'
            ? sweepState.report.itemTotals.map(row => <p key={`${row.combatantId}:${row.itemInstanceId}`}>{row.combatantId} · {row.itemInstanceId} · {formatBattleMilli(row.effectiveHpDamageMilli)} effective damage · {row.acceptedActivations}/{row.rejectedActivations} activations · {row.regularActivations}/{row.extraActivations} regular/extra · {row.acceptedReactions}/{row.suppressedReactions} reactions · {row.conversionCount} conversions</p>)
            : sweepState.report.itemTotals.map(row => <p key={`${row.combatantId}:${row.itemInstanceId}`}>{row.combatantId} · {row.itemInstanceId} · {formatBattleMilli(row.effectiveHpDamageMilli)} effective damage · {row.acceptedActivations}/{row.rejectedActivations} activations</p>)}</div></details>}
        </div> : null}
      </section>
    </div>}

    {mode === 'replay' && session && <div className="ab-studio-replay">
      <div className="ab-studio-replay-topline"><span>SEED {session.spec.seed} · {session.spec.contentVersion}</span><span className={session.result.outcome.type === 'simulationError' ? 'error' : ''}>{battleOutcomeLabel(session.result, session.hero.combatantId)}</span></div>
      <div className="ab-studio-arena" style={{
        '--ab-studio-arena-wall': `url("${resolveAssetUrl(biomeVisuals.dungeon.wall)}")`,
        '--ab-studio-arena-floor': `url("${resolveAssetUrl(biomeVisuals.dungeon.floor)}")`,
      } as React.CSSProperties}>
        <BattleCombatantCard snapshot={session.hero} frame={liveFrame} timers={liveFrame?.itemTimers ?? {}} label={hero.label} portrait={HERO_PORTRAIT} side="hero" content={content} timeMs={timeMs} />
        <div className="ab-studio-arena-center"><span className="ab-studio-arena-sigil">✦</span><strong>{timestampLabel(timeMs)}</strong><small>SIMULATOR CLOCK</small></div>
        <BattleCombatantCard snapshot={session.opponent} frame={liveFrame} timers={liveFrame?.itemTimers ?? {}} label={opponent.label} portrait={OPPONENT_PORTRAIT} side="opponent" content={content} timeMs={timeMs} />
      </div>
      <div className="ab-studio-playback">
        <div className="ab-studio-playback-buttons">
          <button type="button" onClick={restartPlayback} disabled={!replayLocked || session.result.durationMs === 0}>Restart</button>
          <button type="button" className="primary" onClick={togglePlayback} disabled={!replayLocked || session.result.durationMs === 0}>{playing ? 'Pause' : 'Play'}</button>
          {([1, 2, 4] as const).map(value => <button type="button" key={value} aria-pressed={speed === value} onClick={() => setSpeed(value)}>{value}×</button>)}
          <button type="button" onClick={exportBattle}>Export Battle JSON</button>
        </div>
        <label className="ab-studio-seek"><span>{timestampLabel(timeMs)}</span><input aria-label="Seek battle replay" type="range" min={0} max={Math.max(1, session.result.durationMs)} step={1} value={Math.min(timeMs, session.result.durationMs)} onChange={event => { setPlaybackTime(Number(event.currentTarget.value)); setPlaying(false); }} /><span>{timestampLabel(session.result.durationMs)}</span></label>
      </div>
      <ResultSummary session={session} heroLabel={hero.label} opponentLabel={opponent.label} content={content} />
      {isR2BPackage && <R2BChainInspector result={session.result} timeMs={timeMs} content={content} hero={hero} opponent={opponent} onSeek={next => { setPlaybackTime(next); setPlaying(false); }} />}
      <EventTimeline batches={recentBatches} content={content} hero={hero} opponent={opponent} onSeek={next => { setPlaybackTime(next); setPlaying(false); }} />
      <div className="ab-studio-replay-footnote">Replay is a presentation of one immutable result. Playback speed and seeking do not change simulation output.</div>
    </div>}

    {mode === 'setup' && session && !stale && <div className="ab-studio-previous-result">
      <span>LAST RUN · {battleOutcomeLabel(session.result, session.hero.combatantId)} · seed {session.spec.seed}</span>
      <button type="button" onClick={() => { setMode('replay'); setPlaying(false); setPlaybackTime(0); }}>Open last replay</button>
    </div>}
  </section>;
}
