import type { DesignerDashboard, LayoutOp, ModuleRef, Placement, SizeKey } from "../../contracts/designer";
import { DESIGNER_LIMITS, SIZE_SPANS } from "./registry";

export type FormFactor = "phone" | "tablet";
export const GRID = {
  phone: { columns: 2, rowHeight: 84, gap: 8, padding: 16 },
  tablet: { columns: 4, rowHeight: 84, gap: 10, padding: 24 },
} as const;

export interface PlacedModule {
  readonly id: string;
  readonly col: number;
  readonly row: number;
  readonly cols: number;
  readonly rows: number;
}
export interface FreeCell { readonly col: number; readonly row: number; readonly cols: number; readonly rows: number }
export interface PackedLayout {
  readonly placed: readonly PlacedModule[];
  readonly rows: number;
  readonly free: readonly FreeCell[];
}

export function spanOf(size: SizeKey, form: FormFactor): readonly [number, number] {
  return SIZE_SPANS[size][form];
}

/**
 * CSS-grid `grid-auto-flow: row dense` over the ordered list: every module takes the first slot
 * (top to bottom, left to right) where it fits. Same order on phone and tablet.
 */
export function packModules(modules: readonly Pick<ModuleRef, "id" | "size">[], form: FormFactor, reserve: readonly { id: string; size: SizeKey }[] = []): PackedLayout {
  const columns = GRID[form].columns;
  const grid: boolean[][] = [];
  const free = (row: number, col: number) => !grid[row]?.[col];
  const fits = (row: number, col: number, cols: number, rows: number) => {
    if (col + cols > columns) return false;
    for (let r = row; r < row + rows; r++) for (let c = col; c < col + cols; c++) if (!free(r, c)) return false;
    return true;
  };
  const placed: PlacedModule[] = [];
  for (const module of [...modules, ...reserve]) {
    const [cols, rows] = spanOf(module.size, form);
    for (let row = 0; ; row++) {
      let done = false;
      for (let col = 0; col + cols <= columns; col++) {
        if (!fits(row, col, cols, rows)) continue;
        for (let r = row; r < row + rows; r++) {
          grid[r] ??= [];
          for (let c = col; c < col + cols; c++) grid[r]![c] = true;
        }
        placed.push({ id: module.id, col, row, cols, rows });
        done = true;
        break;
      }
      if (done) break;
    }
  }
  const height = grid.length;
  const holes: FreeCell[] = [];
  for (let row = 0; row < height; row++) {
    let start = -1;
    for (let col = 0; col <= columns; col++) {
      const empty = col < columns && free(row, col);
      if (empty && start < 0) start = col;
      if (!empty && start >= 0) { holes.push({ row, col: start, cols: col - start, rows: 1 }); start = -1; }
    }
  }
  if (!holes.length && modules.length < DESIGNER_LIMITS.modulesPerDashboard)
    holes.push({ row: height, col: 0, cols: Math.min(2, columns), rows: 1 });
  return { placed, rows: Math.max(height, holes.reduce((max, hole) => Math.max(max, hole.row + 1), 0)), free: holes };
}

export interface LayoutCounts { readonly modules: number; readonly xl: number }
export const layoutCounts = (modules: readonly ModuleRef[]): LayoutCounts => ({ modules: modules.length, xl: modules.filter((module) => module.size === "XL").length });

export function canAdd(modules: readonly ModuleRef[], size: SizeKey): string | null {
  if (modules.length >= DESIGNER_LIMITS.modulesPerDashboard) return `This dashboard is full (${DESIGNER_LIMITS.modulesPerDashboard} modules).`;
  if (size === "XL" && layoutCounts(modules).xl >= DESIGNER_LIMITS.xlPerDashboard) return `At most ${DESIGNER_LIMITS.xlPerDashboard} XL modules per dashboard.`;
  return null;
}

export function moduleId(title: string, taken: readonly string[]): string {
  const base = title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "module";
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}_${n}`;
  return id;
}

/** Insert relative to another module. Placement is always relative; unknown anchors append. */
export function insertModule(modules: readonly ModuleRef[], module: ModuleRef, placement?: Placement): ModuleRef[] {
  const list = modules.filter((item) => item.id !== module.id);
  if (placement?.replace) {
    const index = list.findIndex((item) => item.id === placement.replace);
    if (index >= 0) { list.splice(index, 1, module); return list; }
  }
  const anchor = placement?.after ?? placement?.before;
  const index = anchor ? list.findIndex((item) => item.id === anchor) : -1;
  if (index < 0) return [...list, module];
  list.splice(placement?.after ? index + 1 : index, 0, module);
  return list;
}

export function moveBy(modules: readonly ModuleRef[], id: string, delta: -1 | 1): ModuleRef[] {
  const list = [...modules];
  const index = list.findIndex((item) => item.id === id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= list.length) return list;
  [list[index], list[target]] = [list[target]!, list[index]!];
  return list;
}

/** Move so the module lands at `toIndex` in the resulting list (drag to reorder). */
export function moveTo(modules: readonly ModuleRef[], id: string, toIndex: number): ModuleRef[] {
  const list = [...modules];
  const index = list.findIndex((item) => item.id === id);
  if (index < 0) return list;
  const [item] = list.splice(index, 1);
  list.splice(Math.max(0, Math.min(list.length, toIndex)), 0, item!);
  return list;
}

export function resize(modules: readonly ModuleRef[], id: string, size: SizeKey): ModuleRef[] {
  return modules.map((item) => item.id === id ? { ...item, size, ...(item.recipe ? { recipe: { ...item.recipe, visual: { ...item.recipe.visual, size } } } : {}) } : item);
}

export function duplicate(modules: readonly ModuleRef[], id: string): ModuleRef[] {
  const source = modules.find((item) => item.id === id);
  if (!source || canAdd(modules, source.size)) return [...modules];
  const copy: ModuleRef = { ...source, id: moduleId(`${source.id}_copy`, modules.map((item) => item.id)), origin: "user", emphasis: "normal" };
  return insertModule(modules, copy, { after: id });
}

export const removeModule = (modules: readonly ModuleRef[], id: string) => modules.filter((item) => item.id !== id);

/** Snap a resize-handle drag (in grid cells) to the nearest allowed size. */
export function snapSize(cols: number, rows: number, allowed: readonly SizeKey[], form: FormFactor): SizeKey | null {
  let best: SizeKey | null = null;
  let bestDistance = Infinity;
  for (const size of allowed) {
    if (form === "phone" && size === "XL") continue;
    const [c, r] = spanOf(size, form);
    const distance = Math.abs(c - cols) + Math.abs(r - rows);
    if (distance < bestDistance) { best = size; bestDistance = distance; }
  }
  return best;
}

/** Apply a layout draft (reorder / resize / remove). Unknown ids fail. */
export function applyLayoutOps(modules: readonly ModuleRef[], ops: readonly LayoutOp[]): ModuleRef[] {
  let list = [...modules];
  for (const op of ops) {
    if (!list.some((item) => item.id === op.id)) throw new Error(`No module ${op.id}`);
    if (op.op === "remove") list = removeModule(list, op.id);
    else if (op.op === "resize") list = resize(list, op.id, op.size);
    else {
      const item = list.find((entry) => entry.id === op.id)!;
      list = insertModule(list, item, op.after ? { after: op.after } : op.before ? { before: op.before } : undefined);
    }
  }
  return list;
}

/** New version of a dashboard after an approved change (undo = previous version). */
export function nextVersion(dashboard: DesignerDashboard, modules: readonly ModuleRef[], now: string, patch: Partial<Pick<DesignerDashboard, "name" | "scope" | "pinnedInJournal">> = {}): DesignerDashboard {
  return { ...dashboard, ...patch, modules, version: dashboard.version + 1, updatedAt: now };
}
