import type { DashboardSnapshot } from "../contracts/dashboard";
import type { PersonalDashboardCollection, PersonalDashboardDefault } from "../contracts/personalDashboards";
import type { RecipeCollection } from "../contracts/recipeInstallation";
import { parseDashboardSnapshot } from "./dashboard";
import { validateTrainingId } from "./training";

export const personalDashboardLimit = 24;
export const personalDashboardTitleLimit = 72;

export function dashboardTitle(value: unknown): string {
  if (typeof value !== "string") throw new Error("Enter a dashboard name.");
  const title = value.trim();
  if (
    !title ||
    title.length > personalDashboardTitleLimit ||
    /[\u0000-\u001f\u007f]/u.test(title)
  )
    throw new Error("Enter a dashboard name with up to 72 characters.");
  return title;
}

export function migratePersonalDashboards(
  old: DashboardSnapshot,
): PersonalDashboardCollection {
  const keep =
    old.revision > 0 || old.context !== null || old.placements.length > 0;
  return {
    revision: 0,
    activeId: keep ? "personal" : null,
    defaultDashboard: null,
    items: keep
      ? [{ id: "personal", title: "Personal dashboard", layout: old }]
      : [],
  };
}

function record(
  input: unknown,
  fields: readonly string[],
): Record<string, unknown> {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Reflect.ownKeys(input).length !== fields.length ||
    fields.some((key) => !Object.hasOwn(input, key))
  )
    throw new Error("Invalid personal dashboard record.");
  return input as Record<string, unknown>;
}

export function parsePersonalDashboards(
  input: unknown,
): PersonalDashboardCollection {
  const hasDefault = !!input && typeof input === "object" && Object.hasOwn(input, "defaultDashboard");
  const { revision, activeId, items, defaultDashboard } = record(input, [
    "revision",
    "activeId",
    "items",
    ...(hasDefault ? ["defaultDashboard"] : []),
  ]);
  if (
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !Array.isArray(items) ||
    items.length > personalDashboardLimit
  )
    throw new Error("Invalid personal dashboard collection.");
  const seen = new Set<string>();
  const dashboards = items.map((value) => {
    const { id, title, layout } = record(value, ["id", "title", "layout"]);
    validateTrainingId(id);
    if (seen.has(id)) throw new Error("Duplicate personal dashboard ID.");
    seen.add(id);
    return {
      id,
      title: dashboardTitle(title),
      layout: parseDashboardSnapshot(layout),
    };
  });
  if (activeId !== null) {
    validateTrainingId(activeId);
    if (!seen.has(activeId))
      throw new Error("Selected dashboard is unavailable.");
  }
  const launch = hasDefault ? parsePersonalDashboardDefault(defaultDashboard) : null;
  if (launch?.kind === "personal" && !seen.has(launch.id)) throw new Error("Default dashboard is unavailable.");
  return { revision, activeId, defaultDashboard: launch, items: dashboards };
}

export function parsePersonalDashboardDefault(input: unknown): PersonalDashboardDefault | null {
  if (input === null) return null;
  const kind = (input as { kind?: unknown } | null)?.kind;
  if (kind === "personal") {
    const item = record(input, ["kind", "id"]);
    validateTrainingId(item.id);
    return { kind, id: item.id };
  }
  if (kind === "recipe") {
    const item = record(input, ["kind", "digest"]);
    if (typeof item.digest !== "string" || !/^[a-f0-9]{64}$/.test(item.digest)) throw new Error("Invalid default recipe digest.");
    return { kind, digest: item.digest };
  }
  throw new Error("Invalid default dashboard preference.");
}

/** Last-used selection alone never opens a dashboard on a new tab visit. */
export function personalDashboardLaunch(collection: PersonalDashboardCollection, installed: RecipeCollection | null): { reference: PersonalDashboardDefault; title: string } | null {
  const reference = collection.defaultDashboard;
  if (!reference) return null;
  if (reference.kind === "personal") {
    const item = collection.items.find(item => item.id === reference.id);
    return item ? { reference, title: item.title } : null;
  }
  const item = installed?.installs.find(item => item.digest === reference.digest);
  return item ? { reference, title: item.recipe.title } : null;
}

export function sameDashboardDefault(left: PersonalDashboardDefault | null, right: PersonalDashboardDefault): boolean {
  return left?.kind === right.kind && (left.kind === "personal" && right.kind === "personal" ? left.id === right.id : left.kind === "recipe" && right.kind === "recipe" && left.digest === right.digest);
}
