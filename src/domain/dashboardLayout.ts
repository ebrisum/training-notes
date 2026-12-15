import type {
  DashboardPlacement,
  DashboardPlacementPreview,
  DashboardPlacementTarget,
  DashboardWidgetSize,
} from "../contracts/dashboardLayout";

export const DASHBOARD_COLUMNS = 4;
export const DASHBOARD_MAX_ROWS = 128;

const dimensions = {
  small: { width: 2, height: 1 },
  medium: { width: 2, height: 2 },
  wide: { width: 4, height: 1 },
  large: { width: 4, height: 2 },
  extended: { width: 4, height: 3 },
} as const satisfies Record<
  DashboardWidgetSize,
  { readonly width: number; readonly height: number }
>;

export function dashboardWidgetDimensions(size: DashboardWidgetSize) {
  return dimensions[size];
}

type RowOccupancy = Uint8Array;

function readPosition(
  value: Record<string, unknown>,
): asserts value is Record<string, unknown> & DashboardPlacementTarget {
  const { x, y, size } = value;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    x < 0 ||
    y < 0 ||
    typeof size !== "string" ||
    !Object.hasOwn(dimensions, size)
  ) {
    throw new Error("Invalid dashboard coordinates or widget size");
  }
  const { width, height } = dimensions[size as DashboardWidgetSize];
  if (x + width > DASHBOARD_COLUMNS || y + height > DASHBOARD_MAX_ROWS) {
    throw new Error("Dashboard placement is outside the grid");
  }
}

function readObject(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Invalid dashboard placement");
  }
  const record = value as Record<string, unknown>;
  const actualKeys = Object.keys(record);
  if (
    actualKeys.length !== keys.length ||
    !keys.every((key) => Object.hasOwn(record, key))
  ) {
    throw new Error("Invalid dashboard placement fields");
  }
  return record;
}

function isId(value: unknown): value is string {
  return (
    typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value)
  );
}

function maskFor(placement: DashboardPlacementTarget): number {
  return ((1 << dimensions[placement.size].width) - 1) << placement.x;
}

function fits(rows: RowOccupancy, placement: DashboardPlacementTarget) {
  const mask = maskFor(placement);
  const bottom = placement.y + dimensions[placement.size].height;
  for (let row = placement.y; row < bottom; row++) {
    if ((rows[row]! & mask) !== 0) return false;
  }
  return true;
}

function occupy(rows: RowOccupancy, placement: DashboardPlacementTarget): void {
  const mask = maskFor(placement);
  const bottom = placement.y + dimensions[placement.size].height;
  for (let row = placement.y; row < bottom; row++) {
    rows[row] = rows[row]! | mask;
  }
}

export function validateDashboardLayout(
  value: unknown,
): asserts value is readonly DashboardPlacement[] {
  if (!Array.isArray(value) || value.length > DASHBOARD_MAX_ROWS * 2) {
    throw new Error("Invalid dashboard placement count");
  }

  const rows = new Uint8Array(DASHBOARD_MAX_ROWS);
  const placementIds = new Set<string>();
  for (const raw of value as readonly unknown[]) {
    const placement = readObject(raw, [
      "id",
      "moduleId",
      "moduleVersion",
      "x",
      "y",
      "size",
    ]);
    const { id, moduleId, moduleVersion } = placement;
    if (!isId(id) || !isId(moduleId)) {
      throw new Error("Invalid dashboard placement or module ID");
    }
    if (
      typeof moduleVersion !== "number" ||
      !Number.isSafeInteger(moduleVersion) ||
      moduleVersion < 1
    )
      throw new Error("Invalid dashboard module version");
    if (placementIds.has(id)) {
      throw new Error("Duplicate dashboard placement ID");
    }
    placementIds.add(id);
    readPosition(placement);
    if (!fits(rows, placement)) throw new Error("Dashboard placements overlap");
    occupy(rows, placement);
  }
}

export function dashboardReadingOrder(
  placements: readonly DashboardPlacement[],
): DashboardPlacement[] {
  return [...placements].sort(
    (a, b) =>
      a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

function firstFree(
  rows: RowOccupancy,
  size: DashboardWidgetSize,
): DashboardPlacementTarget | undefined {
  const { width, height } = dimensions[size];
  for (let y = 0; y <= DASHBOARD_MAX_ROWS - height; y++) {
    for (let x = 0; x <= DASHBOARD_COLUMNS - width; x++) {
      const position = { x, y, size };
      if (fits(rows, position)) return position;
    }
  }
  return undefined;
}

/** Place the edited widget first, leave unaffected widgets anchored, then reflow collisions. */
export function previewDashboardPlacement(
  placements: readonly DashboardPlacement[],
  id: string,
  target: DashboardPlacementTarget,
): DashboardPlacementPreview {
  validateDashboardLayout(placements);
  readPosition(readObject(target, ["x", "y", "size"]));
  const previous = placements.find((placement) => placement.id === id);
  if (!previous) throw new Error("Dashboard placement was not found");

  const selected = { ...previous, ...target };
  const rows = new Uint8Array(DASHBOARD_MAX_ROWS);
  occupy(rows, selected);

  const resolved = new Map<string, DashboardPlacement>([[id, selected]]);
  const displaced: DashboardPlacement[] = [];
  for (const placement of placements) {
    if (placement.id === id) continue;
    if (!fits(rows, placement)) {
      displaced.push(placement);
      continue;
    }
    occupy(rows, placement);
    resolved.set(placement.id, placement);
  }
  for (const placement of dashboardReadingOrder(displaced)) {
    const position = firstFree(rows, placement.size);
    if (!position) return { status: "no-space", placements };
    occupy(rows, position);
    resolved.set(placement.id, { ...placement, ...position });
  }

  return {
    status: "ready",
    placements: placements.map((placement) => resolved.get(placement.id)!),
  };
}
