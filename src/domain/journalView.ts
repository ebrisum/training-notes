/** Journal list view (SPEC §5): week groups with totals, filters and the special row kinds. Pure. */
import type { JournalEntry, Sport } from "../contracts";
import { journalSport } from "./activityProfile";
import { activityFromAgenda } from "./recordSetup";
import { cleanPlanTitle } from "./planTitle";
import { filterEntries } from "./journal";

export type JournalFilter = "all" | "sessions" | "notes" | Sport;
export const SPORT_NAMES: Record<Sport, string> = { bike: "Cycling", run: "Running", swim: "Swimming", strength: "Strength", other: "Other" };
const ACTIVITY_NOUN: Record<string, string> = { bike: "a ride", ride: "a ride", run: "a run", swim: "a swim", strength: "strength", walk: "a walk", hike: "a hike", other: "something else" };
/** Tag that marks an empty recording the person chose to keep (hidden from chips). */
export const KEPT_EMPTY_TAG = "kept-empty";

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (date: string) => Date.parse(`${date}T00:00:00Z`);

/** Monday of the week that holds `date` (YYYY-MM-DD). */
export function weekStart(date: string): string {
  const ms = dayMs(date);
  const weekday = (new Date(ms).getUTCDay() + 6) % 7;
  return isoDay(ms - weekday * DAY_MS);
}

/** "14–20 Dec" · "30 Nov – 6 Dec" · "29 Dec – 4 Jan". */
export function weekRangeLabel(monday: string): string {
  const start = new Date(dayMs(monday)), end = new Date(dayMs(monday) + 6 * DAY_MS);
  const month = (d: Date) => d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
  return start.getUTCMonth() === end.getUTCMonth()
    ? `${start.getUTCDate()}–${end.getUTCDate()} ${month(end)}`
    : `${start.getUTCDate()} ${month(start)} – ${end.getUTCDate()} ${month(end)}`;
}

/** "2 h 42" · "42 min". */
export function hoursLabel(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}
/** "42:18" · "2:00" (h:mm from an hour up). */
export function durationShort(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s >= 3600) return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function weekTotals(entries: readonly JournalEntry[]): string {
  const sessions = entries.filter((e) => e.kind === "session");
  const notes = entries.length - sessions.length;
  const seconds = sessions.reduce((sum, e) => sum + (e.kind === "session" ? e.durationSeconds : 0), 0);
  const parts = [`${sessions.length} session${sessions.length === 1 ? "" : "s"}`];
  if (sessions.length) parts.push(hoursLabel(seconds));
  if (notes) parts.push(`${notes} note${notes === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

export interface JournalWeek { readonly key: string; readonly title: string; readonly totals: string; readonly entries: readonly JournalEntry[] }

export function groupEntriesByWeek(entries: readonly JournalEntry[], today: string): JournalWeek[] {
  const thisWeek = weekStart(today);
  const lastWeek = isoDay(dayMs(thisWeek) - 7 * DAY_MS);
  const groups = new Map<string, JournalEntry[]>();
  for (const entry of filterEntries(entries, "")) {
    const key = weekStart(entry.localDate);
    const list = groups.get(key) ?? [];
    list.push(entry);
    groups.set(key, list);
  }
  return [...groups].map(([key, list]) => ({
    key, entries: list, totals: weekTotals(list),
    title: `${key === thisWeek ? "This week · " : key === lastWeek ? "Last week · " : ""}${weekRangeLabel(key)}`,
  }));
}

export function applyJournalFilter(entries: readonly JournalEntry[], filter: JournalFilter, query: string): readonly JournalEntry[] {
  return filterEntries(entries, query).filter((entry) =>
    filter === "all" ? true : filter === "notes" ? entry.kind === "note" : filter === "sessions" ? entry.kind === "session" : entry.kind === "session" && entry.sport === filter);
}

export function mostUsedSport(entries: readonly JournalEntry[]): Sport | null {
  const counts = new Map<Sport, number>();
  for (const entry of entries) if (entry.kind === "session") counts.set(entry.sport, (counts.get(entry.sport) ?? 0) + 1);
  let best: Sport | null = null, top = 0;
  for (const [sport, count] of counts) if (count > top) { best = sport; top = count; }
  return best;
}

export type JournalRow =
  | { readonly kind: "note"; readonly excerpt: string; readonly tags: readonly string[] }
  | { readonly kind: "empty"; readonly meta: string }
  | { readonly kind: "mismatch"; readonly meta: string; readonly plannedSport: Sport; readonly plannedActivity: string; readonly changeLabel: string }
  | { readonly kind: "session"; readonly meta: string; readonly excerpt: string; readonly matches: string | null };

/** "Running · 42:18 · 8.1 km · 148 bpm". */
export function sessionMeta(entry: JournalEntry): string {
  if (entry.kind !== "session") return "Note";
  const activity = entry.schemaVersion === 3 ? entry.studio?.activity : undefined;
  const name = activity === "walk" ? "Walking" : activity === "hike" ? "Hiking" : SPORT_NAMES[entry.sport];
  const parts = [name, durationShort(entry.durationSeconds)];
  if (entry.distanceMeters !== null && entry.distanceMeters > 0) parts.push(`${(entry.distanceMeters / 1000).toLocaleString("en-GB", { maximumFractionDigits: entry.distanceMeters >= 20_000 ? 0 : 1 })} km`);
  if (entry.averagePowerWatts !== null) parts.push(`${Math.round(entry.averagePowerWatts)} W`);
  if (entry.averageHeartRateBpm !== null) parts.push(`${Math.round(entry.averageHeartRateBpm)} bpm`);
  return parts.join(" · ");
}

export function isEmptyRecording(entry: JournalEntry): boolean {
  return entry.kind === "session" && entry.schemaVersion === 3 && !entry.tags.includes(KEPT_EMPTY_TAG) &&
    (entry.durationSeconds < 60 || (entry.source.pointCount === 0 && !entry.telemetry));
}

export function journalRow(entry: JournalEntry): JournalRow {
  const excerpt = entry.notes.trim().replace(/\s+/g, " ");
  if (entry.kind === "note") return { kind: "note", excerpt, tags: entry.tags };
  if (isEmptyRecording(entry)) return { kind: "empty", meta: `${Math.floor(entry.durationSeconds / 60)} min · no data recorded` };
  const plan = entry.schemaVersion === 3 ? entry.studio?.workout : undefined;
  if (plan) {
    const plannedActivity = activityFromAgenda(plan) ?? sportFromTitle(plan.title);
    const recordedActivity = entry.schemaVersion === 3 ? entry.studio?.activity ?? entry.sport : entry.sport;
    if (plannedActivity && journalSport(plannedActivity) !== entry.sport) {
      const planned = plan.distanceMeters ? `${plan.distanceMeters.toLocaleString("en-GB")} m` : plan.durationSeconds ? hoursLabel(plan.durationSeconds) : cleanPlanTitle(plan.title).title;
      return { kind: "mismatch", plannedActivity, plannedSport: journalSport(plannedActivity),
        meta: `Planned ${planned} · recorded as ${ACTIVITY_NOUN[recordedActivity] ?? "something else"}, ${hoursLabel(entry.durationSeconds)}`,
        changeLabel: `Change to ${plannedActivity === "ride" || plannedActivity === "bike" ? "ride" : plannedActivity}` };
    }
    const clean = cleanPlanTitle(plan.title);
    const matches = `Matches plan · ${clean.title}${plan.durationSeconds ? ` ${hoursLabel(plan.durationSeconds).replace(" 00", "")}` : clean.duration ? ` ${clean.duration}` : ""}`;
    return { kind: "session", meta: sessionMeta(entry), excerpt, matches };
  }
  return { kind: "session", meta: sessionMeta(entry), excerpt, matches: null };
}

function sportFromTitle(title: string): string | null {
  const t = title.toLowerCase();
  if (/\bswim|zwem|🏊/.test(t)) return "swim";
  if (/\brun\b|\brunning|hardlo|🏃/.test(t)) return "run";
  if (/\bride|bike|cycl|fiets|spin|🚴/.test(t)) return "ride";
  if (/strength|kracht|gym|🏋/.test(t)) return "strength";
  return null;
}
