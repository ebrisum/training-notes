/**
 * Live field values for the recording screen (SPEC §3). Running averages are built from 1 Hz readings
 * while recording; a missing reading adds nothing (a gap), never a zero. Display only: the stored
 * recording is the GPS points and raw sensor packets.
 */
import type { SessionAgendaItem } from "../contracts/sessionStudio";
import { metricById } from "./metricRegistry";

export interface LiveReading {
  readonly at: number;
  readonly heartRateBpm: number | null;
  readonly powerWatts: number | null;
  readonly cadenceRpm: number | null;
  readonly speedMetersPerSecond: number | null;
}

interface Sum { readonly total: number; readonly count: number }
const EMPTY: Sum = { total: 0, count: 0 };
const add = (sum: Sum, value: number | null): Sum => (value === null || !Number.isFinite(value) ? sum : { total: sum.total + value, count: sum.count + 1 });
const mean = (sum: Sum): number | null => (sum.count ? sum.total / sum.count : null);

export interface LiveAccumulator {
  readonly lastSecond: number | null;
  readonly lap: number;
  readonly power: Sum; readonly heartRate: Sum; readonly cadence: Sum;
  readonly lapPower: Sum; readonly lapHeartRate: Sum;
  readonly maxHeartRate: number | null;
  /** Last three power readings with their second, for the 3 s mean. */
  readonly recentPower: readonly { second: number; value: number }[];
  readonly lapStartDistance: number | null;
}

export const emptyLiveAccumulator = (): LiveAccumulator => ({ lastSecond: null, lap: 1, power: EMPTY, heartRate: EMPTY, cadence: EMPTY, lapPower: EMPTY, lapHeartRate: EMPTY, maxHeartRate: null, recentPower: [], lapStartDistance: null });

/** Adds at most one reading per wall-clock second; only while recording. */
export function accumulateLive(acc: LiveAccumulator, reading: LiveReading, recording: boolean, lap: number, distanceMeters: number | null): LiveAccumulator {
  let next = acc;
  if (lap !== acc.lap) next = { ...next, lap, lapPower: EMPTY, lapHeartRate: EMPTY, lapStartDistance: distanceMeters };
  if (next.lapStartDistance === null && distanceMeters !== null && lap === 1) next = { ...next, lapStartDistance: 0 };
  const second = Math.floor(reading.at / 1000);
  if (!recording || next.lastSecond === second) return next;
  const power = reading.powerWatts;
  return {
    ...next,
    lastSecond: second,
    power: add(next.power, power),
    heartRate: add(next.heartRate, reading.heartRateBpm),
    cadence: add(next.cadence, reading.cadenceRpm),
    lapPower: add(next.lapPower, power),
    lapHeartRate: add(next.lapHeartRate, reading.heartRateBpm),
    maxHeartRate: reading.heartRateBpm === null ? next.maxHeartRate : Math.max(next.maxHeartRate ?? 0, reading.heartRateBpm),
    recentPower: power === null ? next.recentPower.filter((item) => second - item.second < 3) : [...next.recentPower.filter((item) => second - item.second < 3), { second, value: power }].slice(-3),
  };
}

export interface LiveContext {
  readonly now: number;
  readonly activeMs: number;
  readonly distanceMeters: number | null;
  readonly reading: LiveReading | null;
  readonly lapNumber: number;
  readonly lapMs: number;
  readonly acc: LiveAccumulator;
  readonly plan?: SessionAgendaItem | undefined;
  /** Elevation gain is not measured by the recorder yet. */
  readonly elevationGainMeters?: number | null;
}

export interface LiveValue {
  readonly value: string;
  /** Uppercase label under the value: "PACE /KM", "BPM". */
  readonly label: string;
  readonly missing: boolean;
}

export function clockLabel(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

function paceLabel(secondsPerKm: number | null): string | null {
  if (secondsPerKm === null || !Number.isFinite(secondsPerKm) || secondsPerKm <= 0 || secondsPerKm > 3600) return null;
  const total = Math.round(secondsPerKm);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

const fixed = (value: number | null, digits = 0) => (value === null || !Number.isFinite(value) ? null : value.toFixed(digits));
const DASH = "–";

function v(value: string | null, label: string): LiveValue {
  return { value: value ?? DASH, label, missing: value === null };
}

export function liveValue(id: string, ctx: LiveContext): LiveValue {
  const r = ctx.reading;
  const speed = r?.speedMetersPerSecond ?? null;
  const avgPace = ctx.distanceMeters && ctx.distanceMeters > 0 && ctx.activeMs > 0 ? ctx.activeMs / ctx.distanceMeters : null;
  const lapDistance = ctx.distanceMeters !== null && ctx.acc.lapStartDistance !== null ? ctx.distanceMeters - ctx.acc.lapStartDistance : null;
  switch (id) {
    case "elapsed": return v(clockLabel(ctx.activeMs), "Elapsed");
    case "clock": return v(new Date(ctx.now).toTimeString().slice(0, 5), "Time");
    case "distance": return v(fixed(ctx.distanceMeters === null ? null : ctx.distanceMeters / 1000, 2), "km");
    case "pace": return v(paceLabel(speed && speed > 0.3 ? 1000 / speed : avgPace), "Pace /km");
    case "avg_pace": return v(paceLabel(avgPace), "Avg pace /km");
    case "speed": return v(fixed(speed !== null ? speed * 3.6 : avgPace ? 3600 / avgPace : null, 1), "km/h");
    case "avg_speed": return v(fixed(avgPace ? 3600 / avgPace : null, 1), "Avg km/h");
    case "power": return v(fixed(r?.powerWatts ?? null), "Watt");
    case "power_3s": return v(fixed(ctx.acc.recentPower.length ? ctx.acc.recentPower.reduce((sum, item) => sum + item.value, 0) / ctx.acc.recentPower.length : null), "Watt · 3 s");
    case "avg_power": return v(fixed(mean(ctx.acc.power)), "Avg watt");
    case "heart_rate": return v(fixed(r?.heartRateBpm ?? null), "bpm");
    case "avg_heart_rate": return v(fixed(mean(ctx.acc.heartRate)), "Avg bpm");
    case "cadence": return v(fixed(r?.cadenceRpm ?? null), "Cadence");
    case "elevation_gain": return v(fixed(ctx.elevationGainMeters ?? null), "Climb m");
    case "lap": return v(String(ctx.lapNumber), "Lap");
    case "lap_time": return v(clockLabel(ctx.lapMs), `Lap ${ctx.lapNumber}`);
    case "lap_power": return v(fixed(mean(ctx.acc.lapPower)), "Lap watt");
    case "lap_heart_rate": return v(fixed(mean(ctx.acc.lapHeartRate)), "Lap bpm");
    case "lap_pace": return v(paceLabel(lapDistance && lapDistance > 0 && ctx.lapMs > 0 ? ctx.lapMs / lapDistance : null), "Lap pace /km");
    case "target": return v(planTarget(ctx.plan), "Target");
    case "next_step": return v(ctx.plan ? "Cool-down" : null, "Next");
    default: return v(null, metricById(id)?.short ?? id);
  }
}

/** "200 W", "Z2", "145 bpm" from the followed plan; null without a plan target. */
export function planTarget(plan: SessionAgendaItem | undefined): string | null {
  if (!plan) return null;
  if (plan.targetWatts) return `${Math.round(plan.targetWatts)} W`;
  if (plan.effort === "z2") return "Z2";
  if (plan.effort === "z3") return "Z3";
  if (plan.targetHeartRateBpm) return `${Math.round(plan.targetHeartRateBpm)} bpm`;
  if (plan.targetPaceSecondsPerKm) return `${paceLabel(plan.targetPaceSecondsPerKm)} /km`;
  return plan.effort === "easy" ? "Easy" : null;
}

/** Second line on the map page: "Lap 9 · 2:41", "Lap pace 5:05", "Cadence 172". */
export function secondaryLine(ctx: LiveContext): string[] {
  const lapPace = liveValue("lap_pace", ctx);
  const cadence = liveValue("cadence", ctx);
  return [`Lap ${ctx.lapNumber} · ${clockLabel(ctx.lapMs)}`, `Lap pace ${lapPace.value}`, `Cadence ${cadence.value}`];
}

/** True when auto-lap should mark a lap: distance (m) or active time (s) since the last automatic mark. */
export function autoLapDue(autoLap: { by: "distance" | "time" | "off"; value?: number }, distanceMeters: number | null, activeMs: number, lastMark: number): boolean {
  if (autoLap.by === "off" || !autoLap.value) return false;
  const position = autoLap.by === "distance" ? distanceMeters : activeMs / 1000;
  return position !== null && position - lastMark >= autoLap.value;
}

/** Position the next automatic lap counts from (keeps whole multiples so laps don't drift). */
export function autoLapMark(autoLap: { by: "distance" | "time" | "off"; value?: number }, distanceMeters: number | null, activeMs: number): number {
  if (autoLap.by === "off" || !autoLap.value) return 0;
  const position = autoLap.by === "distance" ? distanceMeters ?? 0 : activeMs / 1000;
  return Math.floor(position / autoLap.value) * autoLap.value;
}
