import {
  DEFAULT_INVENTORY_RULES, failure, isRecord, type CommandResult, type ErrorCode,
  type InventoryCommand, type InventoryRules, type InventoryState,
} from './model';
import type { InventoryRegistry } from './registry';
import { inspectState, validateInstance, validateInventoryState } from './state';

export function applyCommand(
  state: InventoryState,
  command: InventoryCommand,
  registry: InventoryRegistry,
  rules: InventoryRules = DEFAULT_INVENTORY_RULES,
): CommandResult {
  const inspected = inspectState(state, registry, rules);
  if (!inspected.ok) return { ...inspected, state };
  const reject = (code: ErrorCode, diagnostic: string): CommandResult => ({ ...failure(code, diagnostic), state });
  if (!isRecord(command)) return reject('INVALID_COMMAND', 'Expected a command object.');
  const { instances, placements } = inspected.value;
  let stagingIds = [...inspected.value.state.stagingIds];
  const id = 'instanceId' in command ? command.instanceId : undefined;
  if ('instanceId' in command && !instances.has(command.instanceId)) return reject('UNKNOWN_INSTANCE', 'Unknown instance ' + id + '.');
  const current = id === undefined ? undefined : placements.get(id);

  switch (command.type) {
    case 'Place': {
      const valid = validateInstance(command.instance, registry, rules);
      if (!valid.ok) return { ...valid, state };
      const instance = valid.value;
      if (instances.has(instance.instanceId)) return reject('DUPLICATE_INSTANCE', 'Place requires a new instance ID.');
      instances.set(instance.instanceId, instance);
      placements.set(instance.instanceId, { instanceId: instance.instanceId, anchor: command.anchor, rotation: command.rotation });
      break;
    }
    case 'Move':
      if (!current) return reject('WRONG_LOCATION', 'Move requires a placed instance.');
      placements.set(current.instanceId, { ...current, anchor: command.anchor });
      break;
    case 'Rotate':
      if (!current) return reject('WRONG_LOCATION', 'Rotate requires a placed instance.');
      placements.set(current.instanceId, { ...current, rotation: command.rotation });
      break;
    case 'Remove':
      if (!instances.has(command.instanceId)) return reject('UNKNOWN_INSTANCE', 'Remove requires an existing instance ID.');
      instances.delete(command.instanceId);
      placements.delete(command.instanceId);
      stagingIds = stagingIds.filter(stagedId => stagedId !== command.instanceId);
      break;
    case 'Swap': {
      const first = placements.get(command.firstId);
      const second = placements.get(command.secondId);
      if (command.firstId === command.secondId) return reject('INVALID_COMMAND', 'Swap requires two different IDs.');
      if (!instances.has(command.firstId) || !instances.has(command.secondId)) {
        return reject('UNKNOWN_INSTANCE', 'Swap references an unknown instance.');
      }
      if (!first || !second) return reject('WRONG_LOCATION', 'Swap requires two placed instances.');
      placements.set(first.instanceId, { ...first, anchor: second.anchor });
      placements.set(second.instanceId, { ...second, anchor: first.anchor });
      break;
    }
    case 'Board-to-Staging':
      if (!current) return reject('WRONG_LOCATION', 'Transfer requires a placed instance.');
      placements.delete(current.instanceId);
      stagingIds.push(current.instanceId);
      break;
    case 'Staging-to-Board':
      if (!stagingIds.includes(command.instanceId)) return reject('WRONG_LOCATION', 'Transfer requires a staged instance.');
      stagingIds = stagingIds.filter(stagedId => stagedId !== command.instanceId);
      placements.set(command.instanceId, { instanceId: command.instanceId, anchor: command.anchor, rotation: command.rotation });
      break;
    default:
      return reject('INVALID_COMMAND', 'Unknown command type.');
  }

  const result = validateInventoryState({
    ...inspected.value.state, instances: [...instances.values()], placements: [...placements.values()], stagingIds,
  }, registry, rules);
  return result.ok ? { ok: true, state: result.value } : { ...result, state };
}

export const previewCommand = applyCommand;
