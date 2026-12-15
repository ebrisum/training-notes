import type { DataShape, SizeKey, VisualId } from "../../contracts/designer";

/** Limits from docs/dashboard-designer/tokens.json → limits. */
export const DESIGNER_LIMITS = {
  modulesPerDashboard: 24,
  xlPerDashboard: 2,
  seriesPerModule: 3,
  titleMax: 32,
  draftsWaiting: 3,
  draftExpiryDays: 7,
  fixAttempts: 3,
  sandboxCodeKb: 64,
  sandboxRenderMs: 150,
  highlightsPerDashboard: 2,
} as const;

/** Grid cells per size (tokens.json → sizes). XL renders as L on phone. */
export const SIZE_SPANS: Readonly<Record<SizeKey, { readonly phone: readonly [number, number]; readonly tablet: readonly [number, number] }>> = {
  S: { phone: [1, 1], tablet: [1, 1] },
  W: { phone: [2, 1], tablet: [2, 1] },
  T: { phone: [1, 2], tablet: [1, 2] },
  L: { phone: [2, 2], tablet: [2, 2] },
  XL: { phone: [2, 2], tablet: [4, 2] },
};

export type Requirement = "gps" | "zones" | "goal" | "two_metrics";
export type VisualCategory = "Numbers" | "Trends" | "Zones & distribution" | "Relationships & sessions" | "Notes & tags";

export interface VisualDef {
  readonly id: VisualId;
  readonly label: string;
  readonly category: VisualCategory;
  readonly accepts: readonly DataShape[];
  readonly sizes: readonly SizeKey[];
  readonly maxSeries: number;
  readonly requires?: readonly Requirement[];
  /** Registered but not drawn yet (Phase 3: session_story, best_efforts, route_map, small_multiples). */
  readonly comingSoon?: boolean;
}

export const VISUALS: readonly VisualDef[] = [
  { id: "stat", label: "Stat", category: "Numbers", accepts: ["value"], sizes: ["S", "W"], maxSeries: 1 },
  { id: "stat_change", label: "Stat + change", category: "Numbers", accepts: ["value"], sizes: ["S", "W"], maxSeries: 1 },
  { id: "stat_trend", label: "Stat + trend", category: "Numbers", accepts: ["value", "period_series"], sizes: ["W", "T", "L"], maxSeries: 1 },
  { id: "goal_ring", label: "Goal ring", category: "Numbers", accepts: ["value"], sizes: ["S", "W"], maxSeries: 1, requires: ["goal"] },
  { id: "compare", label: "Compare", category: "Numbers", accepts: ["value"], sizes: ["W", "T"], maxSeries: 1 },
  { id: "line", label: "Line", category: "Trends", accepts: ["period_series", "pair_per_session"], sizes: ["W", "L", "XL"], maxSeries: 2 },
  { id: "bars", label: "Bars per period", category: "Trends", accepts: ["period_series"], sizes: ["W", "L", "XL"], maxSeries: 1 },
  { id: "rolling_mean", label: "Rolling mean", category: "Trends", accepts: ["period_series"], sizes: ["W", "L", "XL"], maxSeries: 2 },
  { id: "cumulative", label: "Cumulative", category: "Trends", accepts: ["period_series"], sizes: ["W", "L"], maxSeries: 2 },
  { id: "zones", label: "Time in zones", category: "Zones & distribution", accepts: ["distribution"], sizes: ["W", "L"], maxSeries: 1, requires: ["zones"] },
  { id: "histogram", label: "Histogram", category: "Zones & distribution", accepts: ["distribution"], sizes: ["W", "L"], maxSeries: 1 },
  { id: "range", label: "Range", category: "Zones & distribution", accepts: ["distribution"], sizes: ["S", "W"], maxSeries: 1 },
  { id: "scatter", label: "Scatter", category: "Relationships & sessions", accepts: ["pair_per_session"], sizes: ["L", "XL"], maxSeries: 1, requires: ["two_metrics"] },
  { id: "calendar", label: "Calendar heat", category: "Relationships & sessions", accepts: ["period_series", "categorical"], sizes: ["W", "L", "XL"], maxSeries: 1 },
  { id: "session_story", label: "Session story", category: "Relationships & sessions", accepts: ["session_streams"], sizes: ["W", "L", "XL"], maxSeries: 3, comingSoon: true },
  { id: "best_efforts", label: "Best efforts", category: "Relationships & sessions", accepts: ["best_per_duration"], sizes: ["L", "XL"], maxSeries: 2, comingSoon: true },
  { id: "route_map", label: "Route map", category: "Relationships & sessions", accepts: ["track"], sizes: ["W", "L"], maxSeries: 1, requires: ["gps"], comingSoon: true },
  { id: "table", label: "Table", category: "Notes & tags", accepts: ["value", "period_series", "distribution", "pair_per_session", "categorical", "best_per_duration"], sizes: ["W", "L", "XL"], maxSeries: 3 },
  { id: "notes_tags", label: "Notes & tags", category: "Notes & tags", accepts: ["categorical"], sizes: ["W", "L"], maxSeries: 1 },
  { id: "small_multiples", label: "Small multiples", category: "Trends", accepts: ["period_series"], sizes: ["L", "XL"], maxSeries: 3, comingSoon: true },
];

const byId = new Map(VISUALS.map((visual) => [visual.id, visual]));

export function visualDef(id: VisualId): VisualDef {
  const def = byId.get(id);
  if (!def) throw new Error(`Unknown visual ${id}`);
  return def;
}

export function isVisualId(value: unknown): value is VisualId {
  return typeof value === "string" && byId.has(value as VisualId);
}

export function visualsFor(shape: DataShape): readonly VisualDef[] {
  return VISUALS.filter((visual) => visual.accepts.includes(shape));
}

export function sizeDims(size: SizeKey, form: "phone" | "tablet" = "phone"): string {
  const [c, r] = SIZE_SPANS[size][form];
  return `${c} × ${r}`;
}

export const MEASURE_LABELS: Readonly<Record<string, string>> = {
  sum: "Sum", mean: "Mean", time_weighted_mean: "Time-weighted mean", median: "Median", min: "Minimum",
  max: "Maximum", count: "Count", percentile: "Percentile", rolling_mean: "Rolling mean",
  change_vs_previous: "Change vs previous", ratio: "Ratio", decoupling: "Decoupling",
  time_in_range: "Time in range", time_in_zones: "Time in zones", distribution: "Distribution",
  best_effort: "Best effort", latest: "Latest",
};
