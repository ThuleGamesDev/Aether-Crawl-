import type { BattleEvent } from '../../../autobattler/combat';

export interface CombatResourceState {
  readonly stamina: number;
  readonly maxStamina: number;
  readonly mana?: number;
  readonly maxMana?: number;
}

/** Rebuild resource bars from recorded simulation facts at the visible battle time. */
export function deriveCombatResources(events: readonly BattleEvent[], combatantId: string): CombatResourceState | undefined {
  let stamina: number | undefined;
  let maxStamina: number | undefined;
  let mana: number | undefined;
  let maxMana: number | undefined;
  for (const event of events) {
    if (!event.source || !('combatantId' in event.source) || event.source.combatantId !== combatantId) continue;
    if (event.type === 'combatantStart') {
      if (typeof event.data.staminaMilli === 'number') stamina = event.data.staminaMilli;
      if (typeof event.data.maxStaminaMilli === 'number') maxStamina = event.data.maxStaminaMilli;
      if (typeof event.data.manaMilli === 'number') mana = event.data.manaMilli;
      if (typeof event.data.maxManaMilli === 'number') maxMana = event.data.maxManaMilli;
    } else if (event.type === 'regeneration' || event.type === 'resourceChanged') {
      const resource = event.type === 'regeneration' ? 'stamina' : event.data.resource;
      if (resource === 'stamina' && typeof event.data.staminaMilli === 'number') stamina = event.data.staminaMilli;
      if (resource === 'mana' && typeof event.data.manaMilli === 'number') mana = event.data.manaMilli;
      if (typeof event.data.maxManaMilli === 'number') maxMana = event.data.maxManaMilli;
    }
  }
  if (stamina === undefined || maxStamina === undefined) return undefined;
  return {
    stamina,
    maxStamina,
    ...(mana !== undefined && maxMana !== undefined && { mana, maxMana }),
  };
}
