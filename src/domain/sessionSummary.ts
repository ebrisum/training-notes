/**
 * Session summary values, laps and moments (SPEC §6). Moments come from the data only, by fixed rules;
 * no LLM and nothing read from the user's notes.
 */
import type { JournalEntry } from "../contracts";
import { metricById, MODULE_PREFIX } from "./metricRegistry";
import { sessionMapDuration } from "./sessionMap";
import { activeToElapsedSeconds, maxOf, meanOf, pauseIntervals, sessionWindow, type SessionStreams, type StreamChannel } from "./sessionStreams";

export interface SummaryValue { readonly id: string; readonly label: string; readonly value: string; readonly unit: string }
export interface LapRow { readonly label: string; readonly start: number; readonly seconds: number; readonly time: string; readonly power: string; readonly heartRate: string; readonly distance: string; readonly pace: string }
export interface Moment { readonly at: number; readonly text: string; readonly range?: readonly [number, number] }

const DASH = "—";
const round = (value: number | null, digits = 0) => value === null ? DASH : value.toFixed(digits);

export function clockSeconds(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
function pace(secondsPerKm: number | null): string {
  if (secondsPerKm === null || !Number.isFinite(secondsPerKm) || secondsPerKm <= 0) return DASH;
  return `${Math.floor(secondsPerKm / 60)}:${String(Math.round(secondsPerKm % 60) % 60).padStart(2, "0")}`;
}
function activeSeconds(streams: SessionStreams): number { return streams.active.filter(Boolean).length; }
function nonZeroMean(series: readonly (number | null)[] | undefined): number | null {
  return meanOf(series?.map((v) => v === 0 ? null : v));
}

/** Normalised power: 30 s rolling mean, fourth power mean, fourth root. Needs 30 s of power. */
export function normalizedPower(series: readonly (number | null)[] | undefined): number | null {
  if (!series) return null;
  const values = series.filter((v): v is number => v !== null);
  if (values.length < 30) return null;
  let window = 0, sum4 = 0, n = 0;
  for (let i = 0; i < values.length; i++) {
    window += values[i]!;
    if (i >= 30) window -= values[i - 30]!;
    if (i >= 29) { sum4 += (window / 30) ** 4; n++; }
  }
  return (sum4 / n) ** 0.25;
}

/** Decoupling in percent: (output/HR first half) vs second half of active time. Output = power, else speed. */
export function decoupling(streams: SessionStreams): number | null {
  const output = streams.channels.power ?? streams.channels.speed;
  const hr = streams.channels.heart_rate;
  if (!output || !hr) return null;
  const indices = streams.active.flatMap((on, i) => on && output[i] !== null && hr[i] !== null && hr[i]! > 0 ? [i] : []);
  if (indices.length < 600) return null;
  const half = Math.floor(indices.length / 2);
  const ratio = (list: number[]) => list.reduce((a, i) => a + output[i]!, 0) / list.reduce((a, i) => a + hr[i]!, 0);
  const first = ratio(indices.slice(0, half)), second = ratio(indices.slice(half));
  return second > 0 ? (first / second - 1) * 100 : null;
}

export function summaryValues(entry: JournalEntry, streams: SessionStreams | null, metricIds: readonly string[]): SummaryValue[] {
  if (entry.kind !== "session") return [];
  const ch = (c: StreamChannel) => streams?.channels[c];
  const distanceKm = entry.distanceMeters !== null && entry.distanceMeters > 0 ? entry.distanceMeters / 1000 : null;
  const moving = entry.durationSeconds;
  const out: SummaryValue[] = [];
  for (const id of metricIds) {
    if (id.startsWith(MODULE_PREFIX)) continue;
    const metric = metricById(id);
    if (!metric) continue;
    let value = DASH, unit = metric.unit;
    switch (id) {
      case "duration": value = sessionMapDuration(moving); unit = ""; break;
      case "distance": value = round(distanceKm, distanceKm !== null && distanceKm < 100 ? 1 : 0); break;
      case "avg_pace": value = pace(distanceKm ? moving / distanceKm : null); unit = "/km"; break;
      case "avg_speed": value = round(distanceKm && moving > 0 ? distanceKm / (moving / 3600) : null, 1); break;
      case "avg_power": value = round(meanOf(ch("power")) ?? entry.averagePowerWatts); break;
      case "normalized_power": value = round(normalizedPower(ch("power"))); break;
      case "avg_heart_rate": value = round(nonZeroMean(ch("heart_rate")) ?? entry.averageHeartRateBpm); break;
      case "max_heart_rate": value = round(maxOf(ch("heart_rate"))); break;
      case "avg_cadence": value = round(nonZeroMean(ch("cadence"))); break;
      case "decoupling": value = streams ? round(decoupling(streams), 1) : DASH; break;
      case "calories": { const p = ch("power"); value = p ? round(p.reduce<number>((a, v) => a + (v ?? 0), 0) / 1000) : DASH; break; }
      case "time_in_zones": case "elevation_gain": value = DASH; break;
      default: continue;
    }
    out.push({ id, label: id === "duration" ? "Duration" : metric.label.replace(" · power vs HR", ""), value, unit: value === DASH ? "" : unit });
  }
  return out;
}

export function lapRows(entry: JournalEntry, streams: SessionStreams | null): LapRow[] {
  if (entry.kind !== "session" || entry.schemaVersion !== 3 || !entry.timeline?.laps.length) return [];
  const { startMs, endMs } = sessionWindow(entry);
  const pauses = pauseIntervals(entry.timeline, endMs);
  const edges = [0, ...entry.timeline.laps.map((lap) => activeToElapsedSeconds(lap, startMs, pauses)), (endMs - startMs) / 1000];
  const activeEdges = [0, ...entry.timeline.laps, entry.durationSeconds * 1000];
  const rows: LapRow[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const from = Math.floor(edges[i]!), to = Math.ceil(edges[i + 1]!);
    const seconds = Math.max(0, (activeEdges[i + 1]! - activeEdges[i]!) / 1000);
    if (seconds <= 0) continue;
    const d = streams?.channels.distance;
    const lastDistance = (limit: number) => { if (!d) return null; for (let s = Math.min(limit, d.length) - 1; s >= 0; s--) if (d[s] !== null) return d[s]!; return 0; };
    const km = d ? Math.max(0, (lastDistance(to) ?? 0) - (lastDistance(from) ?? 0)) : null;
    rows.push({
      label: `Lap ${i + 1}`, start: from, seconds, time: clockSeconds(seconds),
      power: streams?.channels.power ? `${round(meanOf(streams.channels.power, from, to))} W` : DASH,
      heartRate: round(meanOf(streams?.channels.heart_rate, from, to)),
      distance: km === null ? DASH : `${km.toFixed(2)} km`,
      pace: km ? pace(seconds / km) : DASH,
    });
  }
  return rows;
}

/** Rule-based moments, at most five, in time order. */
export function sessionMoments(streams: SessionStreams | null, sport: string): Moment[] {
  if (!streams) return [];
  const out: Moment[] = [];
  const power = streams.channels.power, hr = streams.channels.heart_rate, speed = streams.channels.speed;
  const main = power ?? speed ?? hr;
  const mainName = power ? "power" : speed ? (sport === "run" ? "pace" : "speed") : "heart rate";
  const total = streams.seconds;
  if (main && activeSeconds(streams) >= 1200) {
    const overall = meanOf(main);
    const opening = meanOf(main, 0, 360);
    if (overall && opening && opening > overall * 1.15)
      out.push({ at: 0, text: `Started ${Math.round((opening / overall - 1) * 100)}% above your average ${mainName} for 6 minutes.`, range: [0, 360] });
    const quarter = Math.floor(total * 0.75);
    const early = meanOf(main, 360, quarter), late = meanOf(main, quarter, total);
    if (early && late && late < early * 0.9 && main !== hr)
      out.push({ at: quarter, text: `${mainName[0]!.toUpperCase()}${mainName.slice(1)} faded in the last quarter (−${Math.round((1 - late / early) * 100)}%).`, range: [quarter, total] });
  }
  const drift = decoupling(streams);
  if (drift !== null && drift > 5 && hr) {
    const half = Math.floor(total / 2);
    const rise = (meanOf(hr, total - 600, total) ?? 0) - (meanOf(hr, half - 300, half + 300) ?? 0);
    out.push({ at: half, text: `Heart rate drifts up at the same ${power ? "power" : "speed"} (${rise >= 1 ? `+${Math.round(rise)} bpm by the end` : `${drift.toFixed(1)}% decoupling`}).`, range: [half, total] });
  }
  if (power && power.filter((v) => v !== null).length >= 600) {
    let best = -1, bestAt = 0, sum = 0, count = 0;
    for (let s = 0; s < power.length; s++) {
      sum += power[s] ?? 0; count += power[s] === null ? 0 : 1;
      if (s >= 300) { sum -= power[s - 300] ?? 0; count -= power[s - 300] === null ? 0 : 1; }
      if (s >= 299 && count >= 270 && sum / 300 > best) { best = sum / 300; bestAt = s - 299; }
    }
    if (best > 0) out.push({ at: bestAt, text: `Best 5 minutes: ${Math.round(best)} W.`, range: [bestAt, bestAt + 300] });
  }
  if (hr) {
    let run = 0, worst = 0, worstAt = 0;
    const first = hr.findIndex((v) => v !== null);
    for (let s = Math.max(0, first); first >= 0 && s < hr.length; s++) {
      if (hr[s] === null && streams.active[s]) { run++; if (run > worst) { worst = run; worstAt = s - run + 1; } } else run = 0;
    }
    if (worst >= 10 && worstAt + worst < hr.length) out.push({ at: worstAt, text: `Heart rate dropped out for ${worst} s.` });
  }
  return out.sort((a, b) => a.at - b.at).slice(0, 5);
}

/** "Polar H10 · Assioma pedals · phone GPS". */
export function devicesLine(deviceNames: readonly string[], hasGps: boolean): string {
  const names = [...new Set(deviceNames.filter(Boolean))];
  if (hasGps) names.push("phone GPS");
  return names.length ? names.join(" · ") : "None";
}

/** Planned vs actual rows for "Compare to plan"; only rows with a planned value. */
export function planComparison(entry: JournalEntry, streams: SessionStreams | null): { label: string; planned: string; actual: string }[] {
  if (entry.kind !== "session" || entry.schemaVersion !== 3 || !entry.studio?.workout) return [];
  const plan = entry.studio.workout;
  const rows: { label: string; planned: string; actual: string }[] = [];
  if (plan.durationSeconds) rows.push({ label: "Duration", planned: clockSeconds(plan.durationSeconds), actual: clockSeconds(entry.durationSeconds) });
  if (plan.distanceMeters) rows.push({ label: "Distance", planned: `${(plan.distanceMeters / 1000).toFixed(1)} km`, actual: entry.distanceMeters === null ? DASH : `${(entry.distanceMeters / 1000).toFixed(1)} km` });
  if (plan.targetWatts) rows.push({ label: "Power", planned: `${plan.targetWatts} W`, actual: `${round(meanOf(streams?.channels.power) ?? entry.averagePowerWatts)} W` });
  if (plan.targetHeartRateBpm) rows.push({ label: "Heart rate", planned: `${plan.targetHeartRateBpm} bpm`, actual: `${round(nonZeroMean(streams?.channels.heart_rate) ?? entry.averageHeartRateBpm)} bpm` });
  if (plan.targetPaceSecondsPerKm) rows.push({ label: "Pace", planned: `${pace(plan.targetPaceSecondsPerKm)} /km`, actual: `${pace(entry.distanceMeters ? entry.durationSeconds / (entry.distanceMeters / 1000) : null)} /km` });
  return rows;
}

/** RPE is kept as a tag "rpe-6" so it travels with the existing tag field. */
export const rpeFromTags = (tags: readonly string[]): number | null => {
  const tag = tags.find((t) => /^rpe-(10|[1-9])$/.test(t));
  return tag ? Number(tag.slice(4)) : null;
};
export const withRpe = (tags: readonly string[], rpe: number | null): string[] =>
  [...tags.filter((t) => !/^rpe-\d+$/.test(t)), ...(rpe === null ? [] : [`rpe-${rpe}`])].slice(0, 20);

/** "Cycling, outdoor" · "Walking". */
export function sportLine(entry: JournalEntry): string {
  if (entry.kind !== "session") return "Note";
  const activity = entry.schemaVersion === 3 ? entry.studio?.activity : undefined;
  const names: Record<string, string> = { bike: "Cycling", ride: "Cycling", run: "Running", swim: "Swimming", strength: "Strength", walk: "Walking", hike: "Hiking", other: "Other" };
  const name = names[activity ?? entry.sport] ?? "Other";
  return entry.schemaVersion === 3 && entry.sport !== "strength" && entry.sport !== "swim" ? `${name}, ${entry.source.mode}` : name;
}
