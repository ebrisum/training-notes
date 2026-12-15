import type {
  DashboardPlacement,
  DashboardPlacementTarget,
  DashboardWidgetSize,
} from "../contracts/dashboardLayout";
import {
  DASHBOARD_COLUMNS,
  DASHBOARD_MAX_ROWS,
  dashboardWidgetDimensions,
  validateDashboardLayout,
} from "./dashboardLayout";

const widgetSizes: readonly DashboardWidgetSize[] = [
  "small",
  "medium",
  "wide",
  "large",
  "extended",
];

function clamp(value: number, maximum: number): number {
  return Math.max(0, Math.min(maximum, value));
}

// Exactly half a cell stays nearer the original anchor, in either direction.
function snapDelta(value: number): number {
  return Math.sign(value) * Math.max(0, Math.ceil(Math.abs(value) - 0.5));
}

/** Translate pointer deltas to a bounded grid target; collision reflow stays separate. */
export function dashboardGestureTarget(
  placement: DashboardPlacement,
  mode: "move" | "resize",
  dx: number,
  dy: number,
  columnPitch: number,
  rowPitch: number,
  sizes: readonly DashboardWidgetSize[],
): DashboardPlacementTarget {
  validateDashboardLayout([placement]);
  if (mode !== "move" && mode !== "resize")
    throw new Error("Unsupported dashboard gesture mode");
  if (
    ![dx, dy, columnPitch, rowPitch].every(Number.isFinite) ||
    columnPitch <= 0 ||
    rowPitch <= 0
  )
    throw new Error(
      "Dashboard gesture requires finite deltas and positive cell pitches",
    );
  if (
    !Array.isArray(sizes) ||
    sizes.length === 0 ||
    sizes.length > widgetSizes.length ||
    sizes.some((size) => !widgetSizes.includes(size)) ||
    new Set(sizes).size !== sizes.length ||
    !sizes.includes(placement.size)
  )
    throw new Error("Invalid renderer-supported dashboard sizes");

  const current = dashboardWidgetDimensions(placement.size);
  // Clamp before rounding/distances, also avoiding overflow for extreme finite deltas.
  const columns = Math.max(
    -DASHBOARD_COLUMNS,
    Math.min(DASHBOARD_COLUMNS, dx / columnPitch),
  );
  const rows = Math.max(
    -DASHBOARD_MAX_ROWS,
    Math.min(DASHBOARD_MAX_ROWS, dy / rowPitch),
  );
  if (mode === "move") {
    return {
      x: clamp(
        placement.x + snapDelta(columns),
        DASHBOARD_COLUMNS - current.width,
      ),
      y: clamp(
        placement.y + snapDelta(rows),
        DASHBOARD_MAX_ROWS - current.height,
      ),
      size: placement.size,
    };
  }

  const width = clamp(current.width + columns, DASHBOARD_COLUMNS);
  const height = clamp(current.height + rows, DASHBOARD_MAX_ROWS);
  const distance = (size: DashboardWidgetSize): number => {
    const dimensions = dashboardWidgetDimensions(size);
    return (dimensions.width - width) ** 2 + (dimensions.height - height) ** 2;
  };
  let size = placement.size;
  let best = distance(size);
  // Registry order cannot change a tie. Keep the current size at exact midpoints.
  for (const candidate of widgetSizes.filter((candidate) =>
    sizes.includes(candidate),
  )) {
    const next = distance(candidate);
    if (next < best - 1e-9) {
      best = next;
      size = candidate;
    }
  }
  const selected = dashboardWidgetDimensions(size);
  return {
    x: clamp(placement.x, DASHBOARD_COLUMNS - selected.width),
    y: clamp(placement.y, DASHBOARD_MAX_ROWS - selected.height),
    size,
  };
}
