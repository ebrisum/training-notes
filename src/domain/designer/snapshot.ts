import type { DashboardWidgetSize } from "../../contracts/dashboardLayout";
import type { PersonalDashboardCollection } from "../../contracts/personalDashboards";
import type { DesignerDashboard, DesignerDevice, DesignerSnapshot, ModuleRef, Recipe, SizeKey } from "../../contracts/designer";
import { dashboardReadingOrder } from "../dashboardLayout";
import { DESIGNER_LIMITS, visualDef } from "./registry";
import { parseAiAccess } from "../aiConnection";

/** Current designer file schema. Older files are upgraded one step at a time (see MIGRATIONS). */
export const DESIGNER_SCHEMA_VERSION = 2;

export function emptyDesignerSnapshot(): DesignerSnapshot {
  return { schemaVersion: DESIGNER_SCHEMA_VERSION, revision: 0, savedAt: null, appVersion: null, dashboards: [], history: {}, drafts: [], metricSettings: [], grants: [], activity: [], preferences: { sandboxEnabled: false }, outbox: [] };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

type RawFile = Record<string, unknown>;

/**
 * One function per schema step: MIGRATIONS[n] turns a version-n file into version n+1. Each step is
 * tested on its own. A migrated file is only written as a new revision; the original revision file
 * stays on disk untouched, so "Restore an earlier save" can always go back to it.
 */
export const MIGRATIONS: Readonly<Record<number, (raw: RawFile) => RawFile>> = {
  // v2: every save records when and by which app version it was written.
  1: (raw) => ({ ...raw, schemaVersion: 2, savedAt: null, appVersion: null }),
};

/** Upgrades a raw designer file to the current schema. Refuses files from a newer app. */
export function upgradeDesignerFile(input: unknown): { raw: RawFile; from: number } {
  if (!isObject(input)) throw new Error("Invalid dashboard designer file.");
  const from = input.schemaVersion;
  if (typeof from !== "number" || !Number.isSafeInteger(from) || from < 1) throw new Error(`Unsupported dashboard designer version ${String(from)}.`);
  if (from > DESIGNER_SCHEMA_VERSION)
    throw new Error(`Your dashboards were saved by a newer version of Training Notes (designer file v${from}, this app reads up to v${DESIGNER_SCHEMA_VERSION}). Update the app; nothing was changed.`);
  let raw: RawFile = input;
  for (let version = from; version < DESIGNER_SCHEMA_VERSION; version += 1) {
    const step = MIGRATIONS[version];
    if (!step) throw new Error(`No upgrade from designer file v${version}.`);
    raw = step(raw);
    if (raw.schemaVersion !== version + 1) throw new Error(`Upgrade from designer file v${version} did not produce v${version + 1}.`);
  }
  return { raw, from };
}

/** Fail safely on unsupported schemas; never silently replace the user's file. */
export function parseDesignerSnapshot(original: unknown): DesignerSnapshot {
  const input = upgradeDesignerFile(original).raw;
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
  const stamp = (value: unknown) => (typeof value === "string" && value.length <= 40 ? value : null);
  return { schemaVersion: DESIGNER_SCHEMA_VERSION, revision, savedAt: stamp(input.savedAt), appVersion: stamp(input.appVersion), dashboards, history, drafts, metricSettings, grants, activity, preferences: { sandboxEnabled: preferences.sandboxEnabled === true, ...(preferences.aiAccess ? { aiAccess: parseAiAccess(preferences.aiAccess) } : {}) }, outbox: Array.isArray(input.outbox) ? input.outbox.slice(-50) : [] } as unknown as DesignerSnapshot;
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

/** Device settings file (mode, pairing, imported draft ids). Old mode-only files read as unpaired. */
export const emptyDesignerDevice = (): DesignerDevice => ({ revision: 0, mode: "personal", pairing: null, imported: [] });

export function parseDesignerDevice(input: unknown): DesignerDevice {
  if (!isObject(input) || typeof input.revision !== "number" || !Number.isSafeInteger(input.revision) || input.revision < 0) throw new Error("Unsupported designer device file.");
  const pairing = isObject(input.pairing) && typeof input.pairing.key === "string" && typeof input.pairing.keyId === "string" && typeof input.pairing.createdAt === "string"
    ? { key: input.pairing.key, keyId: input.pairing.keyId, createdAt: input.pairing.createdAt } : null;
  const imported = Array.isArray(input.imported) ? input.imported.filter((id): id is string => typeof id === "string").slice(-500) : [];
  return { revision: input.revision, mode: input.mode === "sample" ? "sample" : "personal", pairing, imported };
}
