import React, { useMemo, useRef, useState } from 'react';
import {
  ContentRegistry,
  FIXTURE_CONTENT_INPUT,
  R2A_RULESET_VERSION,
  R2A_FIXTURE_CONTENT_INPUT,
  R2B_FIXTURE_CONTENT_INPUT,
  R2B_STUDIO_SCENARIOS,
  R2B_RULESET_VERSION,
  type BaseCombatantStats,
  type ContentPackageInput,
  type R2BStudioScenario,
} from '../../../autobattler/content';
import { createDefaultBaseCombatantStats, resolveCombatantSnapshot } from '../../../autobattler/build';
import { applyCommand, createInventoryState, validateInventoryState, type InventoryState } from '../../../autobattler/inventory';
import { resolveSynergyLayout } from '../../../autobattler/synergy';
import { classPortraits, getEnemyVisualPath } from '../../../data/assetRegistry';
import { resolveAssetUrl } from '../../../services/assetUrl';
import { createFixtureInventories, createR2aStudioInventories } from '../fixtureReplay';
import { InventoryEditor } from './inventory/InventoryEditor';
import { ContentEditor } from './content/ContentEditor';
import { BattleSandbox } from './battle/BattleSandbox';
import { exportStudioBuild, importStudioBuild } from './buildExchange';
import type { StudioSide } from './contracts';
import '../autobattler.css';
import './abStudio.css';

type StudioPanel = 'battle' | 'items' | 'build';
type MobileColumn = 'hero' | 'studio' | 'opponent';
const FALLBACK_FIXTURE_SEED = 0x4d4f544d;
const DEFAULT_R2B_SCENARIO = R2B_STUDIO_SCENARIOS[0];

export type StudioFixturePackage = 'r1b' | 'r2a' | 'r2b';

export function resolveStudioFixturePackage(search: string): StudioFixturePackage {
  const requested = new URLSearchParams(search).get('package');
  return requested === 'r1b' || requested === 'r2a' ? requested : 'r2b';
}

function cloneContentPackage(input: ContentPackageInput): ContentPackageInput {
  return JSON.parse(JSON.stringify(input)) as ContentPackageInput;
}

function downloadText(filename: string, value: string, type = 'application/json'): void {
  const blob = new Blob([value], { type: `${type};charset=utf-8` });
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(href), 0);
}

function buildR2bScenarioInventory(content: ContentRegistry, placements: R2BStudioScenario['theseus']['items']): InventoryState {
  let state = createInventoryState();
  for (const item of placements) {
    const placed = applyCommand(state, {
      type: 'Place',
      instance: { instanceId: item.instanceId, definitionId: item.definitionId, tier: item.tier },
      anchor: item.anchor,
      rotation: item.rotation,
    }, content.inventoryRegistry, content.inventoryRules);
    if (!placed.ok) throw new Error(`R2B fixture ${item.instanceId}: ${placed.code} — ${placed.diagnostic}`);
    state = placed.state;
  }
  return state;
}

function buildR2bScenarioInventories(content: ContentRegistry, scenario: R2BStudioScenario) {
  const heroInventory = buildR2bScenarioInventory(content, scenario.theseus.items);
  const opponentInventory = buildR2bScenarioInventory(content, scenario.gateward.items);
  const defaultStats = createDefaultBaseCombatantStats(content.ruleset);
  const opponentDefaults = { ...defaultStats, maxHpMilli: 82_000, startingHpMilli: 82_000, maxStaminaMilli: 55_000, startingStaminaMilli: 55_000 };
  return {
    heroInventory,
    opponentInventory,
    heroStats: { ...defaultStats, ...scenario.theseus.baseStats },
    opponentStats: { ...opponentDefaults, ...scenario.gateward.baseStats },
  };
}

export function createStudioInitialState(packageName: StudioFixturePackage) {
  const input = packageName === 'r1b'
    ? FIXTURE_CONTENT_INPUT
    : packageName === 'r2a' ? R2A_FIXTURE_CONTENT_INPUT : R2B_FIXTURE_CONTENT_INPUT;
  const validated = ContentRegistry.create(input);
  if (!validated.ok) throw new Error(`${packageName.toUpperCase()} test content is invalid: ${validated.diagnostic}`);
  const content = validated.value;
  if (packageName === 'r2b') {
    const builds = buildR2bScenarioInventories(content, DEFAULT_R2B_SCENARIO);
    return {
      input,
      content,
      heroInventory: builds.heroInventory,
      opponentInventory: builds.opponentInventory,
      heroStats: builds.heroStats,
      opponentStats: builds.opponentStats,
      seed: DEFAULT_R2B_SCENARIO.seed,
      message: 'R2B fixture build loaded. No battle has been run.',
    };
  }

  const builds = packageName === 'r2a' ? createR2aStudioInventories() : createFixtureInventories();
  const defaults = createDefaultBaseCombatantStats(content.ruleset);
  return {
    input,
    content,
    heroInventory: builds.heroInventory,
    opponentInventory: builds.enemyInventory,
    heroStats: defaults,
    opponentStats: {
      ...defaults,
      maxHpMilli: 82_000,
      startingHpMilli: 82_000,
      maxStaminaMilli: 55_000,
      startingStaminaMilli: 55_000,
    },
    seed: FALLBACK_FIXTURE_SEED,
    message: `${packageName.toUpperCase()} fixture build loaded. No battle has been run.`,
  };
}

export function ABStudio() {
  const packageName = typeof window === 'undefined' ? 'r2b' : resolveStudioFixturePackage(window.location.search);
  const initialStudio = useMemo(() => createStudioInitialState(packageName), [packageName]);

  const [content, setContent] = useState(initialStudio.content);
  const [appliedInput, setAppliedInput] = useState<ContentPackageInput>(() => cloneContentPackage(initialStudio.input));
  const [draft, setDraft] = useState<ContentPackageInput>(() => cloneContentPackage(initialStudio.input));
  const [heroInventory, setHeroInventory] = useState(initialStudio.heroInventory);
  const [opponentInventory, setOpponentInventory] = useState(initialStudio.opponentInventory);
  const [heroStats, setHeroStats] = useState<BaseCombatantStats>(initialStudio.heroStats);
  const [opponentStats, setOpponentStats] = useState<BaseCombatantStats>(initialStudio.opponentStats);
  const [seed, setSeed] = useState(initialStudio.seed);
  const [fixtureScenarioId, setFixtureScenarioId] = useState(DEFAULT_R2B_SCENARIO.id);
  const [setupRevision, setSetupRevision] = useState(0);
  const [boardResetTokens, setBoardResetTokens] = useState({ hero: 0, opponent: 0 });
  const [mobileColumn, setMobileColumn] = useState<MobileColumn>('studio');
  const [studioPanel, setStudioPanel] = useState<StudioPanel>('battle');
  const [replayLocked, setReplayLocked] = useState(false);
  const [applyDiagnostics, setApplyDiagnostics] = useState<readonly string[]>([]);
  const [workspaceMessage, setWorkspaceMessage] = useState(initialStudio.message);
  const buildInputRef = useRef<HTMLInputElement>(null);

  const draftValidation = useMemo(() => ContentRegistry.create(draft), [draft]);
  const hero: import('./contracts').StudioBuild = {
    combatantId: 'studio-theseus', label: 'Theseus', baseStats: heroStats, inventory: heroInventory,
  };
  const opponent: import('./contracts').StudioBuild = {
    combatantId: 'studio-gateward', label: 'Bronze Gateward', baseStats: opponentStats, inventory: opponentInventory,
  };
  const selectedFixtureScenario = R2B_STUDIO_SCENARIOS.find(scenario => scenario.id === fixtureScenarioId) ?? DEFAULT_R2B_SCENARIO;
  const isR2BPackage = content.ruleset.version === R2B_RULESET_VERSION;

  const heroSynergy = useMemo(() => resolveSynergyLayout(heroInventory, content), [heroInventory, content]);
  const opponentSynergy = useMemo(() => resolveSynergyLayout(opponentInventory, content), [opponentInventory, content]);
  const heroSnapshot = useMemo(() => resolveCombatantSnapshot({
    combatantId: hero.combatantId, baseStats: heroStats, inventory: heroInventory,
  }, content), [hero.combatantId, heroStats, heroInventory, content]);
  const opponentSnapshot = useMemo(() => resolveCombatantSnapshot({
    combatantId: opponent.combatantId, baseStats: opponentStats, inventory: opponentInventory,
  }, content), [opponent.combatantId, opponentStats, opponentInventory, content]);

  const markSetupChanged = () => setSetupRevision(revision => revision + 1);

  const updateInventory = (side: StudioSide, next: typeof heroInventory, label: string) => {
    if (replayLocked) return;
    if (side === 'hero') setHeroInventory(next);
    else setOpponentInventory(next);
    markSetupChanged();
    setWorkspaceMessage(`${side === 'hero' ? 'Hero' : 'Opponent'} build updated: ${label}.`);
  };

  const updateStats = (side: StudioSide, stats: BaseCombatantStats) => {
    if (replayLocked) return;
    if (side === 'hero') setHeroStats(stats);
    else setOpponentStats(stats);
    markSetupChanged();
  };

  const resetBoard = (side: StudioSide) => {
    if (replayLocked) return;
    const empty = createInventoryState();
    if (side === 'hero') setHeroInventory(empty);
    else setOpponentInventory(empty);
    setBoardResetTokens(current => ({ ...current, [side]: current[side] + 1 }));
    markSetupChanged();
    setWorkspaceMessage(`${side === 'hero' ? 'Hero' : 'Opponent'} board cleared to an empty 6×5 inventory.`);
  };

  const applyFixtureScenario = (scenarioId: string) => {
    if (replayLocked || !isR2BPackage) return;
    const scenario = R2B_STUDIO_SCENARIOS.find(candidate => candidate.id === scenarioId);
    if (!scenario) return;
    try {
      const fixture = buildR2bScenarioInventories(content, scenario);
      const heroCheck = validateInventoryState(fixture.heroInventory, content.inventoryRegistry, content.inventoryRules);
      const opponentCheck = validateInventoryState(fixture.opponentInventory, content.inventoryRegistry, content.inventoryRules);
      if (!heroCheck.ok) throw new Error(heroCheck.diagnostic);
      if (!opponentCheck.ok) throw new Error(opponentCheck.diagnostic);
      const heroSnapshot = resolveCombatantSnapshot({ combatantId: hero.combatantId, baseStats: fixture.heroStats, inventory: heroCheck.value }, content);
      const opponentSnapshot = resolveCombatantSnapshot({ combatantId: opponent.combatantId, baseStats: fixture.opponentStats, inventory: opponentCheck.value }, content);
      if (!heroSnapshot.ok) throw new Error(heroSnapshot.diagnostic);
      if (!opponentSnapshot.ok) throw new Error(opponentSnapshot.diagnostic);
      setHeroInventory(heroSnapshot.value.inventory);
      setOpponentInventory(opponentSnapshot.value.inventory);
      setHeroStats(fixture.heroStats);
      setOpponentStats(fixture.opponentStats);
      setSeed(scenario.seed);
      setFixtureScenarioId(scenario.id);
      setBoardResetTokens(tokens => ({ hero: tokens.hero + 1, opponent: tokens.opponent + 1 }));
      markSetupChanged();
      setWorkspaceMessage(`Loaded R2B fixture: ${scenario.name}. ${scenario.description}`);
    } catch (error) {
      setWorkspaceMessage(`R2B fixture rejected: ${error instanceof Error ? error.message : 'invalid fixture build'}`);
    }
  };

  const restoreFixtureBuilds = () => {
    if (replayLocked) return;
    let restoredHeroInventory: InventoryState;
    let restoredOpponentInventory: InventoryState;
    let restoredHeroStats: BaseCombatantStats;
    let restoredOpponentStats: BaseCombatantStats;
    let restoredSeed = FALLBACK_FIXTURE_SEED;
    if (isR2BPackage) {
      try {
        const fixture = buildR2bScenarioInventories(content, selectedFixtureScenario);
        restoredHeroInventory = fixture.heroInventory;
        restoredOpponentInventory = fixture.opponentInventory;
        restoredHeroStats = fixture.heroStats;
        restoredOpponentStats = fixture.opponentStats;
        restoredSeed = selectedFixtureScenario.seed;
      } catch (error) {
        setWorkspaceMessage(`Fixture reset blocked by current content: ${error instanceof Error ? error.message : 'invalid R2B fixture'}`);
        return;
      }
    } else {
      const fixtureBuilds = content.ruleset.version === R2A_RULESET_VERSION
        ? createR2aStudioInventories()
        : createFixtureInventories();
      restoredHeroInventory = fixtureBuilds.heroInventory;
      restoredOpponentInventory = fixtureBuilds.enemyInventory;
      restoredHeroStats = createDefaultBaseCombatantStats(content.ruleset);
      restoredOpponentStats = {
        ...createDefaultBaseCombatantStats(content.ruleset),
        maxHpMilli: 82_000,
        startingHpMilli: 82_000,
        maxStaminaMilli: 55_000,
        startingStaminaMilli: 55_000,
      };
    }
    const heroCheck = validateInventoryState(restoredHeroInventory, content.inventoryRegistry, content.inventoryRules);
    const opponentCheck = validateInventoryState(restoredOpponentInventory, content.inventoryRegistry, content.inventoryRules);
    if (!heroCheck.ok || !opponentCheck.ok) {
      setWorkspaceMessage(`Fixture reset blocked by current content: ${!heroCheck.ok ? heroCheck.diagnostic : !opponentCheck.ok ? opponentCheck.diagnostic : 'invalid inventory'}`);
      return;
    }
    const heroSnapshot = resolveCombatantSnapshot({ combatantId: hero.combatantId, baseStats: restoredHeroStats, inventory: heroCheck.value }, content);
    const opponentSnapshot = resolveCombatantSnapshot({ combatantId: opponent.combatantId, baseStats: restoredOpponentStats, inventory: opponentCheck.value }, content);
    if (!heroSnapshot.ok || !opponentSnapshot.ok) {
      setWorkspaceMessage(`Fixture reset blocked by current rules: ${!heroSnapshot.ok ? heroSnapshot.diagnostic : !opponentSnapshot.ok ? opponentSnapshot.diagnostic : 'invalid combatant stats'}`);
      return;
    }
    setHeroInventory(heroSnapshot.value.inventory);
    setOpponentInventory(opponentSnapshot.value.inventory);
    setHeroStats(restoredHeroStats);
    setOpponentStats(restoredOpponentStats);
    setSeed(restoredSeed);
    setBoardResetTokens(tokens => ({ hero: tokens.hero + 1, opponent: tokens.opponent + 1 }));
    markSetupChanged();
    setWorkspaceMessage(isR2BPackage
      ? `R2B test build restored: ${selectedFixtureScenario.name}.`
      : `Validated ${content.ruleset.version} fixture builds restored.`);
  };

  const applyContentDraft = () => {
    if (replayLocked) return;
    if (!draftValidation.ok) {
      setApplyDiagnostics([`${draftValidation.code}: ${draftValidation.diagnostic}`]);
      return;
    }
    if (draft.contentVersion === content.contentVersion && JSON.stringify(draft) !== JSON.stringify(appliedInput)) {
      setApplyDiagnostics(['Edited content requires a new explicit contentVersion before it can be applied.']);
      return;
    }
    const nextContent = draftValidation.value;
    const heroCheck = validateInventoryState(heroInventory, nextContent.inventoryRegistry, nextContent.inventoryRules);
    const opponentCheck = validateInventoryState(opponentInventory, nextContent.inventoryRegistry, nextContent.inventoryRules);
    const diagnostics = [
      !heroCheck.ok ? `Hero inventory conflict: ${heroCheck.diagnostic}` : '',
      !opponentCheck.ok ? `Opponent inventory conflict: ${opponentCheck.diagnostic}` : '',
    ].filter(Boolean);
    if (diagnostics.length) {
      setApplyDiagnostics(diagnostics);
      return;
    }
    if (!heroCheck.ok || !opponentCheck.ok) return;
    const nextHero = resolveCombatantSnapshot({ combatantId: hero.combatantId, baseStats: heroStats, inventory: heroCheck.value }, nextContent);
    const nextOpponent = resolveCombatantSnapshot({ combatantId: opponent.combatantId, baseStats: opponentStats, inventory: opponentCheck.value }, nextContent);
    if (!nextHero.ok || !nextOpponent.ok) {
      setApplyDiagnostics([
        !nextHero.ok ? `Hero build conflict: ${nextHero.diagnostic}` : '',
        !nextOpponent.ok ? `Opponent build conflict: ${nextOpponent.diagnostic}` : '',
      ].filter(Boolean));
      return;
    }
    setContent(nextContent);
    setHeroInventory(nextHero.value.inventory);
    setOpponentInventory(nextOpponent.value.inventory);
    setAppliedInput(cloneContentPackage(draft));
    setApplyDiagnostics([]);
    setBoardResetTokens(tokens => ({ hero: tokens.hero + 1, opponent: tokens.opponent + 1 }));
    markSetupChanged();
    setWorkspaceMessage(`Applied validated test content ${nextContent.contentVersion}.`);
  };

  const resetDraft = () => {
    setDraft(cloneContentPackage(appliedInput));
    setApplyDiagnostics([]);
    setWorkspaceMessage(`Unapplied edits discarded. Active content is ${content.contentVersion}.`);
  };

  const importContentDraft = (value: ContentPackageInput) => {
    const validation = ContentRegistry.create(value);
    if (!validation.ok) {
      setWorkspaceMessage(`Content import rejected: ${validation.code} — ${validation.diagnostic}`);
      return;
    }
    setDraft(cloneContentPackage(value));
    setApplyDiagnostics([]);
    setWorkspaceMessage(`Validated content draft ${validation.value.contentVersion} imported as test data. Apply it only after resolving inventory conflicts.`);
  };

  const importBuildFile = async (file?: File) => {
    if (!file) return;
    if (replayLocked) {
      setWorkspaceMessage('Build import is unavailable while a replay session is open. Return to setup first.');
      return;
    }
    if (file.size > 1_048_576) {
      setWorkspaceMessage('Build import rejected: file exceeds the 1 MiB limit.');
      return;
    }
    let text: string;
    try { text = await file.text(); }
    catch { setWorkspaceMessage('Build import failed: the selected file could not be read.'); return; }
    const parsed = importStudioBuild(text, content);
    if (!parsed.ok) {
      setWorkspaceMessage(`Build import rejected: ${parsed.diagnostic}`);
      return;
    }
    setHeroInventory(parsed.value.hero.inventory);
    setOpponentInventory(parsed.value.opponent.inventory);
    setHeroStats(parsed.value.hero.baseStats);
    setOpponentStats(parsed.value.opponent.baseStats);
    setSeed(parsed.value.seed);
    setBoardResetTokens(tokens => ({ hero: tokens.hero + 1, opponent: tokens.opponent + 1 }));
    markSetupChanged();
    setWorkspaceMessage(`Build configuration imported against ${content.contentVersion}.`);
  };

  const exportBuild = () => {
    const encoded = exportStudioBuild(hero, opponent, seed, content);
    if (!encoded.ok) {
      setWorkspaceMessage(`Build export rejected: ${encoded.diagnostic}`);
      return;
    }
    downloadText(`motm-build-${seed}.json`, encoded.value);
    setWorkspaceMessage('Validated two-board test build exported as JSON.');
  };

  const exportContent = () => {
    const validation = ContentRegistry.create(draft);
    if (!validation.ok) {
      setWorkspaceMessage(`Content export rejected: ${validation.code} — ${validation.diagnostic}`);
      return;
    }
    downloadText(`motm-content-${draft.contentVersion}.json`, JSON.stringify(draft, null, 2));
    setWorkspaceMessage(`Validated test content ${draft.contentVersion} exported.`);
  };

  return <main className="ab-shell ab-studio" data-ab-studio>
    <header className="ab-studio-header">
      <a className="ab-studio-brand" href={import.meta.env.BASE_URL || '/'} aria-label="Return to the FPS menu">
        <img src={resolveAssetUrl(classPortraits.PALADIN)} alt="" />
        <span><strong>MAZE OF THE MINOTAUR</strong><small>DEVELOPMENT STUDIO · TEST DATA</small></span>
      </a>
      <nav className="ab-studio-nav" aria-label="Studio workspace">
        <button type="button" aria-pressed={studioPanel === 'battle'} onClick={() => setStudioPanel('battle')}>Battle</button>
        <button type="button" aria-pressed={studioPanel === 'items'} onClick={() => setStudioPanel('items')} disabled={replayLocked} title={replayLocked ? 'Return to setup before editing content.' : undefined}>Item Studio</button>
        <button type="button" aria-pressed={studioPanel === 'build'} onClick={() => setStudioPanel('build')} disabled={replayLocked} title={replayLocked ? 'Return to setup before importing another build.' : undefined}>Build Files</button>
      </nav>
      <div className="ab-studio-header-actions">
        <button type="button" onClick={restoreFixtureBuilds} disabled={replayLocked}>Restore fixture builds</button>
        <a href={`${import.meta.env.BASE_URL || '/'}?mode=ab-preview`}>Fixed Preview</a>
      </div>
    </header>

    <nav className="ab-studio-mobile-nav" aria-label="Studio panels">
      {(['hero', 'studio', 'opponent'] as const).map(column => <button key={column} type="button" aria-pressed={mobileColumn === column} onClick={() => setMobileColumn(column)}>
        {column === 'hero' ? 'Hero Board' : column === 'opponent' ? 'Opponent Board' : studioPanel === 'battle' ? 'Battle' : studioPanel === 'items' ? 'Item Studio' : 'Build Files'}
      </button>)}
    </nav>

    <div className={`ab-studio-layout mobile-${mobileColumn}`}>
      <section className="ab-studio-side ab-studio-hero" aria-label="Hero build">
        <CombatantCard side="hero" portrait={classPortraits.PALADIN} name="Theseus" subtitle="Ariadne’s Champion" stats={heroStats} locked={replayLocked} />
        <InventoryEditor side="hero" label="Hero" content={content} state={heroInventory} synergyResolution={heroSynergy} resolvedSnapshot={heroSnapshot.ok ? heroSnapshot.value : undefined} readOnly={replayLocked} resetToken={boardResetTokens.hero}
          onStateChange={(state, label) => updateInventory('hero', state, label)} onResetBoard={() => resetBoard('hero')} />
      </section>

      <section className="ab-studio-center" aria-label="Studio workspace">
        {studioPanel === 'battle' && <BattleSandbox
          key="battle-sandbox"
          content={content}
          hero={hero}
          opponent={opponent}
          seed={seed}
          setupRevision={setupRevision}
          fixtureScenarios={isR2BPackage ? R2B_STUDIO_SCENARIOS : undefined}
          selectedFixtureScenario={isR2BPackage ? selectedFixtureScenario : undefined}
          onFixtureScenarioChange={applyFixtureScenario}
          onSeedChange={next => { setSeed(next); markSetupChanged(); }}
          onStatsChange={updateStats}
          onReplayLockChange={setReplayLocked}
        />}
        {studioPanel === 'items' && <ContentEditor
          draft={draft}
          appliedVersion={content.contentVersion}
          readOnly={replayLocked}
          validation={draftValidation}
          applyDiagnostics={applyDiagnostics}
          onDraftChange={setDraft}
          onApply={applyContentDraft}
          onReset={resetDraft}
          onImport={importContentDraft}
          onExport={exportContent}
        />}
        {studioPanel === 'build' && <BuildExchangePanel
          message={workspaceMessage}
          onExport={exportBuild}
          onImport={() => buildInputRef.current?.click()}
          locked={replayLocked}
          seed={seed}
          contentVersion={content.contentVersion}
          rulesetVersion={content.ruleset.version}
        />}
      </section>

      <section className="ab-studio-side ab-studio-opponent" aria-label="Opponent build">
        <CombatantCard side="opponent" portrait={getEnemyVisualPath('bronze_gateward') ?? '/assets/maze/enemies/bronze_gateward.png'} name="Bronze Gateward" subtitle="Labyrinth Guardian · Test Build" stats={opponentStats} locked={replayLocked} />
        <InventoryEditor side="opponent" label="Opponent" content={content} state={opponentInventory} synergyResolution={opponentSynergy} resolvedSnapshot={opponentSnapshot.ok ? opponentSnapshot.value : undefined} readOnly={replayLocked} resetToken={boardResetTokens.opponent}
          onStateChange={(state, label) => updateInventory('opponent', state, label)} onResetBoard={() => resetBoard('opponent')} />
        <div className="ab-studio-geometry-note"><strong>{isR2BPackage ? 'AB-R2B · Dynamic reactions' : content.ruleset.version === R2A_RULESET_VERSION ? 'AB-R2A · Static synergies' : 'AB-R1B · Deterministic combat'}</strong><span>{isR2BPackage ? 'Spatial selectors use the shared R1A/R2A resolver; staging never triggers effects or grants bonuses.' : content.ruleset.version === R2A_RULESET_VERSION ? 'Rule previews use the shared resolver. Staged items are inactive.' : 'Item placement and combat use the active validated package.'}</span></div>
      </section>
    </div>

    <footer className="ab-studio-footer">
      <span className="ab-studio-status" role="status" aria-live="polite">{workspaceMessage}</span>
      <span className="ab-studio-versions">CONTENT {content.contentVersion} · RULESET {content.ruleset.version}</span>
      <span className="ab-studio-local-label">LOCAL TEST DATA · NO FPS SAVE ACCESS</span>
    </footer>
    <input ref={buildInputRef} className="ab-studio-file-input" type="file" accept="application/json,.json" onChange={event => { void importBuildFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} aria-label="Import build configuration" />
  </main>;
}

function CombatantCard({
  side, portrait, name, subtitle, stats, locked,
}: {
  side: StudioSide; portrait: string; name: string; subtitle: string; stats: BaseCombatantStats; locked: boolean;
}) {
  const image = resolveAssetUrl(portrait);
  return <article className={`ab-studio-combatant ${side}`}>
    <div className="ab-studio-portrait"><img src={image} alt={`${name} portrait`} draggable={false} /></div>
    <div className="ab-studio-combatant-copy">
      <small>{side === 'hero' ? 'HERO BUILD' : 'OPPONENT BUILD'} {locked ? '· LOCKED FOR REPLAY' : ''}</small>
      <h2>{name}</h2><em>{subtitle}</em>
      <div className="ab-studio-stats">
        <span>HP <b>{(stats.startingHpMilli / 1000).toFixed(1)} / {(stats.maxHpMilli / 1000).toFixed(1)}</b></span>
        <span>STAMINA <b>{(stats.startingStaminaMilli / 1000).toFixed(1)} / {(stats.maxStaminaMilli / 1000).toFixed(1)}</b></span>
        <span>ARMOR <b>{(stats.startingArmorMilli / 1000).toFixed(1)}</b></span>
        <span>BASE RATE <b>{(stats.activationRateBps / 100).toFixed(2)}%</b></span>
      </div>
    </div>
  </article>;
}

function BuildExchangePanel({
  message, onExport, onImport, locked, seed, contentVersion, rulesetVersion,
}: {
  message: string; onExport: () => void; onImport: () => void; locked: boolean; seed: number; contentVersion: string; rulesetVersion: string;
}) {
  return <section className="ab-studio-exchange">
    <span className="ab-studio-kicker">SANDBOX CONFIGURATION</span>
    <h1>Build Files</h1>
    <p>Exchange a versioned test setup with both R1A inventory states, validated combatant stats and its deterministic seed. No game save is read or written.</p>
    <div className="ab-studio-exchange-meta"><span>Content <b>{contentVersion}</b></span><span>Ruleset <b>{rulesetVersion}</b></span><span>Seed <b>{seed}</b></span></div>
    <div className="ab-studio-exchange-actions">
      <button type="button" onClick={onExport}>Export two-board JSON</button>
      <button type="button" onClick={onImport} disabled={locked}>Import build JSON</button>
    </div>
    <div className="ab-studio-exchange-message" role="status">{message}</div>
    <p className="ab-studio-schema-note">Schema: <code>motm-ab-r1c1-build</code> v1 · 1 MiB maximum · imports are validated before the workspace changes.</p>
  </section>;
}

export default ABStudio;
