/** Pure helpers for Record set up (SPEC §1). */
import type { ActivityProfile } from "../contracts/activityProfile";
import type { KnownSensor, SensorCapability } from "../contracts/sensors";
import type { SessionAgendaItem } from "../contracts/sessionStudio";
import { metricById } from "./metricRegistry";
import { cleanPlanTitle } from "./planTitle";

const START_LABELS: Record<string, string> = { run: "Start run", ride: "Start ride", swim: "Start swim", strength: "Start strength", walk: "Start walk", hike: "Start hike" };
export function startLabel(activity: string): string {
  return START_LABELS[activity] ?? "Start";
}

export const ACTIVITY_TILE_LABELS: Record<string, string> = { run: "Run", ride: "Ride", swim: "Swim", strength: "Strength", walk: "Walk", hike: "Hike", other: "Other" };

/** Plan sport → activity tile. */
export function activityFromAgenda(agenda: Pick<SessionAgendaItem, "sport">): string | null {
  return agenda.sport === "bike" ? "ride" : agenda.sport === "run" ? "run" : null;
}

export function formatPlanDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

const EFFORT_LABEL: Record<string, string> = { easy: "Easy", z2: "Zone 2", z3: "Zone 3" };

/** "Easy spin · 1:00 · Zone 2": clean title, duration or distance, zone. */
export function planHeadline(agenda: SessionAgendaItem): string {
  const clean = cleanPlanTitle(agenda.title);
  const amount = agenda.durationSeconds != null ? formatPlanDuration(agenda.durationSeconds) : agenda.distanceMeters != null ? `${(agenda.distanceMeters / 1000).toFixed(agenda.distanceMeters % 1000 ? 1 : 0)} km` : clean.duration;
  const zone = agenda.effort && agenda.effort !== "any" ? EFFORT_LABEL[agenda.effort] : clean.zone ? clean.zone.replace(/^Z/, "Zone ") : undefined;
  return [clean.title, amount, zone].filter(Boolean).join(" · ");
}

function pace(seconds: number): string {
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")} /km`;
}

/** "145 bpm · 200 W · 5:30 /km" — only targets the plan actually has. */
export function planTargetsLine(agenda: SessionAgendaItem): string {
  return [
    agenda.targetHeartRateBpm != null ? `${Math.round(agenda.targetHeartRateBpm)} bpm` : null,
    agenda.targetWatts ? `${Math.round(agenda.targetWatts)} W` : null,
    agenda.targetPaceSecondsPerKm != null ? pace(agenda.targetPaceSecondsPerKm) : null,
    agenda.goal ?? null,
  ].filter(Boolean).join(" · ");
}

const EFFORT_INTENSITY: Record<string, number> = { any: 0.6, easy: 0.45, z2: 0.6, z3: 0.8 };

/**
 * Warm-up / main / cool-down blocks. Plans in this app carry no step list yet, so the bar is a
 * standard 10 % / 80 % / 10 % shape with the main height from the planned effort.
 */
export function planStructure(agenda: Pick<SessionAgendaItem, "effort">): { share: number; intensity: number }[] {
  const main = EFFORT_INTENSITY[agenda.effort ?? "any"] ?? 0.6;
  return [{ share: 0.1, intensity: 0.3 }, { share: 0.8, intensity: main }, { share: 0.1, intensity: 0.3 }];
}

/** Sensor capabilities the profile's live fields need. */
export function neededCapabilities(profile: Pick<ActivityProfile, "pages">): Set<SensorCapability> {
  const needs = new Set<SensorCapability>();
  for (const page of profile.pages)
    for (const slot of page.slots) {
      const need = metricById(slot)?.needs;
      if (need && need !== "gps" && need !== "plan") needs.add(need);
    }
  return needs;
}

/** Remembered sensors that provide something this activity shows; others are not listed. */
export function expectedSensors(profile: Pick<ActivityProfile, "pages">, known: readonly KnownSensor[]): KnownSensor[] {
  const needs = neededCapabilities(profile);
  return known.filter((sensor) => sensor.capabilities.some((capability) => needs.has(capability) || (capability === "speed" && needs.has("speed")) || (capability === "pace" && needs.has("speed"))));
}

/** "Power, heart rate, cadence · 3 pages". */
export function profileScreensLine(profile: Pick<ActivityProfile, "pages">): string {
  const main = profile.pages[0]?.slots ?? [];
  const names = main.filter((slot) => slot !== "elapsed" && slot !== "clock").slice(0, 3).map((slot) => (metricById(slot)?.label ?? slot).replace(/ · .*/, "").toLowerCase());
  const list = names.length ? names.join(", ").replace(/^./, (first) => first.toUpperCase()) : "Elapsed time";
  return `${list} · ${profile.pages.length} page${profile.pages.length === 1 ? "" : "s"}`;
}

/** What a sensor provides, short: "heart rate, RR". */
export function sensorProvides(capabilities: readonly SensorCapability[]): string {
  const short: Partial<Record<SensorCapability, string>> = { heart_rate: "heart rate", rr_intervals: "RR", power: "power", cadence: "cadence", speed: "speed", pace: "pace", trainer_control: "ERG", lr_balance: "balance", stride_length: "stride" };
  return capabilities.map((capability) => short[capability]).filter(Boolean).slice(0, 3).join(", ");
}
