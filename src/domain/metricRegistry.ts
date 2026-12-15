/**
 * The one metric list shared by live recording fields, the session summary and dashboards (SPEC §4, §6).
 * Ids match the dashboard designer's capability metrics where they overlap (power, heart_rate, cadence, speed, distance, duration).
 */
import type { SensorCapability } from "../contracts/sensors";

export type MetricNeed = SensorCapability | "gps" | "plan" | null;

export interface RegistryMetric {
  readonly id: string;
  readonly label: string;
  /** Short uppercase label for a live field tile. */
  readonly short: string;
  readonly unit: string;
  /** What has to be present for a value; null = always available. */
  readonly needs: MetricNeed;
  readonly live: boolean;
  readonly summary: boolean;
}

const m = (id: string, label: string, short: string, unit: string, needs: MetricNeed, live: boolean, summary: boolean): RegistryMetric => ({ id, label, short, unit, needs, live, summary });

export const METRICS: readonly RegistryMetric[] = [
  m("elapsed", "Elapsed time", "Elapsed", "", null, true, false),
  m("duration", "Duration", "Duration", "h:mm", null, false, true),
  m("clock", "Time of day", "Clock", "", null, true, false),
  m("distance", "Distance", "Distance", "km", "gps", true, true),
  m("pace", "Pace", "Pace", "min/km", "gps", true, false),
  m("avg_pace", "Average pace", "Avg pace", "min/km", "gps", true, true),
  m("speed", "Speed", "Speed", "km/h", "speed", true, false),
  m("avg_speed", "Average speed", "Avg speed", "km/h", "gps", true, true),
  m("power", "Power", "Power", "W", "power", true, false),
  m("power_3s", "Power · 3 s", "Power · 3 s", "W", "power", true, false),
  m("avg_power", "Average power", "Avg power", "W", "power", true, true),
  m("normalized_power", "Normalised power", "NP", "W", "power", false, true),
  m("heart_rate", "Heart rate", "HR", "bpm", "heart_rate", true, false),
  m("avg_heart_rate", "Average heart rate", "Avg HR", "bpm", "heart_rate", true, true),
  m("max_heart_rate", "Maximum heart rate", "Max HR", "bpm", "heart_rate", false, true),
  m("cadence", "Cadence", "Cadence", "rpm", "cadence", true, false),
  m("avg_cadence", "Average cadence", "Avg cadence", "rpm", "cadence", false, true),
  m("decoupling", "Decoupling · power vs HR", "Decoupling", "%", "power", false, true),
  m("time_in_zones", "Time in zones", "Zones", "", "heart_rate", false, true),
  m("elevation_gain", "Elevation gain", "Climb", "m", "gps", true, true),
  m("lap", "Lap", "Lap", "", null, true, false),
  m("lap_time", "Lap time", "Lap time", "", null, true, false),
  m("lap_power", "Lap power", "Lap power", "W", "power", true, false),
  m("lap_heart_rate", "Lap heart rate", "Lap HR", "bpm", "heart_rate", true, false),
  m("lap_pace", "Lap pace", "Lap pace", "min/km", "gps", true, false),
  m("target", "Target", "Target", "", "plan", true, false),
  m("power_vs_target", "Power vs target chart", "Power vs target", "", "power", true, false),
  m("workout_steps", "Workout steps", "Workout steps", "", "plan", true, false),
  m("next_step", "Next step", "Next", "", "plan", true, false),
  m("calories", "Energy", "Energy", "kJ", "power", false, true),
];

const BY_ID = new Map(METRICS.map((metric) => [metric.id, metric]));

export function metricById(id: string): RegistryMetric | undefined {
  return BY_ID.get(id);
}

export const MODULE_PREFIX = "module:";

/** Display label for a metric id or a dashboard module reference ("module:<template id>"). */
export function metricLabel(id: string, moduleTitles: Readonly<Record<string, string>> = {}): string {
  if (id.startsWith(MODULE_PREFIX)) return moduleTitles[id.slice(MODULE_PREFIX.length)] ?? "Dashboard module";
  return BY_ID.get(id)?.label ?? id;
}

export function isKnownMetric(id: string): boolean {
  return BY_ID.has(id) || (id.startsWith(MODULE_PREFIX) && /^[a-z0-9_-]{1,64}$/i.test(id.slice(MODULE_PREFIX.length)));
}

export interface MetricAvailability {
  readonly capabilities: ReadonlySet<SensorCapability>;
  readonly gps: boolean;
}

/** True when a metric can show a value with the given sensors; others stay pickable but are marked. */
export function metricAvailable(metric: RegistryMetric, availability: MetricAvailability): boolean {
  if (metric.needs === null || metric.needs === "plan") return true;
  if (metric.needs === "gps") return availability.gps;
  if (metric.needs === "speed") return availability.gps || availability.capabilities.has("speed");
  if (metric.needs === "cadence") return availability.capabilities.has("cadence");
  return availability.capabilities.has(metric.needs);
}

/** Live-field candidates, available ones first, otherwise in registry order. */
export function liveMetricChoices(availability: MetricAvailability): { metric: RegistryMetric; available: boolean }[] {
  const list = METRICS.filter((metric) => metric.live).map((metric) => ({ metric, available: metricAvailable(metric, availability) }));
  return [...list.filter((item) => item.available), ...list.filter((item) => !item.available)];
}

export const summaryMetrics = (): readonly RegistryMetric[] => METRICS.filter((metric) => metric.summary);
