import type { Capability, DashboardScope, Recipe } from "../../contracts/designer";
import { MEASURE_LABELS, sizeDims, visualDef } from "./registry";
import { durationDays, durationSeconds } from "./validator";

/** Spec sport names ↔ journal sports. */
const SPORTS: Readonly<Record<string, { journal: string; noun: string; label: string }>> = {
  cycling: { journal: "bike", noun: "rides", label: "Cycling" },
  bike: { journal: "bike", noun: "rides", label: "Cycling" },
  running: { journal: "run", noun: "runs", label: "Running" },
  run: { journal: "run", noun: "runs", label: "Running" },
  swimming: { journal: "swim", noun: "swims", label: "Swimming" },
  swim: { journal: "swim", noun: "swims", label: "Swimming" },
  strength: { journal: "strength", noun: "strength sessions", label: "Strength" },
  other: { journal: "other", noun: "sessions", label: "Other" },
};
export const journalSport = (sport: string | undefined) => (sport ? SPORTS[sport]?.journal ?? sport : undefined);
export const sportNoun = (sport: string | undefined) => (sport ? SPORTS[sport]?.noun ?? "sessions" : "sessions");
export const sportLabel = (sport: string | undefined) => (sport ? SPORTS[sport]?.label ?? sport : "All sports");

export function rangeLabel(range: string): string {
  const days = durationDays(range);
  if (days === null) return range;
  if (days % 365 === 0) return days === 365 ? "Last year" : `Last ${days / 365} years`;
  return `Last ${days} days`;
}

export function durationLabel(value: string): string {
  const seconds = durationSeconds(value) ?? 0;
  if (seconds >= 3600 && seconds % 3600 === 0) return `${seconds / 3600} h`;
  if (seconds >= 60 && seconds % 60 === 0) return `${seconds / 60} min`;
  return `${seconds} s`;
}

export function metricLabel(metric: string, capabilities: readonly Capability[]): string {
  const capability = capabilities.find((item) => item.metric === metric);
  if (capability?.label) return capability.label;
  const text = metric.replace(/_/g, " ");
  return capability?.unit === undefined && capability ? metric : text.charAt(0).toUpperCase() + text.slice(1);
}

export function unitOf(metric: string, capabilities: readonly Capability[]): string | undefined {
  return capabilities.find((item) => item.metric === metric)?.unit;
}

/** "Indoor rides ≥ 45 min" */
export function sessionsLabel(recipe: Recipe, scope?: DashboardScope): string {
  const s = recipe.data.sessions;
  if (s?.id) return "One session";
  const sport = s?.sport ?? scope?.sport;
  const environment = s?.environment && s.environment !== "any" ? `${s.environment} ` : "";
  let text = `${environment}${sportNoun(sport)}`;
  text = text.charAt(0).toUpperCase() + text.slice(1);
  if (s?.minDuration) text += ` ≥ ${durationLabel(s.minDuration)}`;
  if (s?.tags?.length) text += ` · tagged ${s.tags.join(", ")}`;
  return text;
}

export function whereLabel(recipe: Recipe, capabilities: readonly Capability[]): string | null {
  const where = recipe.data.where;
  if (!where) return null;
  const unit = unitOf(where.metric, capabilities);
  const range = where.between ? `${where.between[0]}–${where.between[1]}${unit ? ` ${unit}` : ""}` : where.zone ? `zone ${where.zone}` : "";
  return `${metricLabel(where.metric, capabilities)} ${range}${where.minDwell ? `, ≥ ${durationLabel(where.minDwell)}` : ""}`.trim();
}

/** Auto subtitle: data · filter · period. Not editable, not hideable. */
export function autoSubtitle(recipe: Recipe, scope: DashboardScope, capabilities: readonly Capability[]): string {
  const parts = [sessionsLabel(recipe, scope)];
  const where = whereLabel(recipe, capabilities);
  if (where) parts.push(where);
  const by = recipe.group?.by;
  if (by) parts.push(by === "session" ? "per session" : `per ${by}`);
  parts.push(rangeLabel(recipe.group?.range ?? scope.range).toLowerCase());
  return parts.join(" · ");
}

export function measureLabel(recipe: Recipe): string {
  const { fn, p, window } = recipe.measure;
  if (fn === "percentile") return `${p ?? 50}th percentile`;
  if (fn === "rolling_mean") return `Rolling mean · ${window ? durationDays(window) : 28} days`;
  return MEASURE_LABELS[fn] ?? fn;
}

export function visualKind(recipe: Recipe): string {
  const def = visualDef(recipe.visual.type);
  const metrics = recipe.data.metric2 ? 2 : 1;
  return `${def.label} · ${recipe.measure.fn === "count" ? "count" : `${metrics} metric${metrics > 1 ? "s" : ""}`}`;
}

/** Readable recipe rows shown in Builder and Draft review. */
export function recipeRows(recipe: Recipe, scope: DashboardScope, capabilities: readonly Capability[]): readonly { key: string; label: string; value: string }[] {
  const unit = unitOf(recipe.data.metric, capabilities);
  const capability = capabilities.find((item) => item.metric === recipe.data.metric);
  const rows = [
    { key: "metric", label: "Data", value: `${metricLabel(recipe.data.metric, capabilities)}${unit ? ` · ${unit}` : ""}${capability?.sampleRate === "1Hz" ? " · per second" : capability?.sampleRate === "per_session" ? " · per session" : ""}${recipe.data.metric2 ? ` and ${metricLabel(recipe.data.metric2, capabilities)}` : ""}` },
    { key: "measure", label: "Measure", value: measureLabel(recipe) },
    { key: "sessions", label: "Sessions", value: sessionsLabel(recipe, scope) },
  ];
  const where = whereLabel(recipe, capabilities);
  if (where) rows.push({ key: "where", label: "Only when", value: where });
  rows.push({ key: "group", label: "Grouped", value: `${recipe.group?.by ? (recipe.group.by === "session" ? "Per session" : `Per ${recipe.group.by}`) : "Whole period"} · ${rangeLabel(recipe.group?.range ?? scope.range).toLowerCase()}` });
  const sizeNames: Record<string, string> = { S: "small", W: "wide", T: "tall", L: "large", XL: "extra large" };
  rows.push({ key: "visual", label: "Shown as", value: `${visualDef(recipe.visual.type).label} · ${sizeNames[recipe.visual.size]} (${sizeDims(recipe.visual.size)})` });
  return rows;
}
