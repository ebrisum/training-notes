import type { DashboardScope, DesignerDashboard, DesignerSnapshot, ModuleRef } from "../../contracts/designer";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const titleOf = (module: ModuleRef) => module.recipe?.title ?? module.sandbox?.title ?? module.id;

export interface ModuleMerge {
  readonly modules: readonly ModuleRef[];
  /** Plain-language notes on what came in from the other change, for a one-line notice. */
  readonly notes: readonly string[];
}

/**
 * Three-way merge of a dashboard's module list.
 *   base   — what the user started editing from
 *   mine   — the user's working copy
 *   theirs — what was saved meanwhile (an approved draft, a template, another screen)
 * The user's own edits win where both touched the same module; everything else from the other
 * change is kept. The result never loses a module either side added.
 */
export function mergeModules(base: readonly ModuleRef[], mine: readonly ModuleRef[], theirs: readonly ModuleRef[]): ModuleMerge {
  const byId = (list: readonly ModuleRef[]) => new Map(list.map((module) => [module.id, module]));
  const [baseMap, mineMap, theirMap] = [byId(base), byId(mine), byId(theirs)];
  const notes: string[] = [];
  const result: ModuleRef[] = [];

  for (const module of mine) {
    const before = baseMap.get(module.id);
    const other = theirMap.get(module.id);
    if (!before) { result.push(module); continue; } // added by me
    const mineChanged = !same(module, before);
    if (!other) {
      // Removed meanwhile. Keep it only if I changed it, so my edit is not lost.
      if (mineChanged) { result.push(module); notes.push(`Kept “${titleOf(module)}”: it was removed elsewhere, but you had changed it.`); }
      else notes.push(`“${titleOf(module)}” was removed elsewhere.`);
      continue;
    }
    const theirsChanged = !same(other, before);
    if (mineChanged && theirsChanged && !same(module, other)) { result.push(module); notes.push(`“${titleOf(module)}” was changed in both places; your version was kept.`); }
    else result.push(mineChanged ? module : other);
  }

  // Modules added meanwhile: insert after the module that precedes them in "theirs".
  theirs.forEach((module, index) => {
    if (baseMap.has(module.id) || mineMap.has(module.id)) return;
    let at = result.length;
    for (let back = index - 1; back >= 0; back -= 1) {
      const found = result.findIndex((item) => item.id === theirs[back]!.id);
      if (found >= 0) { at = found + 1; break; }
    }
    result.splice(at, 0, module);
    notes.push(`Added “${titleOf(module)}” that arrived while you were editing.`);
  });
  return { modules: result, notes };
}

/** Saves an edit made from `base`: a plain save when nothing changed meanwhile, otherwise a merge. */
export function saveDashboardEdit(
  snapshot: DesignerSnapshot,
  base: DesignerDashboard,
  mine: { modules: readonly ModuleRef[]; scope: DashboardScope },
  now: string,
): { snapshot: DesignerSnapshot; notes: readonly string[] } {
  const latest = snapshot.dashboards.find((item) => item.id === base.id);
  if (!latest) throw new Error("This dashboard was removed while you were editing it.");
  const merged = latest.version === base.version ? { modules: mine.modules, notes: [] } : mergeModules(base.modules, mine.modules, latest.modules);
  const scope = same(mine.scope, base.scope) ? latest.scope : mine.scope;
  const next: DesignerDashboard = { ...latest, modules: merged.modules, scope, version: latest.version + 1, updatedAt: now };
  return { snapshot: pushVersion(snapshot, latest, next), notes: merged.notes };
}

// ---- Version history -----------------------------------------------------------------------

export const HISTORY_LIMIT = 20;

/** Replaces a dashboard and keeps the version it replaces (last 20). */
export function pushVersion(snapshot: DesignerSnapshot, previous: DesignerDashboard, next: DesignerDashboard): DesignerSnapshot {
  return {
    ...snapshot,
    dashboards: snapshot.dashboards.map((item) => (item.id === previous.id ? next : item)),
    history: { ...snapshot.history, [previous.id]: [...(snapshot.history[previous.id] ?? []), previous].slice(-HISTORY_LIMIT) },
  };
}

export interface VersionChange {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly resized: readonly string[];
  readonly edited: readonly string[];
  readonly moved: boolean;
  readonly scopeChanged: boolean;
}

/** What changed from `from` to `to`, in module titles. */
export function describeVersionChange(from: DesignerDashboard, to: DesignerDashboard): VersionChange {
  const before = new Map(from.modules.map((module) => [module.id, module]));
  const after = new Map(to.modules.map((module) => [module.id, module]));
  const kept = to.modules.filter((module) => before.has(module.id)).map((module) => module.id);
  const keptBefore = from.modules.filter((module) => after.has(module.id)).map((module) => module.id);
  return {
    added: to.modules.filter((module) => !before.has(module.id)).map(titleOf),
    removed: from.modules.filter((module) => !after.has(module.id)).map(titleOf),
    resized: to.modules.filter((module) => before.has(module.id) && before.get(module.id)!.size !== module.size).map(titleOf),
    edited: to.modules.filter((module) => before.has(module.id) && !same({ ...before.get(module.id), size: null }, { ...module, size: null })).map(titleOf),
    moved: !same(kept, keptBefore),
    scopeChanged: !same(from.scope, to.scope),
  };
}

export function summarizeVersionChange(change: VersionChange): string {
  const parts = [
    change.added.length ? `added ${change.added.join(", ")}` : "",
    change.removed.length ? `removed ${change.removed.join(", ")}` : "",
    change.resized.length ? `resized ${change.resized.join(", ")}` : "",
    change.edited.length ? `edited ${change.edited.join(", ")}` : "",
    change.moved ? "reordered" : "",
    change.scopeChanged ? "changed the range or sport" : "",
  ].filter(Boolean);
  return parts.length ? `${parts.join(" · ")}` : "no visible change";
}

/** Brings back an earlier version as the newest one. The current version goes into history, so restoring is itself undoable. */
export function restoreVersion(snapshot: DesignerSnapshot, dashboardId: string, version: number, now: string): DesignerSnapshot {
  const current = snapshot.dashboards.find((item) => item.id === dashboardId);
  if (!current) throw new Error("This dashboard no longer exists.");
  const earlier = (snapshot.history[dashboardId] ?? []).find((item) => item.version === version);
  if (!earlier) throw new Error(`Version ${version} is no longer in the history.`);
  // Keep things that are not part of the layout (name, pin) as they are now.
  const next: DesignerDashboard = { ...earlier, id: current.id, name: current.name, pinnedInJournal: current.pinnedInJournal, version: current.version + 1, updatedAt: now };
  return pushVersion(snapshot, current, next);
}
