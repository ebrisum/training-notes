export type DashboardWidgetSize =
  "small" | "medium" | "wide" | "large" | "extended";

export interface DashboardPlacementTarget {
  readonly x: number;
  readonly y: number;
  readonly size: DashboardWidgetSize;
}

export interface DashboardPlacement extends DashboardPlacementTarget {
  readonly id: string;
  /** Immutable module definition reference. The placement id identifies the instance. */
  readonly moduleId: string;
  readonly moduleVersion: number;
}

export type DashboardPlacementPreview =
  | {
      readonly status: "ready";
      readonly placements: readonly DashboardPlacement[];
    }
  | {
      readonly status: "no-space";
      readonly placements: readonly DashboardPlacement[];
    };
