import { DEFAULT_INVENTORY_RULES, failure, success, type InventoryRules, type InventoryState, type Result } from './model';
import type { InventoryRegistry } from './registry';
import { validateInventoryState } from './state';

export function serializeInventory(
  input: unknown, registry: InventoryRegistry, rules: InventoryRules = DEFAULT_INVENTORY_RULES,
): Result<string> {
  const valid = validateInventoryState(input, registry, rules);
  return valid.ok ? success(JSON.stringify(valid.value)) : valid;
}

export function parseInventory(
  input: unknown, registry: InventoryRegistry, rules: InventoryRules = DEFAULT_INVENTORY_RULES,
): Result<InventoryState> {
  if (typeof input !== 'string') return failure('INVALID_JSON', 'Expected inventory JSON text.');
  let decoded: unknown;
  try {
    decoded = JSON.parse(input);
  } catch {
    return failure('INVALID_JSON', 'Malformed inventory JSON.');
  }
  return validateInventoryState(decoded, registry, rules);
}
