import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ContentRegistry,
  type BattleEffect,
  type BattleItemTier,
  type BattleSynergyRule,
  type BattleSynergyStat,
  type CombatAction,
  type ContentPackageInput,
  type EffectTrigger,
  type InventoryItemDefinition,
} from '../../../../autobattler/content';
import { AFFINITIES, KINDS, RARITIES, validateFootprint } from '../../../../autobattler/inventory';
import { resolveAssetUrl } from '../../../../services/assetUrl';
import { FIXTURE_ITEM_ARTWORK } from '../../itemArtwork';
import type { ContentEditorProps } from '../contracts';
import {
  bpsPercentText,
  defaultEffect,
  findBattleItem,
  findTier,
  milliText,
  parseHumanMilli,
  parsePercentBps,
  validateEditableGeometry,
} from './contentModel';
import './content-editor.css';

const MAX_IMPORT_BYTES = 1_048_576;
const SUPPORTED_TRIGGERS: readonly EffectTrigger[] = ['onActivate', 'onOwnHit', 'onDamageTaken'];
const ACTION_TYPES = ['damage', 'heal', 'grantArmor', 'applyStatus', 'modifyStat', 'gainResource'] as const;
type ActionType = typeof ACTION_TYPES[number];
const SYNERGY_STATS: readonly BattleSynergyStat[] = ['activationRateBps', 'damageBonusBps', 'armorBonusBps', 'healingBonusBps'];

function safeId(value: string) {
  return value.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'test_item';
}

function nextUniqueId(seed: string, ids: readonly string[]) {
  const taken = new Set(ids);
  let id = safeId(seed);
  if (!taken.has(id)) return id;
  let suffix = 2;
  while (taken.has(`${id}_${suffix}`)) suffix++;
  return `${id}_${suffix}`;
}

function cloneDefinition(definition: InventoryItemDefinition, id: string, name: string): InventoryItemDefinition {
  return {
    ...definition,
    id,
    name,
    affinities: [...definition.affinities],
    footprint: definition.footprint.map(cell => ({ ...cell })),
    ...(definition.synergyMarkers && { synergyMarkers: definition.synergyMarkers.map(cell => ({ ...cell })) }),
  };
}

function cloneBattleItem(item: NonNullable<ReturnType<typeof findBattleItem>>, definitionId: string) {
  return {
    definitionId,
    tiers: item.tiers.map(tier => ({
      ...tier,
      ...(tier.passiveBonuses && { passiveBonuses: { ...tier.passiveBonuses } }),
      ...(tier.synergies && { synergies: tier.synergies.map(rule => ({
        ...rule, selector: { ...rule.selector }, modifier: { ...rule.modifier },
      })) }),
      effects: tier.effects.map(effect => ({ ...effect, action: { ...effect.action } as CombatAction })),
    })),
  };
}

function newSynergy(id: string): BattleSynergyRule {
  return {
    id,
    selector: { geometry: 'adjacent' },
    recipient: 'source',
    modifier: { stat: 'activationRateBps', operation: 'addPerMatch', amountBps: 500 },
  };
}

function defaultBattleItem(definitionId: string) {
  return {
    definitionId,
    tiers: [{ tier: 1, cooldownMs: 1_000, initialDelayMs: 0, staminaCostMilli: 0, effects: [defaultEffect()] }],
  };
}

function useExactDecimal(value: number | undefined, format: (value: number | undefined) => string, parse: (value: string) => number | undefined, onCommit: (value: number) => void) {
  const [text, setText] = useState(() => format(value));
  const lastValue = useRef(value);
  useEffect(() => {
    if (lastValue.current !== value) {
      lastValue.current = value;
      setText(format(value));
    }
  }, [value, format]);
  const onChange = (next: string) => setText(next);
  const onBlur = () => {
    const parsed = parse(text);
    if (parsed === undefined) setText(format(value));
    else {
      lastValue.current = parsed;
      onCommit(parsed);
      setText(format(parsed));
    }
  };
  return { text, onChange, onBlur };
}

const formatMilli = (value: number | undefined) => milliText(value);
const parseMilli = (value: string) => parseHumanMilli(value);
const formatBps = (value: number | undefined) => bpsPercentText(value);
const parseBps = (value: string) => parsePercentBps(value, true);

function MilliField({ label, value, onValue, hint }: { label: string; value: number | undefined; onValue: (value: number) => void; hint?: string }) {
  const field = useExactDecimal(value, formatMilli, parseMilli, onValue);
  return <label className="abce-field"><span>{label} <small>units</small></span><input type="text" inputMode="decimal" value={field.text} onChange={event => field.onChange(event.target.value)} onBlur={field.onBlur} aria-label={`${label} in units`} /><small className="abce-unit-hint">{hint ?? '0.001 precision'}</small></label>;
}

function PercentField({ label, value, onValue, allowNegative = false }: { label: string; value: number | undefined; onValue: (value: number) => void; allowNegative?: boolean }) {
  const parser = (value: string) => parsePercentBps(value, allowNegative);
  const field = useExactDecimal(value, formatBps, parser, onValue);
  return <label className="abce-field"><span>{label} <small>%</small></span><input type="text" inputMode="decimal" value={field.text} onChange={event => field.onChange(event.target.value)} onBlur={field.onBlur} aria-label={`${label} percent`} /><small className="abce-unit-hint">0.01% precision</small></label>;
}

function IntegerField({ label, value, onValue, unit, min = 0 }: { label: string; value: number | undefined; onValue: (value: number) => void; unit: string; min?: number }) {
  const [text, setText] = useState(String(value ?? min));
  const old = useRef(value);
  useEffect(() => {
    if (old.current !== value) {
      old.current = value;
      setText(String(value ?? min));
    }
  }, [value, min]);
  const commit = () => {
    if (!/^\d+$/.test(text)) { setText(String(value ?? min)); return; }
    const parsed = Number(text);
    if (!Number.isSafeInteger(parsed) || parsed < min) { setText(String(value ?? min)); return; }
    old.current = parsed;
    onValue(parsed);
    setText(String(parsed));
  };
  return <label className="abce-field"><span>{label} <small>{unit}</small></span><input type="text" inputMode="numeric" value={text} onChange={event => setText(event.target.value)} onBlur={commit} aria-label={`${label} ${unit}`} /></label>;
}

function actionForType(type: ActionType): CombatAction {
  switch (type) {
    case 'damage': return { type, target: 'opponent', damageType: 'physical', amountMilli: 1_000 };
    case 'heal': return { type, target: 'self', amountMilli: 1_000 };
    case 'grantArmor': return { type, target: 'self', amountMilli: 1_000 };
    case 'applyStatus': return { type, target: 'opponent', status: 'burn', stacks: 1, damagePerStackMilli: 1_000, tickIntervalMs: 1_000, durationMs: 3_000 };
    case 'modifyStat': return { type, target: 'self', stat: 'activationRateBps', amountBps: 1_000, durationMs: 2_000, stacking: 'refresh' };
    case 'gainResource': return { type, target: 'self', resource: 'stamina', amountMilli: 1_000 };
  }
}

function EffectEditor({ effect, onChange, onRemove }: { effect: BattleEffect; onChange: (effect: BattleEffect) => void; onRemove: () => void }) {
  const action = effect.action;
  const replaceAction = (nextAction: CombatAction) => onChange({ ...effect, action: nextAction });
  const changeActionType = (type: ActionType) => replaceAction(actionForType(type));
  const amountField = (label: string, amount: number, patch: (value: number) => CombatAction) => <MilliField label={label} value={amount} onValue={value => replaceAction(patch(value))} />;
  return <article className="abce-effect">
    <div className="abce-effect-head"><strong>Effect {effect.id}</strong><button type="button" className="abce-quiet" onClick={onRemove} aria-label={`Remove effect ${effect.id}`}>Remove</button></div>
    <div className="abce-form-grid abce-effect-grid">
      <label className="abce-field"><span>Effect ID</span><input value={effect.id} onChange={event => onChange({ ...effect, id: event.target.value })} /></label>
      <label className="abce-field"><span>Trigger</span><select value={effect.trigger} onChange={event => onChange({ ...effect, trigger: event.target.value as EffectTrigger })}>{SUPPORTED_TRIGGERS.map(trigger => <option key={trigger} value={trigger}>{trigger}</option>)}</select></label>
      <label className="abce-field"><span>Action</span><select value={action.type} onChange={event => changeActionType(event.target.value as ActionType)}>{ACTION_TYPES.map(type => <option key={type} value={type}>{type}</option>)}</select></label>
      {'target' in action && <label className="abce-field"><span>Target</span><select value={action.target} onChange={event => replaceAction({ ...action, target: event.target.value as 'self' | 'opponent' } as CombatAction)}><option value="self">self</option><option value="opponent">opponent</option></select></label>}
      {action.type === 'damage' && <>
        <label className="abce-field"><span>Damage type</span><select value={action.damageType} onChange={event => replaceAction({ ...action, damageType: event.target.value as 'physical' | 'magic' | 'true' })}><option value="physical">physical</option><option value="magic">magic</option><option value="true">true</option></select></label>
        {'amountMilli' in action ? amountField('Damage', action.amountMilli, amountMilli => ({ ...action, amountMilli })) : <>
          {amountField('Minimum damage', action.minAmountMilli, minAmountMilli => ({ ...action, minAmountMilli }))}
          {amountField('Maximum damage', action.maxAmountMilli, maxAmountMilli => ({ ...action, maxAmountMilli }))}
        </>}
        <label className="abce-check"><input type="checkbox" checked={'allowReactions' in action ? action.allowReactions ?? true : true} onChange={event => replaceAction({ ...action, allowReactions: event.target.checked } as CombatAction)} /> Allow reactions</label>
        <button type="button" className="abce-quiet" onClick={() => replaceAction('amountMilli' in action
          ? { type: 'damage', target: action.target, damageType: action.damageType, minAmountMilli: action.amountMilli, maxAmountMilli: action.amountMilli, ...(action.allowReactions !== undefined && { allowReactions: action.allowReactions }) }
          : { type: 'damage', target: action.target, damageType: action.damageType, amountMilli: action.minAmountMilli, ...(action.allowReactions !== undefined && { allowReactions: action.allowReactions }) })}>{'amountMilli' in action ? 'Use range' : 'Use fixed amount'}</button>
      </>}
      {(action.type === 'heal' || action.type === 'grantArmor' || action.type === 'gainResource') && amountField(action.type === 'heal' ? 'Healing' : action.type === 'grantArmor' ? 'Armor granted' : 'Stamina gained', action.amountMilli, amountMilli => ({ ...action, amountMilli }))}
      {action.type === 'applyStatus' && <>
        <IntegerField label="Burn stacks" unit="stacks" min={1} value={action.stacks} onValue={stacks => replaceAction({ ...action, stacks })} />
        {amountField('Damage per stack', action.damagePerStackMilli, damagePerStackMilli => ({ ...action, damagePerStackMilli }))}
        <IntegerField label="Tick interval" unit="ms" min={1} value={action.tickIntervalMs} onValue={tickIntervalMs => replaceAction({ ...action, tickIntervalMs })} />
        <IntegerField label="Duration" unit="ms" min={1} value={action.durationMs} onValue={durationMs => replaceAction({ ...action, durationMs })} />
      </>}
      {action.type === 'modifyStat' && <>
        <PercentField label="Activation rate change" value={action.amountBps} onValue={amountBps => replaceAction({ ...action, amountBps })} allowNegative />
        <IntegerField label="Duration" unit="ms" min={1} value={action.durationMs} onValue={durationMs => replaceAction({ ...action, durationMs })} />
        <span className="abce-static-note">Stacking: refresh</span>
      </>}
    </div>
  </article>;
}

export function ContentEditor({ draft, appliedVersion, validation: parentValidation, applyDiagnostics, onDraftChange, onApply, onReset, onImport, onExport, readOnly }: ContentEditorProps) {
  const [selectedId, setSelectedId] = useState(draft.inventoryDefinitions[0]?.id ?? '');
  const [search, setSearch] = useState('');
  const [tierNumber, setTierNumber] = useState(1);
  const [shape, setShape] = useState<InventoryItemDefinition['footprint']>([]);
  const [markers, setMarkers] = useState<InventoryItemDefinition['synergyMarkers']>([]);
  const [geometryMode, setGeometryMode] = useState<'shape' | 'markers'>('shape');
  const [importError, setImportError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const definitions = draft.inventoryDefinitions;
  const selected = definitions.find(definition => definition.id === selectedId) ?? definitions[0];
  const selectedBattleItem = selected ? findBattleItem(draft, selected.id) : undefined;
  const tier = selected && findTier(draft, selected.id, tierNumber);
  const currentGeometry = selected ? validateEditableGeometry(shape, markers) : null;
  const localValidation = useMemo(() => ContentRegistry.create(draft), [draft]);
  const validation = localValidation.ok ? parentValidation ?? localValidation : localValidation;
  const filtered = definitions.filter(definition => `${definition.name} ${definition.id} ${definition.kind}`.toLowerCase().includes(search.toLowerCase()));
  const shapeKeys = new Set(shape.map(cell => `${cell.x},${cell.y}`));
  const markerKeys = new Set((markers ?? []).map(cell => `${cell.x},${cell.y}`));

  useEffect(() => {
    if (!selectedId || !definitions.some(definition => definition.id === selectedId)) setSelectedId(definitions[0]?.id ?? '');
  }, [selectedId, definitions]);
  useEffect(() => {
    if (!selected) return;
    setShape(selected.footprint.map(cell => ({ ...cell })));
    setMarkers((selected.synergyMarkers ?? []).map(cell => ({ ...cell })));
  }, [selected?.id, selected?.footprint, selected?.synergyMarkers]);
  useEffect(() => {
    if (!selectedBattleItem?.tiers.some(candidate => candidate.tier === tierNumber)) {
      const firstTier = selectedBattleItem?.tiers[0]?.tier ?? 1;
      setTierNumber(firstTier);
    }
  }, [selectedBattleItem, tierNumber]);

  const updateDraft = (next: ContentPackageInput) => onDraftChange(next);
  const updateDefinition = (patch: Partial<InventoryItemDefinition>) => {
    if (!selected) return;
    updateDraft({ ...draft, inventoryDefinitions: definitions.map(definition => definition.id === selected.id ? { ...definition, ...patch } : definition) });
  };
  const updateTier = (patch: Partial<BattleItemTier>) => {
    if (!selected) return;
    updateDraft({ ...draft, battleItems: draft.battleItems.map(item => item.definitionId !== selected.id ? item : {
      ...item,
      tiers: item.tiers.map(current => current.tier === tierNumber ? { ...current, ...patch } : current),
    }) });
  };
  const changeDefinitionId = (id: string, name: string) => {
    if (!selected) return;
    const oldId = selected.id;
    updateDraft({
      ...draft,
      inventoryDefinitions: [...definitions.map(definition => definition.id === oldId ? { ...definition, id, name } : definition)],
      battleItems: draft.battleItems.map(item => item.definitionId === oldId ? { ...item, definitionId: id } : item),
    });
    setSelectedId(id);
  };
  const toggleAffinity = (affinity: typeof AFFINITIES[number]) => {
    if (!selected) return;
    const next = selected.affinities.includes(affinity)
      ? selected.affinities.filter(value => value !== affinity)
      : [...selected.affinities, affinity];
    updateDefinition({ affinities: next });
  };
  const toggleCell = (x: number, y: number) => {
    const key = `${x},${y}`;
    if (geometryMode === 'shape') setShape(current => current.some(cell => `${cell.x},${cell.y}` === key)
      ? current.filter(cell => `${cell.x},${cell.y}` !== key)
      : [...current, { x, y }]);
    else setMarkers(current => (current ?? []).some(cell => `${cell.x},${cell.y}` === key)
      ? (current ?? []).filter(cell => `${cell.x},${cell.y}` !== key)
      : [...(current ?? []), { x, y }]);
  };
  const applyGeometry = () => {
    if (!selected || !currentGeometry?.ok) return;
    updateDefinition({
      footprint: currentGeometry.value.footprint,
      ...(currentGeometry.value.markers.length ? { synergyMarkers: currentGeometry.value.markers } : { synergyMarkers: undefined }),
    });
  };
  const toggleTimed = (timed: boolean) => {
    if (!tier) return;
    if (timed && tier.cooldownMs === undefined) updateTier({ cooldownMs: 1_000, initialDelayMs: 0, staminaCostMilli: 0, passiveBonuses: undefined, effects: [] });
    if (!timed && tier.cooldownMs !== undefined) updateTier({ cooldownMs: undefined, initialDelayMs: undefined, staminaCostMilli: 0, passiveBonuses: { startingArmorMilli: 0 }, effects: [] });
  };
  const addTier = () => {
    if (!selected || !selectedBattleItem) return;
    const nextTier = [1, 2, 3, 4, 5].find(candidate => !selectedBattleItem.tiers.some(existing => existing.tier === candidate));
    if (!nextTier) return;
    const source = selectedBattleItem.tiers.find(candidate => candidate.tier === nextTier - 1) ?? selectedBattleItem.tiers[selectedBattleItem.tiers.length - 1];
    const newTier = source ? {
      ...source,
      tier: nextTier,
      ...(source.synergies && { synergies: source.synergies.map(rule => ({ ...rule, selector: { ...rule.selector }, modifier: { ...rule.modifier } })) }),
      effects: source.effects.map(effect => ({ ...effect, action: { ...effect.action } as CombatAction })),
    } : {
      tier: nextTier, cooldownMs: 1_000, initialDelayMs: 0, staminaCostMilli: 0, effects: [],
    };
    updateDraft({ ...draft, battleItems: draft.battleItems.map(item => item.definitionId !== selected.id ? item : { ...item, tiers: [...item.tiers, newTier].sort((a, b) => a.tier - b.tier) }) });
    setTierNumber(nextTier);
  };
  const addEffect = () => {
    if (!tier) return;
    const effects = [...tier.effects, defaultEffect(`effect_${tier.effects.length + 1}`)];
    updateTier({ effects });
  };
  const updateEffect = (index: number, next: BattleEffect) => {
    if (!tier) return;
    updateTier({ effects: tier.effects.map((effect, effectIndex) => effectIndex === index ? next : effect) });
  };
  const removeEffect = (index: number) => {
    if (!tier) return;
    updateTier({ effects: tier.effects.filter((_, effectIndex) => effectIndex !== index) });
  };
  const updateSynergy = (index: number, next: BattleSynergyRule) => {
    if (!tier) return;
    updateTier({ synergies: (tier.synergies ?? []).map((rule, ruleIndex) => ruleIndex === index ? next : rule) });
  };
  const addSynergy = () => {
    if (!tier) return;
    const rules = tier.synergies ?? [];
    updateTier({ synergies: [...rules, newSynergy(`synergy_${rules.length + 1}`)] });
  };
  const removeSynergy = (index: number) => {
    if (!tier) return;
    updateTier({ synergies: (tier.synergies ?? []).filter((_, ruleIndex) => ruleIndex !== index) });
  };
  const appendCopy = () => {
    if (!selected) return;
    const id = nextUniqueId(`${selected.id}_copy`, definitions.map(definition => definition.id));
    const name = `${selected.name} Copy`;
    const definition = cloneDefinition(selected, id, name);
    const battleItem = selectedBattleItem ? cloneBattleItem(selectedBattleItem, id) : defaultBattleItem(id);
    updateDraft({ ...draft, inventoryDefinitions: [...definitions, definition], battleItems: [...draft.battleItems, battleItem] });
    setSelectedId(id);
  };
  const createItem = () => {
    const id = nextUniqueId('test_item', definitions.map(definition => definition.id));
    const definition: InventoryItemDefinition = {
      id,
      name: 'New Test Item',
      kind: 'relic',
      rarity: 'common',
      affinities: [],
      footprint: [{ x: 0, y: 0 }],
    };
    const battleItem = defaultBattleItem(id);
    updateDraft({ ...draft, inventoryDefinitions: [...definitions, definition], battleItems: [...draft.battleItems, battleItem] });
    setSelectedId(id);
  };
  const importFile = async (file?: File) => {
    setImportError('');
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) { setImportError('Content files are limited to 1 MiB.'); return; }
    try {
      const value: unknown = JSON.parse(await file.text());
      const validation = ContentRegistry.create(value);
      if (!validation.ok) {
        setImportError(`Content import rejected: ${validation.code} — ${validation.diagnostic}. No draft was changed.`);
        return;
      }
      onImport(value as ContentPackageInput);
      setSearch('');
    } catch (error) {
      setImportError(error instanceof Error ? `Import failed: ${error.message}` : 'Import failed: malformed JSON.');
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  return <section className="abce-panel" aria-label="Item content studio">
    <header className="abce-header">
      <div><span className="abce-eyebrow">TEST CONTENT · LOCAL DRAFT</span><h2>Item Studio</h2><p>Validated R2A static synergy rules and R1B combat actions. Draft changes stay unapplied until applied.</p></div>
      <div className="abce-top-actions">
        <button type="button" onClick={createItem} disabled={readOnly}>New item</button>
        <button type="button" onClick={appendCopy} disabled={readOnly || !selected}>Duplicate</button>
      </div>
    </header>

    <div className="abce-toolbar">
      <label className="abce-version"><span>Content version</span><input value={draft.contentVersion} disabled={readOnly} onChange={event => updateDraft({ ...draft, contentVersion: event.target.value })} /></label>
      <div className="abce-file-actions">
        <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={event => { void importFile(event.target.files?.[0]); }} />
        <button type="button" className="abce-quiet" disabled={readOnly} onClick={() => fileInput.current?.click()}>Import JSON</button>
        <button type="button" className="abce-quiet" disabled={readOnly} onClick={onExport}>Export JSON</button>
      </div>
    </div>
    {importError && <p className="abce-error" role="alert">{importError}</p>}

    <div className="abce-workspace">
      <aside className="abce-catalog">
        <label className="abce-search"><span>Catalog</span><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search item or kind" aria-label="Search content catalog" /></label>
        <div className="abce-catalog-list" role="listbox" aria-label="Item catalog">
          {filtered.map(definition => <button key={definition.id} type="button" role="option" aria-selected={selected?.id === definition.id} className={selected?.id === definition.id ? 'is-selected' : ''} onClick={() => { setSelectedId(definition.id); setTierNumber(1); }}>
            <span className="abce-catalog-icon">{definition.iconAssetId && FIXTURE_ITEM_ARTWORK[definition.iconAssetId] ? <img src={resolveAssetUrl(FIXTURE_ITEM_ARTWORK[definition.iconAssetId])} alt="" /> : <b>{definition.name.slice(0, 1)}</b>}</span>
            <span className="abce-catalog-name"><strong>{definition.name}</strong><small>{definition.kind} · {definition.rarity}</small></span>
          </button>)}
          {!filtered.length && <p className="abce-empty">No matching items.</p>}
        </div>
      </aside>

      <div className="abce-editor">
        {!selected ? <div className="abce-empty">No content definitions. Create a test item to begin.</div> : <>
          <section className="abce-section">
            <div className="abce-section-title"><h3>Identity & geometry</h3><span>{selected.id}</span></div>
            <div className="abce-form-grid">
              <label className="abce-field"><span>Stable ID</span><input value={selected.id} disabled aria-label="Stable item ID" /><small className="abce-unit-hint">IDs are immutable once created.</small></label>
              <label className="abce-field"><span>Display name</span><input value={selected.name} disabled={readOnly} onChange={event => updateDefinition({ name: event.target.value })} /></label>
              <label className="abce-field"><span>Kind</span><select value={selected.kind} disabled={readOnly} onChange={event => updateDefinition({ kind: event.target.value as InventoryItemDefinition['kind'] })}>{KINDS.map(kind => <option key={kind} value={kind}>{kind}</option>)}</select></label>
              <label className="abce-field"><span>Rarity</span><select value={selected.rarity} disabled={readOnly} onChange={event => updateDefinition({ rarity: event.target.value as InventoryItemDefinition['rarity'] })}>{RARITIES.map(rarity => <option key={rarity} value={rarity}>{rarity}</option>)}</select></label>
              <label className="abce-field"><span>Local icon ID</span><select value={selected.iconAssetId ?? ''} disabled={readOnly} onChange={event => updateDefinition({ iconAssetId: event.target.value || undefined })}><option value="">Fallback art</option>{Object.keys(FIXTURE_ITEM_ARTWORK).map(id => <option key={id} value={id}>{id}</option>)}</select><small className="abce-unit-hint">Registered local preview/game icons only</small></label>
            </div>
            <fieldset className="abce-affinities"><legend>Affinities <small>tags used only by declared rules</small></legend><div>{AFFINITIES.map(affinity => <label key={affinity}><input type="checkbox" checked={selected.affinities.includes(affinity)} disabled={readOnly} onChange={() => toggleAffinity(affinity)} />{affinity}</label>)}</div></fieldset>
            <div className="abce-shape-tools">
              <div><strong>Footprint editor</strong><small>Connected integer cells · no mirroring</small></div>
              <div className="abce-shape-modes"><button type="button" aria-pressed={geometryMode === 'shape'} disabled={readOnly} onClick={() => setGeometryMode('shape')}>Shape</button><button type="button" aria-pressed={geometryMode === 'markers'} disabled={readOnly} onClick={() => setGeometryMode('markers')}>Markers</button></div>
            </div>
            <div className="abce-shape-grid" role="group" aria-label={`${geometryMode} geometry cells`}>
              {Array.from({ length: 36 }, (_, index) => {
                const x = index % 6;
                const y = Math.floor(index / 6);
                const key = `${x},${y}`;
                const active = geometryMode === 'shape' ? shapeKeys.has(key) : markerKeys.has(key);
                return <button key={key} type="button" className={`${active ? 'is-active' : ''} ${shapeKeys.has(key) ? 'has-shape' : ''} ${markerKeys.has(key) ? 'has-marker' : ''}`} aria-label={`${geometryMode} cell ${x}, ${y}${active ? ', active' : ''}`} aria-pressed={active} disabled={readOnly} onClick={() => toggleCell(x, y)}>{shapeKeys.has(key) ? '◆' : markerKeys.has(key) ? '✦' : ''}</button>;
              })}
            </div>
            <div className="abce-shape-footer"><span>{shape.length} shape cells · {(markers ?? []).length} markers · 90° rotations supported</span><button type="button" disabled={readOnly || !currentGeometry?.ok} onClick={applyGeometry}>Apply geometry</button></div>
            {currentGeometry && !currentGeometry.ok && <p className="abce-error" role="alert">Geometry rejected: {currentGeometry.diagnostic}</p>}
            <p className="abce-static-note">Markers define target cells for marked rules. They award no automatic bonus by themselves.</p>
          </section>

          <section className="abce-section">
            <div className="abce-section-title"><h3>Battle data</h3><span>versioned content validator</span></div>
            {!selectedBattleItem || !tier ? <p className="abce-error">No matching battle item or tier. Add a linked item record before applying this draft.</p> : <>
              <div className="abce-tier-row"><div className="abce-tier-tabs" role="tablist" aria-label="Item tier">{[1, 2, 3, 4, 5].map(level => <button key={level} type="button" role="tab" aria-selected={tierNumber === level} className={tierNumber === level ? 'is-active' : ''} disabled={!selectedBattleItem.tiers.some(itemTier => itemTier.tier === level)} onClick={() => setTierNumber(level)}>Tier {['I', 'II', 'III', 'IV', 'V'][level - 1]}</button>)}</div><button type="button" className="abce-quiet" disabled={readOnly || selectedBattleItem.tiers.length >= 5} onClick={addTier}>Add tier</button></div>
              <div className="abce-mode-row"><button type="button" aria-pressed={tier.cooldownMs !== undefined} disabled={readOnly} onClick={() => toggleTimed(true)}>Timed item</button><button type="button" aria-pressed={tier.cooldownMs === undefined} disabled={readOnly} onClick={() => toggleTimed(false)}>Passive item</button></div>
              {tier.cooldownMs !== undefined ? <>
                <div className="abce-form-grid">
                  <IntegerField label="Cooldown" unit="ms" min={1} value={tier.cooldownMs} onValue={cooldownMs => updateTier({ cooldownMs })} />
                  <IntegerField label="Initial delay" unit="ms" min={0} value={tier.initialDelayMs ?? 0} onValue={initialDelayMs => updateTier({ initialDelayMs })} />
                  <MilliField label="Stamina cost" value={tier.staminaCostMilli ?? 0} onValue={staminaCostMilli => updateTier({ staminaCostMilli })} />
                </div>
                <div className="abce-effects-heading"><strong>Effects</strong><button type="button" className="abce-quiet" disabled={readOnly} onClick={addEffect}>Add effect</button></div>
                {tier.effects.map((effect, index) => <EffectEditor key={`${selected.id}-${tierNumber}-${index}`} effect={effect} onChange={next => updateEffect(index, next)} onRemove={() => removeEffect(index)} />)}
                {!tier.effects.length && <p className="abce-static-note">This timed item has no actions. Add an effect if the activation should change combat state.</p>}
              </> : <div className="abce-form-grid">
                <MilliField label="Starting armor" value={tier.passiveBonuses?.startingArmorMilli ?? 0} onValue={startingArmorMilli => updateTier({ passiveBonuses: { ...tier.passiveBonuses, startingArmorMilli } })} />
                <PercentField label="Activation rate" value={tier.passiveBonuses?.activationRateBps ?? 0} onValue={activationRateBps => updateTier({ passiveBonuses: { ...tier.passiveBonuses, activationRateBps } })} allowNegative />
              </div>}
              <div className="abce-effects-heading abce-synergies-heading"><strong>Static spatial synergies <small>R2A · no reaction chains</small></strong><button type="button" className="abce-quiet" disabled={readOnly} onClick={addSynergy}>Add rule</button></div>
              {(tier.synergies ?? []).map((rule, index) => <article className="abce-effect abce-synergy-rule" key={`${selected.id}-${tierNumber}-${rule.id}-${index}`} data-synergy-rule={rule.id} data-synergy-rule-id={rule.id}>
                <div className="abce-effect-head"><strong>Synergy {rule.id || `rule ${index + 1}`}</strong><button type="button" className="abce-quiet" disabled={readOnly} onClick={() => removeSynergy(index)} aria-label={`Remove synergy ${rule.id || index + 1}`}>Remove</button></div>
                <div className="abce-form-grid abce-synergy-grid">
                  <label className="abce-field"><span>Rule ID</span><input value={rule.id} disabled={readOnly} onChange={event => updateSynergy(index, { ...rule, id: event.target.value })} aria-label={`Synergy ${index + 1} rule ID`} /></label>
                  <label className="abce-field"><span>Geometry</span><select value={rule.selector.geometry} disabled={readOnly} onChange={event => updateSynergy(index, { ...rule, selector: { ...rule.selector, geometry: event.target.value as BattleSynergyRule['selector']['geometry'] } })}><option value="adjacent">Adjacent</option><option value="marked">Marked cells</option><option value="global">Global</option></select></label>
                  <label className="abce-field"><span>Affinity filter</span><select value={rule.selector.affinity ?? ''} disabled={readOnly} onChange={event => updateSynergy(index, { ...rule, selector: { ...rule.selector, ...(event.target.value ? { affinity: event.target.value as typeof AFFINITIES[number] } : { affinity: undefined }) } })}><option value="">Any affinity</option>{AFFINITIES.map(affinity => <option key={affinity} value={affinity}>{affinity}</option>)}</select></label>
                  <label className="abce-field"><span>Kind filter</span><select value={rule.selector.kind ?? ''} disabled={readOnly} onChange={event => updateSynergy(index, { ...rule, selector: { ...rule.selector, ...(event.target.value ? { kind: event.target.value as InventoryItemDefinition['kind'] } : { kind: undefined }) } })}><option value="">Any kind</option>{KINDS.map(kind => <option key={kind} value={kind}>{kind}</option>)}</select></label>
                  <label className="abce-field"><span>Definition filter</span><select value={rule.selector.definitionId ?? ''} disabled={readOnly} onChange={event => updateSynergy(index, { ...rule, selector: { ...rule.selector, ...(event.target.value ? { definitionId: event.target.value } : { definitionId: undefined }) } })}><option value="">Any definition</option>{definitions.map(definition => <option key={definition.id} value={definition.id}>{definition.name}</option>)}</select></label>
                  <label className="abce-field"><span>Recipient</span><select value={rule.recipient} disabled={readOnly} onChange={event => updateSynergy(index, { ...rule, recipient: event.target.value as BattleSynergyRule['recipient'] })}><option value="source">Source · per match</option><option value="eachMatch">Each matching item</option></select></label>
                  <label className="abce-field"><span>Modifier</span><select value={rule.modifier.stat} disabled={readOnly} onChange={event => updateSynergy(index, { ...rule, modifier: { ...rule.modifier, stat: event.target.value as BattleSynergyStat } })}>{SYNERGY_STATS.map(stat => <option key={stat} value={stat}>{stat === 'activationRateBps' ? 'Item activation rate' : stat === 'damageBonusBps' ? 'Direct damage' : stat === 'armorBonusBps' ? 'Armor actions' : 'Healing actions'}</option>)}</select></label>
                  <PercentField label="Bonus per match" value={rule.modifier.amountBps} onValue={amountBps => updateSynergy(index, { ...rule, modifier: { ...rule.modifier, operation: 'addPerMatch', amountBps } })} />
                </div>
                {rule.selector.geometry === 'marked' && !selected.synergyMarkers?.length && <p className="abce-rule-diagnostic" role="status">This rule requires at least one source marker. Add markers above, then apply geometry.</p>}
                <p className="abce-rule-help">Filters combine with AND. Matches are unique item instances on this board; staged items are ignored. Action bonuses apply only to their matching action type.</p>
              </article>)}
              {!(tier.synergies ?? []).length && <p className="abce-static-note">No spatial rules on this tier. Affinity tags and markers have no effect without a declared rule.</p>}
              <p className="abce-static-note">Tier records are explicit. Passive tiers cannot carry timers, stamina costs, or triggered actions. R2B trigger chains are not exposed here.</p>
            </>}
          </section>
        </>}
      </div>
    </div>

    <footer className="abce-footer">
      <div className="abce-validation" role="status" aria-live="polite">
        {validation?.ok ? <span className="is-valid">Draft validates against versioned content rules</span> : <span className="is-invalid">{validation?.diagnostic ?? 'Draft validation pending'}</span>}
        <small>Applied: {appliedVersion}</small>
      </div>
      {(applyDiagnostics.length > 0) && <ul className="abce-diagnostics">{applyDiagnostics.map((diagnostic, index) => <li key={`${index}-${diagnostic}`}>{diagnostic}</li>)}</ul>}
      <div className="abce-bottom-actions"><button type="button" className="abce-quiet" disabled={readOnly} onClick={onReset}>Discard draft</button><button type="button" className="abce-apply" disabled={readOnly || !localValidation.ok} onClick={onApply}>Validate boards & apply content</button></div>
    </footer>
  </section>;
}

export default ContentEditor;
