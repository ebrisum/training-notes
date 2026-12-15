import type {
  Capability,
  DataShape,
  ModuleRef,
  Recipe,
  SizeKey,
  ValidationCode,
  ValidationResult,
} from "../../contracts/designer";
import { sizeKeys } from "../../contracts/designer";
import { DESIGNER_LIMITS, isVisualId, visualDef, visualsFor, type Requirement } from "./registry";

/** Keys that try to style a module. Reported as STYLE_KEY_FORBIDDEN (check 7), never as UNKNOWN_KEY. */
const STYLE_KEYS = new Set([
  "color", "colour", "colors", "colours", "palette", "font", "fontfamily", "fontsize", "fontweight",
  "css", "style", "styles", "theme", "background", "backgroundcolor", "fill", "stroke", "border",
  "padding", "margin", "radius", "shadow", "classname",
]);
const isStyleKey = (key: string) => STYLE_KEYS.has(key.toLowerCase().replace(/[-_]/g, ""));

const MEASURES = ["sum", "mean", "time_weighted_mean", "median", "min", "max", "count", "percentile",
  "rolling_mean", "change_vs_previous", "ratio", "decoupling", "time_in_range", "time_in_zones",
  "distribution", "best_effort", "latest"] as const;
const GROUPS = ["day", "week", "month", "session", "tag", "sport"] as const;

/** Allowed keys per object path (recipe.schema.json, additionalProperties: false everywhere). */
const SHAPE: Readonly<Record<string, readonly string[]>> = {
  "": ["schema", "title", "data", "measure", "group", "compare", "goal", "visual", "empty", "placement"],
  data: ["metric", "metric2", "sessions", "where"],
  "data.sessions": ["sport", "environment", "minDuration", "tags", "id"],
  "data.where": ["metric", "between", "zone", "minDwell"],
  measure: ["fn", "p", "window", "bins", "durations"],
  group: ["by", "range"],
  visual: ["type", "size", "colorBy", "trendLine", "axisFromZero"],
  placement: ["after", "before", "replace"],
};

export interface ValidationContext {
  readonly capabilities: readonly Capability[];
  /** Modules currently on the target dashboard (for placement and layout limits). */
  readonly modules?: readonly ModuleRef[];
  /** True when the recipe would add a module (not edit one in place). */
  readonly adding?: boolean;
  /** Id of the module being replaced/edited, excluded from limit counts. */
  readonly editingId?: string;
  /** Other drafts already waiting for this dashboard (this one excluded). */
  readonly draftsWaiting?: number;
  /** Fix attempts used by this draft, this one included. */
  readonly fixAttempts?: number;
}

class Failure extends Error {
  constructor(
    readonly code: ValidationCode,
    readonly path: string,
    message: string,
    readonly hint?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
  }
}
const fail = (code: ValidationCode, path: string, message: string, hint?: Readonly<Record<string, unknown>>): never => {
  throw new Failure(code, path, message, hint);
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const DURATION = /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;

/** ISO 8601 duration → seconds (months = 30 days, years = 365 days). Null when invalid. */
export function durationSeconds(value: string): number | null {
  const match = DURATION.exec(value);
  if (!match || value === "P" || value.endsWith("T")) return null;
  const [y, mo, w, d, h, mi, s] = match.slice(1).map((part) => Number(part ?? 0));
  return ((((y! * 365 + mo! * 30 + w! * 7 + d!) * 24 + h!) * 60 + mi!) * 60) + s!;
}
export const durationDays = (value: string) => {
  const seconds = durationSeconds(value);
  return seconds === null ? null : Math.round(seconds / 86_400);
};

/** Check 1: schema version and structure. Unknown keys are rejected, not ignored. */
function checkStructure(input: unknown): Recipe {
  if (!isObject(input)) fail("SCHEMA_INVALID", "", "A recipe must be a JSON object.");
  const root = input as Record<string, unknown>;
  if (root.schema !== "module.recipe/1")
    fail("SCHEMA_UNKNOWN_VERSION", "schema", `Unknown recipe schema ${JSON.stringify(root.schema ?? null)}; use "module.recipe/1".`, { supported: ["module.recipe/1"] });
  const walk = (value: Record<string, unknown>, path: string) => {
    const allowed = SHAPE[path] ?? [];
    for (const key of Object.keys(value)) {
      const at = path ? `${path}.${key}` : key;
      if (!allowed.includes(key)) {
        if (isStyleKey(key)) continue; // reported by check 7
        fail("UNKNOWN_KEY", at, `Unknown key "${key}". Recipes reject keys they do not know.`, { allowedKeys: allowed });
      }
      if (SHAPE[at] && isObject(value[key])) walk(value[key] as Record<string, unknown>, at);
    }
  };
  walk(root, "");
  const req = (ok: boolean, path: string, message: string) => { if (!ok) fail("SCHEMA_INVALID", path, message); };
  req(typeof root.title === "string" && root.title.trim().length > 0, "title", "A recipe needs a title.");
  req(isObject(root.data), "data", "A recipe needs a data block.");
  const data = root.data as Record<string, unknown>;
  req(typeof data.metric === "string" && data.metric.length > 0, "data.metric", "data.metric must name a metric.");
  req(data.metric2 === undefined || typeof data.metric2 === "string", "data.metric2", "data.metric2 must be a metric name.");
  if (data.sessions !== undefined) {
    req(isObject(data.sessions), "data.sessions", "data.sessions must be an object.");
    const s = data.sessions as Record<string, unknown>;
    req(s.sport === undefined || typeof s.sport === "string", "data.sessions.sport", "sport must be text.");
    req(s.environment === undefined || ["indoor", "outdoor", "any"].includes(s.environment as string), "data.sessions.environment", "environment must be indoor, outdoor or any.");
    req(s.minDuration === undefined || (typeof s.minDuration === "string" && /^PT/.test(s.minDuration) && durationSeconds(s.minDuration) !== null), "data.sessions.minDuration", "minDuration must be an ISO 8601 time duration such as PT45M.");
    req(s.tags === undefined || (Array.isArray(s.tags) && s.tags.every((tag) => typeof tag === "string")), "data.sessions.tags", "tags must be a list of text.");
    req(s.id === undefined || typeof s.id === "string", "data.sessions.id", "id must be text.");
  }
  if (data.where !== undefined) {
    req(isObject(data.where), "data.where", "data.where must be an object.");
    const w = data.where as Record<string, unknown>;
    req(typeof w.metric === "string", "data.where.metric", "data.where needs a metric.");
    req(w.between === undefined || (Array.isArray(w.between) && w.between.length === 2 && w.between.every((n) => typeof n === "number" && Number.isFinite(n)) && (w.between[0] as number) <= (w.between[1] as number)), "data.where.between", "between must be [low, high].");
    req(w.zone === undefined || (Number.isInteger(w.zone) && (w.zone as number) >= 1 && (w.zone as number) <= 7), "data.where.zone", "zone must be 1–7.");
    req(w.minDwell === undefined || (typeof w.minDwell === "string" && durationSeconds(w.minDwell) !== null), "data.where.minDwell", "minDwell must be an ISO 8601 duration.");
  }
  req(isObject(root.measure), "measure", "A recipe needs a measure.");
  const m = root.measure as Record<string, unknown>;
  req(MEASURES.includes(m.fn as never), "measure.fn", `measure.fn must be one of ${MEASURES.join(", ")}.`);
  req(m.p === undefined || (typeof m.p === "number" && m.p >= 1 && m.p <= 99), "measure.p", "p must be 1–99.");
  req(m.window === undefined || ["P7D", "P28D", "P42D"].includes(m.window as string), "measure.window", "window must be P7D, P28D or P42D.");
  req(m.bins === undefined || (Number.isInteger(m.bins) && (m.bins as number) >= 4 && (m.bins as number) <= 40), "measure.bins", "bins must be 4–40.");
  req(m.durations === undefined || (Array.isArray(m.durations) && m.durations.length <= 12 && m.durations.every((d) => typeof d === "string" && durationSeconds(d) !== null)), "measure.durations", "durations must be up to 12 ISO 8601 durations.");
  if (root.group !== undefined) {
    req(isObject(root.group), "group", "group must be an object.");
    const g = root.group as Record<string, unknown>;
    req(g.by === undefined || GROUPS.includes(g.by as never), "group.by", `group.by must be one of ${GROUPS.join(", ")}.`);
    req(g.range === undefined || (typeof g.range === "string" && /^P\d+[DWMY]$/.test(g.range)), "group.range", "range must look like P90D, P12W, P6M or P1Y.");
  }
  req(root.compare === undefined || ["previous_window", "goal", "plan"].includes(root.compare as string), "compare", "compare must be previous_window, goal or plan.");
  req(root.goal === undefined || (typeof root.goal === "number" && Number.isFinite(root.goal)), "goal", "goal must be a number.");
  req(isObject(root.visual), "visual", "A recipe needs a visual.");
  const v = root.visual as Record<string, unknown>;
  req(isVisualId(v.type), "visual.type", "visual.type is not in the visual registry.");
  req(sizeKeys.includes(v.size as SizeKey), "visual.size", "visual.size must be S, W, T, L or XL.");
  req(v.colorBy === undefined || ["none", "month", "zone", "tag"].includes(v.colorBy as string), "visual.colorBy", "colorBy picks a dimension: none, month, zone or tag.");
  req(v.trendLine === undefined || typeof v.trendLine === "boolean", "visual.trendLine", "trendLine must be true or false.");
  req(v.axisFromZero === undefined || typeof v.axisFromZero === "boolean", "visual.axisFromZero", "axisFromZero must be true or false.");
  req(root.empty === undefined || ["gap", "explain", "hide"].includes(root.empty as string), "empty", "empty must be gap, explain or hide.");
  if (root.placement !== undefined) {
    req(isObject(root.placement), "placement", "placement must be an object.");
    const p = root.placement as Record<string, unknown>;
    const keys = Object.keys(p).filter((key) => !isStyleKey(key));
    req(keys.length === 1 && typeof p[keys[0]!] === "string", "placement", "placement takes exactly one of after, before or replace.");
  }
  return root as unknown as Recipe;
}

/** SPEC §4 "Data shape derivation". */
export function deriveShape(recipe: Recipe, capabilities: readonly Capability[]): DataShape {
  const capability = capabilities.find((item) => item.metric === recipe.data.metric);
  if (recipe.data.sessions?.id) return "session_streams";
  if (capability?.type === "track") return "track";
  if (capability && (capability.type === "category_series" || capability.type === "text")) return "categorical";
  if (recipe.measure.fn === "distribution" || recipe.measure.fn === "time_in_zones") return "distribution";
  if (recipe.measure.fn === "best_effort") return "best_per_duration";
  const by = recipe.group?.by;
  if (recipe.data.metric2 && recipe.measure.fn !== "ratio" && by === "session") return "pair_per_session";
  if (by === "day" || by === "week" || by === "month") return "period_series";
  if (by === "tag" || by === "sport") return "categorical";
  return "value";
}

const numeric = (capability: Capability) => capability.type === "number_series" || capability.type === "daily_value";

function findCapability(capabilities: readonly Capability[], metric: string, path: string): Capability {
  const capability = capabilities.find((item) => item.metric === metric);
  if (!capability)
    fail("METRIC_NOT_FOUND", path, `${metric} is not available on this phone.`, { availableMetrics: capabilities.map((item) => item.metric) });
  return capability!;
}

function findStyleKey(value: unknown, path: string): string | null {
  if (!isObject(value)) return null;
  for (const [key, child] of Object.entries(value)) {
    const at = path ? `${path}.${key}` : key;
    if (isStyleKey(key)) return at;
    const nested = findStyleKey(child, at);
    if (nested) return nested;
  }
  return null;
}

/** SPEC §6: runs on the phone, in this order, stops at the first error. */
export function validateRecipe(input: unknown, context: ValidationContext): ValidationResult {
  try {
    // 1. schema + unknown keys
    const recipe = checkStructure(input);
    const { capabilities } = context;
    // 2. metrics exist and types match
    const main = findCapability(capabilities, recipe.data.metric, "data.metric");
    const second = recipe.data.metric2 ? findCapability(capabilities, recipe.data.metric2, "data.metric2") : null;
    const where = recipe.data.where ? findCapability(capabilities, recipe.data.where.metric, "data.where.metric") : null;
    if (where && !numeric(where) && recipe.data.where?.between)
      fail("METRIC_TYPE_MISMATCH", "data.where.metric", `${where.metric} is ${where.type}; a numeric range needs a number series.`);
    if (second && !numeric(second))
      fail("METRIC_TYPE_MISMATCH", "data.metric2", `${second.metric} is ${second.type}; a second metric must be a number series.`);
    // 3. calculation allowed for the metric
    const fn = recipe.measure.fn;
    if (!numeric(main) && main.type !== "track" && fn !== "count")
      fail("CALC_NOT_ALLOWED", "measure.fn", `${main.metric} holds ${main.type === "text" ? "text" : "categories"}; only count is allowed.`, { allowedCalculations: ["count"] });
    if (fn === "sum" && main.aggregation === "mean_only")
      fail("CALC_NOT_ALLOWED", "measure.fn", `Summing ${main.metric} has no meaning; use mean, median, min or max.`, { allowedCalculations: ["mean", "time_weighted_mean", "median", "min", "max", "percentile", "time_in_range", "distribution", ...(main.zones?.length ? ["time_in_zones"] : [])] });
    if (fn === "time_in_zones" && !main.zones?.length)
      fail("CALC_NOT_ALLOWED", "measure.fn", `${main.metric} has no zones yet. Set zone thresholds first.`);
    if (fn === "ratio" && !second) fail("CALC_NOT_ALLOWED", "measure.fn", "ratio needs data.metric2 (metric A ÷ metric B).");
    if (fn === "percentile" && recipe.measure.p === undefined) fail("CALC_NOT_ALLOWED", "measure.p", "percentile needs p (1–99).");
    if (fn === "rolling_mean" && recipe.group?.by !== "day") fail("CALC_NOT_ALLOWED", "group.by", "rolling_mean works on daily values; set group.by to day.");
    if (fn === "best_effort" && !recipe.measure.durations?.length) fail("CALC_NOT_ALLOWED", "measure.durations", "best_effort needs durations.");
    // 4. visual accepts the derived shape
    const shape = deriveShape(recipe, capabilities);
    const visual = visualDef(recipe.visual.type);
    if (!visual.accepts.includes(shape))
      fail("VISUAL_SHAPE_MISMATCH", "visual.type", shapeMessage(recipe.visual.type, shape), { allowedVisuals: visualsFor(shape).map((item) => item.id) });
    // 5. size allowed, requirements met
    if (!visual.sizes.includes(recipe.visual.size))
      fail("SIZE_NOT_ALLOWED", "visual.size", `${visual.label} cannot be drawn at size ${recipe.visual.size}.`, { allowedSizes: visual.sizes });
    for (const requirement of visual.requires ?? []) {
      const missing = requirementMissing(requirement, recipe, capabilities, main);
      if (missing) fail("REQUIREMENT_MISSING", "visual.type", missing, { requirement });
    }
    // 6. series and title
    const series = 1 + (second && fn !== "ratio" && shape !== "pair_per_session" ? 1 : 0) + (recipe.compare === "goal" || recipe.compare === "plan" ? 1 : 0);
    if (series > DESIGNER_LIMITS.seriesPerModule || series - (recipe.compare === "goal" || recipe.compare === "plan" ? 1 : 0) > visual.maxSeries)
      fail("TOO_MANY_SERIES", "data.metric2", `${visual.label} shows at most ${Math.min(visual.maxSeries, DESIGNER_LIMITS.seriesPerModule)} series.`);
    if ([...recipe.title].length > DESIGNER_LIMITS.titleMax)
      fail("TITLE_TOO_LONG", "title", `Titles are at most ${DESIGNER_LIMITS.titleMax} characters.`, { max: DESIGNER_LIMITS.titleMax });
    // 7. no style keys
    const styleKey = findStyleKey(input, "");
    if (styleKey)
      fail("STYLE_KEY_FORBIDDEN", styleKey, "Recipes cannot set colours, fonts or styling. The app decides how modules look.");
    // 8. placement relative and the referenced id exists
    if (recipe.placement) {
      const target = recipe.placement.after ?? recipe.placement.before ?? recipe.placement.replace;
      if (!context.modules?.some((module) => module.id === target))
        fail("PLACEMENT_INVALID", "placement", `No module with id "${target}" on this dashboard.`, { moduleIds: context.modules?.map((module) => module.id) ?? [] });
    }
    // 9. draft limits
    if ((context.draftsWaiting ?? 0) >= DESIGNER_LIMITS.draftsWaiting)
      fail("DRAFT_LIMIT_REACHED", "", `At most ${DESIGNER_LIMITS.draftsWaiting} drafts can wait per dashboard.`);
    if ((context.fixAttempts ?? 0) > DESIGNER_LIMITS.fixAttempts)
      fail("FIX_ATTEMPTS_EXCEEDED", "", `A draft can be fixed at most ${DESIGNER_LIMITS.fixAttempts} times.`);
    // 10. layout limits
    const others = (context.modules ?? []).filter((module) => module.id !== context.editingId && !(recipe.placement?.replace && module.id === recipe.placement.replace));
    const adding = context.adding ?? false;
    if (adding && others.length + 1 > DESIGNER_LIMITS.modulesPerDashboard)
      fail("LAYOUT_LIMIT", "", `A dashboard holds at most ${DESIGNER_LIMITS.modulesPerDashboard} modules.`);
    if (recipe.visual.size === "XL" && others.filter((module) => module.size === "XL").length + 1 > DESIGNER_LIMITS.xlPerDashboard)
      fail("LAYOUT_LIMIT", "visual.size", `A dashboard holds at most ${DESIGNER_LIMITS.xlPerDashboard} XL modules.`, { allowedSizes: visual.sizes.filter((size) => size !== "XL") });
    return { ok: true, shape };
  } catch (error) {
    if (error instanceof Failure)
      return { ok: false, code: error.code, path: error.path, message: error.message, ...(error.hint ? { hint: error.hint } : {}) };
    throw error;
  }
}

function shapeMessage(visual: string, shape: DataShape): string {
  if (visual === "scatter") return "scatter needs two metrics per session";
  if (visual === "zones") return "zones needs a time-in-zones distribution";
  return `${visual} cannot show ${shape.replace(/_/g, " ")} data`;
}

function requirementMissing(requirement: Requirement, recipe: Recipe, capabilities: readonly Capability[], main: Capability): string | null {
  switch (requirement) {
    case "gps": return capabilities.some((item) => item.type === "track") ? null : "Route map needs GPS. No device on this phone records routes.";
    case "zones": return main.zones?.length ? null : `${main.metric} has no zone thresholds yet.`;
    case "goal": return recipe.goal !== undefined ? null : "Goal ring needs a goal value.";
    case "two_metrics": return recipe.data.metric2 ? null : "Needs a second metric (data.metric2).";
  }
}

/** Reason a visual is unavailable for a recipe-in-progress, used by "Show as" (e.g. "needs a 2nd metric"). */
export function visualBlocker(visualId: Parameters<typeof visualDef>[0], recipe: Recipe, capabilities: readonly Capability[]): string | null {
  const def = visualDef(visualId);
  if (def.comingSoon) return "coming soon";
  if (def.requires?.includes("two_metrics") && !recipe.data.metric2) return "needs a 2nd metric";
  if (def.requires?.includes("gps") && !capabilities.some((item) => item.type === "track")) return "needs GPS";
  const main = capabilities.find((item) => item.metric === recipe.data.metric);
  if (def.requires?.includes("zones") && !main?.zones?.length) return "needs zones";
  if (def.requires?.includes("goal") && recipe.goal === undefined) return "needs a goal";
  const shape = deriveShape(recipe, capabilities);
  if (!def.accepts.includes(shape)) return `doesn’t fit ${shape.replace(/_/g, " ")}`;
  return null;
}
