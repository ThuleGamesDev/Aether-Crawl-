import type {
  BaseCombatantStats,
  CombatantSnapshot,
  ContentPackageInput,
  ContentRegistry,
  R2BStudioScenario,
  ValidationResult,
} from '../../../autobattler/content';
import type { InventoryState } from '../../../autobattler/inventory';
import type { SynergyResolutionResult } from '../../../autobattler/synergy';

export type StudioSide = 'hero' | 'opponent';

export interface StudioBuild {
  readonly combatantId: string;
  readonly label: string;
  readonly baseStats: BaseCombatantStats;
  readonly inventory: InventoryState;
}

export interface InventoryEditorProps {
  readonly side: StudioSide;
  readonly label: string;
  readonly content: ContentRegistry;
  readonly state: InventoryState;
  readonly synergyResolution: SynergyResolutionResult;
  readonly resolvedSnapshot?: CombatantSnapshot;
  readonly readOnly: boolean;
  readonly resetToken: number;
  readonly onStateChange: (state: InventoryState, label: string) => void;
  readonly onResetBoard: () => void;
}

export interface ContentEditorProps {
  readonly draft: ContentPackageInput;
  readonly appliedVersion: string;
  readonly readOnly: boolean;
  readonly validation: ValidationResult<ContentRegistry> | null;
  readonly applyDiagnostics: readonly string[];
  readonly onDraftChange: (draft: ContentPackageInput) => void;
  readonly onApply: () => void;
  readonly onReset: () => void;
  readonly onImport: (draft: ContentPackageInput) => void;
  readonly onExport: () => void;
}

export interface BattleSandboxProps {
  readonly content: ContentRegistry;
  readonly hero: StudioBuild;
  readonly opponent: StudioBuild;
  readonly seed: number;
  readonly setupRevision: number;
  readonly fixtureScenarios?: readonly R2BStudioScenario[];
  readonly selectedFixtureScenario?: R2BStudioScenario;
  readonly onFixtureScenarioChange?: (scenarioId: string) => void;
  readonly onSeedChange: (seed: number) => void;
  readonly onStatsChange: (side: StudioSide, stats: BaseCombatantStats) => void;
  readonly onReplayLockChange: (locked: boolean) => void;
}
