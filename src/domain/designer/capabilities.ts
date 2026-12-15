import type { JournalEntry, TrainingSession } from "../../contracts";
import type { Capability, EngineSession, MetricSetting } from "../../contracts/designer";

/** Journal session → engine session. Missing measurements stay null, never 0. */
export function toEngineSession(session: TrainingSession): EngineSession {
  const means = session.provenance === "recorded" ? session.telemetry?.means ?? {} : {};
  const environment = session.provenance === "recorded" ? session.source.mode : session.provenance === "imported" ? "outdoor" : "unknown";
  const hasTrack = session.provenance === "imported" || (session.provenance === "recorded" && session.source.mode === "outdoor" && session.source.pointCount > 1);
  const speed = means.speedMetersPerSecond;
  return {
    id: session.id,
    sport: session.sport,
    localDate: session.localDate,
    startedAt: session.startedAt,
    durationSeconds: session.durationSeconds,
    environment,
    tags: session.tags,
    notes: session.notes,
    hasTrack,
    values: {
      power: session.averagePowerWatts,
      heart_rate: session.averageHeartRateBpm,
      duration: Math.round((session.durationSeconds / 3600) * 100) / 100,
      distance: session.distanceMeters === null ? null : Math.round(session.distanceMeters / 10) / 100,
      cadence: means.cadenceRpm ?? null,
      speed: speed === undefined || speed === null ? null : Math.round(speed * 3.6 * 10) / 10,
    },
  };
}

export function engineSessions(entries: readonly JournalEntry[]): EngineSession[] {
  return entries.filter((entry): entry is TrainingSession => entry.kind === "session").map(toEngineSession);
}

const BASE: readonly Capability[] = [
  { metric: "sessions", label: "Sessions", type: "number_series", sampleRate: "per_session", sources: ["journal"] },
  { metric: "duration", label: "Duration", unit: "h", type: "number_series", sampleRate: "per_session", sources: ["journal"] },
  { metric: "tags", label: "Tags", type: "category_series", sampleRate: "per_session", sources: ["journal"] },
  { metric: "sport", label: "Sport", type: "category_series", sampleRate: "per_session", sources: ["journal"] },
  { metric: "notes", label: "Notes", type: "text", sampleRate: "per_session", sources: ["journal"] },
];
const MEASURED: readonly Capability[] = [
  { metric: "power", label: "Power", unit: "W", type: "number_series", sampleRate: "1Hz", sources: ["power_meter"], aggregation: "mean_only" },
  { metric: "heart_rate", label: "Heart rate", unit: "bpm", type: "number_series", sampleRate: "1Hz", sources: ["heart_rate_monitor"], aggregation: "mean_only" },
  { metric: "distance", label: "Distance", unit: "km", type: "number_series", sampleRate: "per_session", sources: ["gps"] },
  { metric: "cadence", label: "Cadence", unit: "rpm", type: "number_series", sampleRate: "1Hz", sources: ["cadence_sensor"], aggregation: "mean_only" },
  { metric: "speed", label: "Speed", unit: "km/h", type: "number_series", sampleRate: "1Hz", sources: ["speed_sensor"], aggregation: "mean_only" },
];

/** Metrics this phone can provide: always the journal basics, measured metrics once any session has them. */
export function deriveCapabilities(sessions: readonly EngineSession[], settings: readonly MetricSetting[] = []): Capability[] {
  const list: Capability[] = [...BASE];
  for (const capability of MEASURED)
    if (sessions.some((session) => session.values[capability.metric] !== null && session.values[capability.metric] !== undefined)) list.push(capability);
  if (sessions.some((session) => session.hasTrack))
    list.push({ metric: "route", label: "Route", type: "track", sampleRate: "1Hz", sources: ["gps"] });
  for (const setting of settings)
    if (!list.some((item) => item.metric === setting.metric))
      list.push({ metric: setting.metric, type: "number_series", sources: ["imported"], ...(setting.label ? { label: setting.label } : {}), ...(setting.unit ? { unit: setting.unit } : {}) });
  return list.map((capability) => {
    const setting = settings.find((item) => item.metric === capability.metric);
    if (!setting) return capability;
    return { ...capability, ...(setting.label ? { label: setting.label } : {}), ...(setting.unit ? { unit: setting.unit } : {}), ...(setting.zones?.length ? { zones: setting.zones } : {}) };
  });
}

/** "Power · W", "core_temp · unknown unit" */
export function capabilityChip(capability: Capability): string {
  const name = capability.label ?? capability.metric;
  if (capability.type === "category_series") return name;
  if (capability.type === "text") return `${name} · text`;
  if (capability.type === "track") return `${name} · GPS`;
  if (capability.metric === "sessions") return `${name} · count`;
  return capability.unit ? `${name} · ${capability.unit}` : `${name} · unknown unit`;
}
