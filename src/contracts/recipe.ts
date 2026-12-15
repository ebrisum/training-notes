import type { DashboardModuleId } from "./dashboard";
import type { DashboardPlacement } from "./dashboardLayout";
import type { DefinitionRef, MetricDefinition, MetricUnit } from "./metrics";
import type { ThresholdOperator } from "./thresholdRule";

export type RecipeCapability =
  | "dashboard-v1"
  | "metrics-v1"
  | "metrics-v2"
  | "watt-slots-v1"
  | "threshold-rules-v1"
  | "bike-workout-v1";

export interface RecipeParameterSlot {
  readonly id: string;
  readonly label: string;
  readonly unit: "W";
  readonly minWatts: number;
  readonly maxWatts: number;
}

export interface RecipeRuleTemplate {
  readonly id: string;
  readonly label: string;
  readonly required: boolean;
  readonly metricRef: DefinitionRef;
  readonly operator: ThresholdOperator;
  readonly unit: MetricUnit;
  readonly threshold: number;
  readonly minRows: number;
  readonly slotId: string;
  readonly deltaWatts: number;
}

export interface RecipeWorkoutTemplate {
  readonly id: string;
  readonly label: string;
  readonly durationMinutes: number;
  readonly slotId: string;
}

export interface RecipeModuleBinding {
  readonly moduleId: DashboardModuleId;
  readonly moduleVersion: number;
  readonly metricRef: DefinitionRef;
}

export interface RecipePackage {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly version: number;
  readonly title: string;
  readonly definitions: readonly MetricDefinition[];
  readonly placements: readonly DashboardPlacement[];
  readonly rules: readonly RecipeRuleTemplate[];
  readonly slots: readonly RecipeParameterSlot[];
  readonly bindings?: readonly RecipeModuleBinding[];
  readonly workouts?: readonly RecipeWorkoutTemplate[];
  readonly author?: string;
  readonly license?: string;
  readonly requiredCapabilities?: readonly RecipeCapability[];
}
