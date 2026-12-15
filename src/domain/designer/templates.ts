import type { Capability, DashboardScope, DesignerDashboard, ModuleRef, Recipe, SizeKey } from "../../contracts/designer";
import { DEVICE_METRICS } from "./engine";
import { DESIGNER_LIMITS } from "./registry";
import { validateRecipe } from "./validator";

type RecipeInput = Omit<Recipe, "schema" | "visual"> & { visual: Recipe["visual"] };
const recipe = (input: RecipeInput): Recipe => ({ schema: "module.recipe/1", ...input });
const mod = (id: string, input: RecipeInput): ModuleRef => ({ id, size: input.visual.size, tier: "recipe", recipe: recipe(input), origin: "template" });

export interface DashboardTemplate {
  readonly id: string;
  readonly name: string;
  readonly scope: DashboardScope;
  readonly modules: readonly ModuleRef[];
  /** Inputs the template asks for, e.g. "a race date". */
  readonly asks?: string;
}

export const STARTER_TEMPLATES: readonly DashboardTemplate[] = [
  {
    id: "cycling_endurance", name: "Cycling endurance", scope: { sport: "cycling", range: "P90D" },
    modules: [
      mod("weekly_volume", { title: "Weekly cycling volume", data: { metric: "duration" }, measure: { fn: "sum" }, group: { by: "week" }, visual: { type: "bars", size: "L" } }),
      mod("sessions_week", { title: "Sessions this week", data: { metric: "sessions" }, measure: { fn: "count" }, group: { range: "P7D" }, visual: { type: "stat", size: "S" } }),
      mod("hr_28d", { title: "Heart rate · 28-day mean", data: { metric: "heart_rate" }, measure: { fn: "time_weighted_mean" }, group: { range: "P28D" }, visual: { type: "stat", size: "S" } }),
      mod("aerobic_efficiency", { title: "Aerobic efficiency", data: { metric: "power", metric2: "heart_rate", sessions: { environment: "indoor", minDuration: "PT45M" } }, measure: { fn: "ratio" }, visual: { type: "stat_trend", size: "T" } }),
      mod("bike_hours", { title: "Bike hours", data: { metric: "duration" }, measure: { fn: "sum" }, group: { range: "P28D" }, compare: "previous_window", visual: { type: "compare", size: "T" } }),
      mod("power_vs_hr", { title: "Power vs heart rate", data: { metric: "power", metric2: "heart_rate", sessions: { environment: "indoor", minDuration: "PT45M" } }, measure: { fn: "mean" }, group: { by: "session" }, visual: { type: "scatter", size: "L", colorBy: "month", trendLine: true } }),
    ],
  },
  {
    id: "run_base", name: "Run base building", scope: { sport: "running", range: "P90D" },
    modules: [
      mod("weekly_distance", { title: "Weekly distance", data: { metric: "distance" }, measure: { fn: "sum" }, group: { by: "week" }, visual: { type: "bars", size: "L" } }),
      mod("runs_week", { title: "Runs this week", data: { metric: "sessions" }, measure: { fn: "count" }, group: { range: "P7D" }, visual: { type: "stat", size: "S" } }),
      mod("long_run", { title: "Longest run", data: { metric: "duration" }, measure: { fn: "max" }, group: { range: "P28D" }, compare: "previous_window", visual: { type: "stat_change", size: "S" } }),
      mod("easy_hr", { title: "Heart rate per week", data: { metric: "heart_rate" }, measure: { fn: "time_weighted_mean" }, group: { by: "week" }, visual: { type: "line", size: "W" } }),
      mod("running_power", { title: "Running power", data: { metric: "running_power" }, measure: { fn: "mean" }, group: { by: "week" }, visual: { type: "line", size: "W" } }),
    ],
  },
  {
    id: "triathlon_week", name: "Triathlon week", scope: { range: "P28D" },
    modules: [
      mod("time_per_sport", { title: "Hours per sport", data: { metric: "duration" }, measure: { fn: "sum" }, group: { by: "sport" }, visual: { type: "table", size: "W" } }),
      mod("sessions_week_tri", { title: "Sessions this week", data: { metric: "sessions" }, measure: { fn: "count" }, group: { range: "P7D" }, visual: { type: "stat", size: "S" } }),
      mod("hours_week_tri", { title: "Hours this week", data: { metric: "duration" }, measure: { fn: "sum" }, group: { range: "P7D" }, compare: "previous_window", visual: { type: "stat_change", size: "S" } }),
      mod("swim_strokes", { title: "Swim strokes", data: { metric: "swim_strokes", sessions: { sport: "swimming" } }, measure: { fn: "mean" }, group: { by: "week" }, visual: { type: "line", size: "W" } }),
      mod("training_days", { title: "Training days", data: { metric: "sessions" }, measure: { fn: "count" }, group: { by: "day" }, visual: { type: "calendar", size: "W" } }),
    ],
  },
  {
    id: "recovery_sleep", name: "Recovery & sleep", scope: { range: "P28D" },
    modules: [
      mod("sleep", { title: "Sleep per night", data: { metric: "sleep" }, measure: { fn: "mean" }, group: { by: "day" }, visual: { type: "bars", size: "W" } }),
      mod("hrv", { title: "HRV · 28-day mean", data: { metric: "hrv" }, measure: { fn: "mean" }, visual: { type: "stat", size: "S" } }),
      mod("load_week", { title: "Hours this week", data: { metric: "duration" }, measure: { fn: "sum" }, group: { range: "P7D" }, visual: { type: "stat", size: "S" } }),
      mod("tags", { title: "How sessions felt", data: { metric: "tags" }, measure: { fn: "count" }, visual: { type: "notes_tags", size: "W" } }),
    ],
  },
  {
    id: "race_countdown", name: "Race countdown", scope: { range: "P84D" }, asks: "a race date",
    modules: [
      mod("weekly_goal", { title: "Hours this week", data: { metric: "duration" }, measure: { fn: "sum" }, group: { range: "P7D" }, goal: 10, visual: { type: "goal_ring", size: "S" } }),
      mod("build_hours", { title: "Build volume", data: { metric: "duration" }, measure: { fn: "sum" }, group: { by: "week" }, visual: { type: "cumulative", size: "L" } }),
      mod("sessions_block", { title: "Sessions in block", data: { metric: "sessions" }, measure: { fn: "count" }, visual: { type: "stat", size: "S" } }),
    ],
  },
];

export interface FitReport { readonly fill: number; readonly missing: readonly string[]; readonly text: string }

/** Which modules fill from this phone's data. "Fits your devices" / "1 module needs a swim device". */
export function templateFit(modules: readonly ModuleRef[], capabilities: readonly Capability[], asks?: string): FitReport {
  const missing: string[] = [];
  for (const module of modules) {
    if (!module.recipe) continue;
    const result = validateRecipe(module.recipe, { capabilities });
    if (!result.ok && result.code === "METRIC_NOT_FOUND") {
      const metric = result.path === "data.metric2" ? module.recipe.data.metric2! : result.path === "data.where.metric" ? module.recipe.data.where!.metric : module.recipe.data.metric;
      missing.push(DEVICE_METRICS[metric] ?? metric);
    } else if (!result.ok && result.code === "REQUIREMENT_MISSING") missing.push("GPS");
  }
  const fill = modules.length - missing.length;
  const unique = [...new Set(missing)];
  let text = !missing.length ? "Fits your devices" : `${missing.length} module${missing.length > 1 ? "s" : ""} need${missing.length > 1 ? "" : "s"} ${unique.join(" or ")}`;
  if (asks) text = missing.length ? `${text} · asks for ${asks}` : `Asks for ${asks}`;
  return { fill, missing, text };
}

export interface LayoutFile {
  readonly schema: "dashboard.layout/1";
  readonly name: string;
  readonly scope: DashboardScope;
  readonly modules: readonly Pick<ModuleRef, "id" | "size" | "tier" | "recipe" | "sandbox">[];
  readonly includesSandbox: boolean;
}

/** Share format. Never contains session data, notes or values. Sandbox only when ticked. */
export function exportLayout(dashboard: DesignerDashboard, includeSandbox: boolean): LayoutFile {
  const modules = dashboard.modules
    .filter((module) => module.tier === "recipe" || (includeSandbox && module.sandbox?.shareable !== false))
    .map((module) => module.tier === "recipe"
      ? { id: module.id, size: module.size, tier: "recipe" as const, recipe: module.recipe! }
      : { id: module.id, size: module.size, tier: "sandbox" as const, sandbox: { ...module.sandbox!, lookCheck: undefined } });
  return { schema: "dashboard.layout/1", name: dashboard.name, scope: dashboard.scope, modules, includesSandbox: modules.some((module) => module.tier === "sandbox") };
}

export const layoutLink = (file: LayoutFile) => `trainingnotes://layout?json=${encodeURIComponent(JSON.stringify(file))}`;

export interface ImportReport {
  readonly name: string;
  readonly scope: DashboardScope;
  readonly modules: readonly ModuleRef[];
  readonly fill: number;
  readonly needs: readonly string[];
  readonly rejected: readonly { id: string; reason: string }[];
  readonly summary: string;
}

const SIZES: readonly SizeKey[] = ["S", "W", "T", "L", "XL"];

/** Validate every module against the receiver's capabilities. Unfillable modules become "Device missing" placeholders. */
export function importLayout(text: string, capabilities: readonly Capability[], sandboxEnabled: boolean): ImportReport {
  let raw: unknown;
  const source = text.trim().startsWith("trainingnotes://") ? decodeURIComponent(text.trim().replace(/^trainingnotes:\/\/layout\?json=/, "")) : text;
  try { raw = JSON.parse(source); } catch { throw new Error("This file is not a dashboard layout (invalid JSON)."); }
  const file = raw as Partial<LayoutFile> & Record<string, unknown>;
  if (!file || typeof file !== "object" || file.schema !== "dashboard.layout/1") throw new Error("Unknown layout format. Expected dashboard.layout/1.");
  const extra = Object.keys(file).filter((key) => !["schema", "name", "scope", "modules", "includesSandbox"].includes(key));
  if (extra.length) throw new Error(`Layout files carry no data. Unexpected field: ${extra[0]}.`);
  if (typeof file.name !== "string" || !file.name.trim() || !Array.isArray(file.modules) || !file.scope || typeof file.scope.range !== "string")
    throw new Error("This layout is missing its name, scope or modules.");
  const modules: ModuleRef[] = [];
  const rejected: { id: string; reason: string }[] = [];
  const needs: string[] = [];
  for (const entry of file.modules.slice(0, DESIGNER_LIMITS.modulesPerDashboard)) {
    const id = typeof entry?.id === "string" ? entry.id.slice(0, 60) : `module_${modules.length + 1}`;
    if (entry?.tier === "sandbox") {
      if (!sandboxEnabled || !entry.sandbox || typeof entry.sandbox.code !== "string") { rejected.push({ id, reason: "Experimental modules are switched off" }); continue; }
      modules.push({ id, size: SIZES.includes(entry.size as SizeKey) ? entry.size as SizeKey : "L", tier: "sandbox", sandbox: { ...entry.sandbox, shareable: false }, origin: "template", originDetail: "Shared layout" });
      continue;
    }
    const result = validateRecipe(entry?.recipe, { capabilities });
    if (!result.ok && result.code !== "METRIC_NOT_FOUND" && result.code !== "REQUIREMENT_MISSING") { rejected.push({ id, reason: result.message }); continue; }
    const recipe = entry!.recipe as Recipe;
    if (!result.ok) {
      const metric = result.path === "data.metric2" ? recipe.data.metric2! : result.path === "data.where.metric" ? recipe.data.where!.metric : recipe.data.metric;
      needs.push(result.code === "REQUIREMENT_MISSING" ? "GPS" : DEVICE_METRICS[metric] ?? metric);
    }
    modules.push({ id, size: recipe.visual.size, tier: "recipe", recipe, origin: "template", originDetail: "Shared layout" });
  }
  const fill = modules.length - needs.length;
  const parts = [`${fill} fill in from your data`];
  if (needs.length) parts.push(`${needs.length} need${needs.length > 1 ? "" : "s"} ${[...new Set(needs)].join(" or ")}`);
  if (rejected.length) parts.push(`${rejected.length} could not be read`);
  return { name: file.name.trim().slice(0, 72), scope: { range: file.scope.range, ...(file.scope.sport ? { sport: file.scope.sport } : {}) }, modules, fill, needs, rejected, summary: parts.join(", ") };
}
