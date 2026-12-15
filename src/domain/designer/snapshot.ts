import type { DashboardWidgetSize } from "../../contracts/dashboardLayout";
import type { PersonalDashboardCollection } from "../../contracts/personalDashboards";
import type { DesignerDashboard, DesignerSnapshot, ModuleRef, Recipe, SizeKey } from "../../contracts/designer";
import { dashboardReadingOrder } from "../dashboardLayout";
import { DESIGNER_LIMITS, visualDef } from "./registry";

export function emptyDesignerSnapshot(): DesignerSnapshot {
  return { schemaVersion: 1, revision: 0, dashboards: [], history: {}, drafts: [], metricSettings: [], grants: [], activity: [], preferences: { sandboxEnabled: false }, outbox: [] };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Fail safely on unsupported schemas; never silently replace the user's file. */
export function parseDesignerSnapshot(input: unknown): DesignerSnapshot {
  if (!isObject(input)) throw new Error("Invalid dashboard designer file.");
  if (input.schemaVersion !== 1) throw new Error(`Unsupported dashboard designer version ${String(input.schemaVersion)}.`);
  const { revision, dashboards, history, drafts, metricSettings, grants, activity, preferences } = input;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) throw new Error("Invalid dashboard designer revision.");
  if (!Array.isArray(dashboards) || !Array.isArray(drafts) || !Array.isArray(metricSettings) || !Array.isArray(grants) || !Array.isArray(activity) || !isObject(history) || !isObject(preferences))
    throw new Error("Invalid dashboard designer file.");
  const ids = new Set<string>();
  for (const dashboard of dashboards) {
    if (!isObject(dashboard) || typeof dashboard.id !== "string" || typeof dashboard.name !== "string" || !Array.isArray(dashboard.modules) || !isObject(dashboard.scope) || typeof dashboard.version !== "number")
      throw new Error("Invalid designer dashboard.");
    if (ids.has(dashboard.id)) throw new Error("Duplicate designer dashboard id.");
    ids.add(dashboard.id);
    if (dashboard.modules.length > DESIGNER_LIMITS.modulesPerDashboard) throw new Error("Too many modules on a dashboard.");
    for (const module of dashboard.modules) {
      if (!isObject(module) || typeof module.id !== "string" || typeof module.size !== "string" || (module.tier !== "recipe" && module.tier !== "sandbox"))
        throw new Error("Invalid designer module.");
      if ("x" in module || "y" in module) throw new Error("Designer modules never store coordinates.");
    }
  }
  return { schemaVersion: 1, revision, dashboards, history, drafts, metricSettings, grants, activity, preferences: { sandboxEnabled: preferences.sandboxEnabled === true }, outbox: Array.isArray(input.outbox) ? input.outbox.slice(-50) : [] } as unknown as DesignerSnapshot;
}

const OLD_SIZE: Readonly<Record<DashboardWidgetSize, SizeKey>> = { small: "S", medium: "T", wide: "W", large: "L", extended: "L" };

function fitSize(recipe: Omit<Recipe, "visual"> & { visual: { type: Recipe["visual"]["type"] } }, wanted: SizeKey): Recipe {
  const sizes = visualDef(recipe.visual.type).sizes;
  // Nearest allowed size: grow or shrink by the smallest step from what the old layout used.
  const nearest: Readonly<Record<SizeKey, readonly SizeKey[]>> = { S: ["S", "W", "T", "L", "XL"], W: ["W", "S", "T", "L", "XL"], T: ["T", "W", "L", "S", "XL"], L: ["L", "T", "W", "XL", "S"], XL: ["XL", "L", "T", "W", "S"] };
  const size = nearest[wanted].find((candidate) => sizes.includes(candidate))!;
  return { ...recipe, visual: { type: recipe.visual.type, size } } as Recipe;
}

const OLD_MODULES: Readonly<Record<string, (size: SizeKey) => Recipe>> = {
  power: (size) => fitSize({ schema: "module.recipe/1", title: "Power", data: { metric: "power" }, measure: { fn: "time_weighted_mean" }, group: { by: "week" }, visual: { type: "line" } }, size),
  "heart-rate": (size) => fitSize({ schema: "module.recipe/1", title: "Heart rate", data: { metric: "heart_rate" }, measure: { fn: "time_weighted_mean" }, group: { by: "week" }, visual: { type: "line" } }, size),
  "power-heart-rate": (size) => fitSize({ schema: "module.recipe/1", title: "Aerobic efficiency", data: { metric: "power", metric2: "heart_rate" }, measure: { fn: "ratio" }, visual: { type: "stat_trend" } }, size),
};

/** Convert the existing x/y personal dashboards into ordered modules with size keys (reading order). */
export function migrateToDesigner(old: PersonalDashboardCollection | null, now: string): DesignerSnapshot {
  const snapshot = emptyDesignerSnapshot();
  if (!old?.items.length) return snapshot;
  const dashboards: DesignerDashboard[] = old.items.map((item) => {
    const modules: ModuleRef[] = [];
    let xl = 0;
    for (const placement of dashboardReadingOrder(item.layout.placements)) {
      const make = OLD_MODULES[placement.moduleId];
      if (!make || modules.length >= DESIGNER_LIMITS.modulesPerDashboard) continue;
      let recipe = make(OLD_SIZE[placement.size]);
      if (recipe.visual.size === "XL" && ++xl > DESIGNER_LIMITS.xlPerDashboard) recipe = { ...recipe, visual: { ...recipe.visual, size: "L" } };
      modules.push({ id: placement.id.replace(/[^A-Za-z0-9_]/g, "_"), size: recipe.visual.size, tier: "recipe", recipe, origin: "user" });
    }
    return { id: item.id, name: item.title, scope: { range: "P90D" }, modules, pinnedInJournal: item.id === old.activeId, version: 1, updatedAt: now };
  });
  return { ...snapshot, dashboards };
}
