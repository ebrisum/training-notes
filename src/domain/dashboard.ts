import type {
  DashboardModule,
  DashboardModuleId,
  DashboardSnapshot,
} from "../contracts/dashboard";
import type { DashboardPlacement } from "../contracts/dashboardLayout";
import type { MetricContext } from "../contracts/metrics";
import {
  DASHBOARD_COLUMNS,
  DASHBOARD_MAX_ROWS,
  dashboardWidgetDimensions,
  validateDashboardLayout,
} from "./dashboardLayout";
import { normalizeMetricContext } from "./metrics";

export const dashboardModules: readonly DashboardModule[] = [
  {
    id: "power",
    version: 1,
    label: "Session power",
    metricRef: { id: "native.session-power", version: 1 },
    kind: "series",
    sizes: ["medium", "large", "extended"],
    defaultSize: "medium",
  },
  {
    id: "heart-rate",
    version: 1,
    label: "Session heart rate",
    metricRef: { id: "native.session-heart-rate", version: 1 },
    kind: "series",
    sizes: ["medium", "large", "extended"],
    defaultSize: "medium",
  },
  {
    id: "power-heart-rate",
    version: 1,
    label: "Mean paired power / heart rate",
    metricRef: { id: "native.mean-paired-power-heart-rate", version: 1 },
    kind: "scalar",
    sizes: ["small", "wide"],
    defaultSize: "small",
  },
];

export function emptyDashboardSnapshot(): DashboardSnapshot {
  return { schemaVersion: 1, revision: 0, context: null, placements: [] };
}

function readPlacements(value: unknown): readonly DashboardPlacement[] {
  validateDashboardLayout(value);
  if (value.length > 12)
    throw new Error("This dashboard can hold up to 12 placements");
  return value.map((placement) => {
    const module = dashboardModules.find(
      ({ id, version }) =>
        id === placement.moduleId && version === placement.moduleVersion,
    );
    if (!module) throw new Error("Unknown dashboard module or version");
    if (!module.sizes.includes(placement.size)) {
      throw new Error("Widget size is unavailable for this dashboard module");
    }
    return { ...placement };
  });
}

export function parseDashboardSnapshot(value: unknown): DashboardSnapshot {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Invalid dashboard snapshot");
  }
  const record = value as Record<string, unknown>;
  const keys = ["schemaVersion", "revision", "context", "placements"];
  if (
    Object.keys(record).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(record, key))
  ) {
    throw new Error("Invalid dashboard snapshot fields");
  }
  const { schemaVersion, revision, context, placements } = record;
  if (schemaVersion !== 1) throw new Error("Unsupported dashboard schema");
  if (
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 0
  ) {
    throw new Error("Invalid dashboard revision");
  }
  return {
    schemaVersion,
    revision,
    context:
      context === null
        ? null
        : normalizeMetricContext(context as MetricContext),
    placements: readPlacements(placements),
  };
}

function overlaps(
  left: DashboardPlacement,
  right: DashboardPlacement,
): boolean {
  const leftSize = dashboardWidgetDimensions(left.size);
  const rightSize = dashboardWidgetDimensions(right.size);
  return (
    left.x < right.x + rightSize.width &&
    right.x < left.x + leftSize.width &&
    left.y < right.y + rightSize.height &&
    right.y < left.y + leftSize.height
  );
}

export function addDashboardModule(
  placements: readonly DashboardPlacement[],
  moduleId: DashboardModuleId,
): readonly DashboardPlacement[] {
  const current = readPlacements(placements);
  const module = dashboardModules.find(({ id }) => id === moduleId);
  if (!module) throw new Error("Unknown dashboard module");
  if (current.length >= 12)
    throw new Error("This dashboard can hold up to 12 placements");
  const takenIds = new Set(current.map(({ id }) => id));
  let id: string = moduleId;
  for (let suffix = 2; takenIds.has(id); suffix++) id = `${moduleId}-${suffix}`;
  const size = module.defaultSize;
  const { width, height } = dashboardWidgetDimensions(size);
  for (let y = 0; y <= DASHBOARD_MAX_ROWS - height; y++) {
    for (let x = 0; x <= DASHBOARD_COLUMNS - width; x++) {
      const placement = {
        id,
        moduleId,
        moduleVersion: module.version,
        x,
        y,
        size,
      };
      if (current.some((existing) => overlaps(placement, existing))) continue;
      const next = [...current, placement];
      validateDashboardLayout(next);
      return next;
    }
  }
  throw new Error("There is no space for this dashboard module");
}
