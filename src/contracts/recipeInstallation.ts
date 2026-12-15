import type { AutomationRule } from "./automation";
import type { DashboardModule, DashboardPort } from "./dashboard";
import type {
  DefinitionRef,
  MetricContext,
  MetricOutputPort,
  MetricResult,
} from "./metrics";
import type { RecipePackage } from "./recipe";
import type { TrainingParameterVersion, WorkoutPreview } from "./training";

export interface RecipeSlotMapping {
  readonly slotId: string;
  readonly parameterId: string;
  readonly parameterVersion: number;
}

export interface InstalledRecipe {
  readonly digest: string;
  readonly operationId: string;
  readonly recipe: RecipePackage;
  readonly mappings: readonly RecipeSlotMapping[];
}

export interface RecipeCollection {
  readonly revision: number;
  readonly installs: readonly InstalledRecipe[];
  readonly activeDigest: string | null;
}

export interface RecipeStore {
  load(): Promise<RecipeCollection>;
  save(next: RecipeCollection, expectedRevision: number): Promise<void>;
}

export interface RecipePreview {
  readonly expectedRevision: number;
  readonly digest: string;
  readonly operationId: string;
  readonly recipe: RecipePackage;
}

export interface RecipeActivation {
  readonly digest: string;
  readonly templateId: string;
  readonly mapping: RecipeSlotMapping;
  readonly recipeRevision: number;
  readonly automationRevision: number;
  readonly rule: AutomationRule;
}

export interface RecipeWorkspace {
  readonly title: string;
  readonly dashboard: DashboardPort;
  readonly outputs: MetricOutputPort;
  readonly modules: readonly DashboardModule[];
}

export interface RecipeWorkoutExport {
  readonly label: string;
  readonly durationMinutes: number;
  readonly minWatts: number;
  readonly maxWatts: number;
}

export interface RecipePort {
  list(): Promise<RecipeCollection>;
  preview(input: string | Uint8Array): Promise<RecipePreview>;
  install(
    preview: RecipePreview,
    mappings?: readonly RecipeSlotMapping[],
  ): Promise<InstalledRecipe>;
  select(digest: string | null, revision: number): Promise<void>;
  getWorkspace(digest: string): Promise<RecipeWorkspace>;
  exportDashboard(
    title: string,
    preserveLabels?: boolean,
    ruleSelections?: readonly { id: string; required: boolean }[],
    workout?: RecipeWorkoutExport,
  ): Promise<string>;
  listParameters(): Promise<readonly TrainingParameterVersion[]>;
  previewActivation(
    digest: string,
    templateId: string,
    mapping: RecipeSlotMapping,
    scope: { context: MetricContext; throughLocalDate: string },
  ): Promise<RecipeActivation>;
  activate(preview: RecipeActivation): Promise<void>;
  activatedRules(digest: string): Promise<readonly string[]>;
  previewWorkout(
    digest: string,
    templateId: string,
    mapping: RecipeSlotMapping,
    localDate: string,
    timeZone: string,
  ): Promise<WorkoutPreview>;
}

export interface InstalledMetricReader {
  evaluate(
    ref: DefinitionRef,
    context: MetricContext,
    expectedInputRevision?: string,
  ): Promise<MetricResult>;
}

export interface RecipeFilePort {
  pick(): Promise<Uint8Array | null>;
  share(content: string): Promise<void>;
}
