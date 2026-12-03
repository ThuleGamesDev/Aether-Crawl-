import type { Cell } from '../inventory';
import type {
  BattleSynergyBonusTotals,
  BattleSynergyContribution,
  BattleSynergyGeometry,
} from '../content';

export type SynergyMarkerState = 'matched' | 'filtered' | 'empty' | 'locked' | 'outOfBounds';

export interface SynergyMarkerCell {
  readonly cell: Cell;
  readonly status: SynergyMarkerState;
  readonly targetInstanceId?: string;
}

export interface SynergyTargetMatch {
  readonly instanceId: string;
  /** Board cells belonging to the target that satisfy this source's geometry. */
  readonly cells: readonly Cell[];
}

export interface SynergyRuleResolution {
  readonly sourceInstanceId: string;
  readonly ruleId: string;
  readonly geometry: BattleSynergyGeometry;
  readonly status: 'active' | 'inactive';
  readonly reason?: string;
  readonly matches: readonly SynergyTargetMatch[];
  /** Populated for marked rules; includes empty and blocked marker cells. */
  readonly markerCells: readonly SynergyMarkerCell[];
}

export interface SynergyItemResolution {
  readonly instanceId: string;
  readonly bonuses: BattleSynergyBonusTotals;
  readonly contributions: readonly BattleSynergyContribution[];
}

export interface SynergyResolution {
  readonly rules: readonly SynergyRuleResolution[];
  readonly items: readonly SynergyItemResolution[];
  readonly contributions: readonly BattleSynergyContribution[];
}

export type SynergyResolutionFailure = Readonly<{
  ok: false;
  code: 'INVALID_INVENTORY' | 'ARITHMETIC_OVERFLOW';
  diagnostic: string;
}>;

export type SynergyResolutionResult =
  | Readonly<{ ok: true; value: SynergyResolution }>
  | SynergyResolutionFailure;
