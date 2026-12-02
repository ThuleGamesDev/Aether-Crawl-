import type { ContentRegistry, BaseCombatantStats } from '../../../autobattler/content';
import { createBattleSpec, resolveCombatantSnapshot } from '../../../autobattler/build';
import { parseInventory, serializeInventory, type InventoryState } from '../../../autobattler/inventory';
import type { StudioBuild } from './contracts';

export const STUDIO_BUILD_SCHEMA = 'motm-ab-r1c1-build';
export const STUDIO_BUILD_VERSION = 1;
export const STUDIO_BUILD_MAX_BYTES = 1_048_576;

type ExchangeResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly diagnostic: string };

export interface StudioBuildEnvelope {
  readonly schema: typeof STUDIO_BUILD_SCHEMA;
  readonly version: typeof STUDIO_BUILD_VERSION;
  readonly contentVersion: string;
  readonly rulesetVersion: string;
  readonly seed: number;
  readonly hero: { readonly combatantId: string; readonly baseStats: BaseCombatantStats; readonly inventory: InventoryState };
  readonly opponent: { readonly combatantId: string; readonly baseStats: BaseCombatantStats; readonly inventory: InventoryState };
}

function inventoryForExport(state: InventoryState, content: ContentRegistry): ExchangeResult<InventoryState> {
  const serialized = serializeInventory(state, content.inventoryRegistry, content.inventoryRules);
  if (!serialized.ok) return { ok: false, diagnostic: serialized.diagnostic };
  try { return { ok: true, value: JSON.parse(serialized.value) as InventoryState }; }
  catch { return { ok: false, diagnostic: 'Could not encode the validated inventory.' }; }
}

function validatePair(hero: StudioBuild, opponent: StudioBuild, seed: number, content: ContentRegistry): ExchangeResult<void> {
  const first = resolveCombatantSnapshot({ combatantId: hero.combatantId, baseStats: hero.baseStats, inventory: hero.inventory }, content);
  if (!first.ok) return { ok: false, diagnostic: `Hero build: ${first.diagnostic}` };
  const second = resolveCombatantSnapshot({ combatantId: opponent.combatantId, baseStats: opponent.baseStats, inventory: opponent.inventory }, content);
  if (!second.ok) return { ok: false, diagnostic: `Opponent build: ${second.diagnostic}` };
  const spec = createBattleSpec(seed, first.value, second.value, content);
  return spec.ok ? { ok: true, value: undefined } : { ok: false, diagnostic: spec.diagnostic };
}

export function exportStudioBuild(
  hero: StudioBuild, opponent: StudioBuild, seed: number, content: ContentRegistry,
): ExchangeResult<string> {
  const pair = validatePair(hero, opponent, seed, content);
  if (!pair.ok) return pair;
  const heroInventory = inventoryForExport(hero.inventory, content);
  if (!heroInventory.ok) return heroInventory;
  const opponentInventory = inventoryForExport(opponent.inventory, content);
  if (!opponentInventory.ok) return opponentInventory;
  const envelope: StudioBuildEnvelope = {
    schema: STUDIO_BUILD_SCHEMA,
    version: STUDIO_BUILD_VERSION,
    contentVersion: content.contentVersion,
    rulesetVersion: content.ruleset.version,
    seed,
    hero: { combatantId: hero.combatantId, baseStats: hero.baseStats, inventory: heroInventory.value },
    opponent: { combatantId: opponent.combatantId, baseStats: opponent.baseStats, inventory: opponentInventory.value },
  };
  return { ok: true, value: JSON.stringify(envelope, null, 2) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnly(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every(key => keys.includes(key));
}

export function importStudioBuild(text: string, content: ContentRegistry): ExchangeResult<{
  readonly hero: StudioBuild;
  readonly opponent: StudioBuild;
  readonly seed: number;
}> {
  if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > STUDIO_BUILD_MAX_BYTES) {
    return { ok: false, diagnostic: 'Build configuration exceeds the 1 MiB import limit.' };
  }
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { return { ok: false, diagnostic: 'Malformed build configuration JSON.' }; }
  if (!isRecord(value) || !hasOnly(value, ['schema', 'version', 'contentVersion', 'rulesetVersion', 'seed', 'hero', 'opponent']) ||
      value.schema !== STUDIO_BUILD_SCHEMA || value.version !== STUDIO_BUILD_VERSION) {
    return { ok: false, diagnostic: 'Unsupported build configuration schema or version.' };
  }
  if (value.contentVersion !== content.contentVersion || value.rulesetVersion !== content.ruleset.version) {
    return { ok: false, diagnostic: 'Build references a different content or ruleset version. Apply the matching content package first.' };
  }
  if (!Number.isSafeInteger(value.seed) || (value.seed as number) < 0 || (value.seed as number) > 0xffff_ffff) {
    return { ok: false, diagnostic: 'Seed must be an unsigned 32-bit integer.' };
  }
  const readCombatant = (input: unknown, side: 'hero' | 'opponent'): ExchangeResult<StudioBuild> => {
    if (!isRecord(input) || !hasOnly(input, ['combatantId', 'baseStats', 'inventory']) ||
        typeof input.combatantId !== 'string' || !input.combatantId.trim() || !isRecord(input.baseStats)) {
      return { ok: false, diagnostic: `${side === 'hero' ? 'Hero' : 'Opponent'} build is malformed.` };
    }
    const inventoryText = JSON.stringify(input.inventory);
    const parsedInventory = parseInventory(inventoryText, content.inventoryRegistry, content.inventoryRules);
    if (!parsedInventory.ok) return { ok: false, diagnostic: `${side === 'hero' ? 'Hero' : 'Opponent'} inventory: ${parsedInventory.diagnostic}` };
    const resolved = resolveCombatantSnapshot({
      combatantId: input.combatantId,
      baseStats: input.baseStats,
      inventory: parsedInventory.value,
    }, content);
    if (!resolved.ok) return { ok: false, diagnostic: `${side === 'hero' ? 'Hero' : 'Opponent'} build: ${resolved.diagnostic}` };
    return { ok: true, value: {
      combatantId: resolved.value.combatantId,
      label: side === 'hero' ? 'Theseus' : 'Bronze Gateward',
      baseStats: resolved.value.baseStats,
      inventory: parsedInventory.value,
    } };
  };
  const hero = readCombatant(value.hero, 'hero');
  if (!hero.ok) return hero;
  const opponent = readCombatant(value.opponent, 'opponent');
  if (!opponent.ok) return opponent;
  const pair = validatePair(hero.value, opponent.value, value.seed as number, content);
  if (!pair.ok) return pair;
  return { ok: true, value: { hero: hero.value, opponent: opponent.value, seed: value.seed as number } };
}
