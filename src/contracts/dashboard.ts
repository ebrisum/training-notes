import type {
  DashboardPlacement,
  DashboardWidgetSize,
} from "./dashboardLayout";
import type { DefinitionRef, MetricContext } from "./metrics";

export type DashboardModuleId = "power" | "heart-rate" | "power-heart-rate";

export interface DashboardModule {
  readonly version: number;
  readonly id: DashboardModuleId;
  readonly label: string;
  readonly metricRef: DefinitionRef;
  readonly kind: "series" | "scalar";
  readonly sizes: readonly DashboardWidgetSize[];
  readonly defaultSize: DashboardWidgetSize;
}

export interface DashboardSnapshot {
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly context: MetricContext | null;
  readonly placements: readonly DashboardPlacement[];
}

export interface DashboardStore {
  load(): Promise<DashboardSnapshot>;
  /** Atomically save a new revision iff the current revision equals expectedRevision. */
  save(next: DashboardSnapshot, expectedRevision: number): Promise<void>;
}

export interface DashboardPort {
  load(): Promise<DashboardSnapshot>;
  /** The draft carries the last read revision. Saving returns the new revision. */
  save(draft: DashboardSnapshot): Promise<DashboardSnapshot>;
}
