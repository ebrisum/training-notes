/** Calendar view logic (SPEC §8): done vs planned per day, week progress, moving a session. Pure. */
import type { JournalEntry } from "../contracts";
import type { CalendarItem, CalendarTime } from "../contracts/calendarExchange";
import { cleanPlanTitle } from "./planTitle";
import { weekStart } from "./journalView";

const DAY_MS = 86_400_000;

/** Planned length: explicit metadata, else a timed slot, else a duration in the title ("1:00", "45 min"). */
export function calendarItemSeconds(item: CalendarItem): number | null {
  const meta = item.metadata as { durationSeconds?: number } | undefined;
  if (meta?.durationSeconds && meta.durationSeconds > 0) return meta.durationSeconds;
  const duration = cleanPlanTitle(item.title).duration;
  if (duration) {
    const clock = duration.match(/^(\d+):(\d{2})$/);
    if (clock) return Number(clock[1]) * 3600 + Number(clock[2]) * 60;
    const hours = duration.match(/(\d+(?:[.,]\d+)?)\s*h/i);
    const minutes = duration.match(/(\d+)\s*min/i);
    const total = (hours ? Number(hours[1]!.replace(",", ".")) * 3600 : 0) + (minutes ? Number(minutes[1]) * 60 : 0);
    if (total > 0) return total;
  }
  if (item.time.kind === "timed") {
    const seconds = (Date.parse(item.time.end) - Date.parse(item.time.start)) / 1000;
    if (seconds > 0 && seconds <= 48 * 3600) return seconds;
  }
  return null;
}

export interface DayPlan {
  readonly done: readonly { readonly item: CalendarItem; readonly entry: JournalEntry }[];
  readonly planned: readonly CalendarItem[];
  /** Sessions and notes that day that fulfil no plan. */
  readonly other: readonly JournalEntry[];
}

const linkedPlanId = (entry: JournalEntry) => entry.kind === "session" && entry.schemaVersion === 3 ? entry.studio?.workout?.id : undefined;
const sportOf = (item: CalendarItem) => item.metadata?.sport;

/**
 * A recording that followed a plan fulfils exactly that plan. Otherwise a session on the same day
 * fulfils the first open plan of a compatible sport (or with no sport set), in time order.
 */
export function planDay(date: string, items: readonly CalendarItem[], entries: readonly JournalEntry[]): DayPlan {
  const dayItems = items.filter((item) => item.date === date);
  const dayEntries = entries.filter((entry) => entry.localDate === date).slice().sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  const open = new Map(dayItems.map((item) => [item.id, item]));
  const done: { item: CalendarItem; entry: JournalEntry }[] = [];
  const other: JournalEntry[] = [];
  const unlinked: JournalEntry[] = [];
  for (const entry of dayEntries) {
    const id = linkedPlanId(entry);
    const item = id ? open.get(id) : undefined;
    if (item) { done.push({ item, entry }); open.delete(item.id); }
    else if (entry.kind === "session" && !id) unlinked.push(entry);
    else other.push(entry);
  }
  for (const entry of unlinked) {
    const match = [...open.values()].find((item) => !sportOf(item) || (entry.kind === "session" && sportOf(item) === entry.sport));
    if (match) { done.push({ item: match, entry }); open.delete(match.id); } else other.push(entry);
  }
  return { done, planned: [...open.values()], other: other.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)) };
}

export interface WeekProgress { readonly week: number; readonly doneCount: number; readonly plannedCount: number; readonly doneSeconds: number; readonly plannedSeconds: number }

export function isoWeek(date: string): number {
  const d = new Date(`${date}T00:00:00Z`);
  const thursday = new Date(d.getTime() + (3 - ((d.getUTCDay() + 6) % 7)) * DAY_MS);
  const firstThursday = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((thursday.getTime() - firstThursday.getTime()) / DAY_MS - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
}

/** "Week 51 · 2 of 6 done" and "2 h 42 of 7 h 30 planned" for the week that holds `date`. */
export function weekProgress(date: string, items: readonly CalendarItem[], entries: readonly JournalEntry[]): WeekProgress {
  const monday = weekStart(date);
  let doneCount = 0, plannedCount = 0, doneSeconds = 0, plannedSeconds = 0;
  for (let i = 0; i < 7; i++) {
    const day = new Date(Date.parse(`${monday}T00:00:00Z`) + i * DAY_MS).toISOString().slice(0, 10);
    const plan = planDay(day, items, entries);
    doneCount += plan.done.length;
    plannedCount += plan.done.length + plan.planned.length;
    for (const item of [...plan.done.map((d) => d.item), ...plan.planned]) plannedSeconds += calendarItemSeconds(item) ?? 0;
    for (const entry of entries) if (entry.localDate === day && entry.kind === "session") doneSeconds += entry.durationSeconds;
  }
  return { week: isoWeek(date), doneCount, plannedCount, doneSeconds, plannedSeconds };
}

/** Same time of day on another date; all-day stays all-day. */
export function moveCalendarTime(time: CalendarTime, fromDate: string, toDate: string): CalendarTime {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(toDate) || !/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) throw new Error("Choose a valid date");
  if (time.kind === "day") return { kind: "day", date: toDate };
  const shift = Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`);
  const iso = (value: string) => new Date(Date.parse(value) + shift).toISOString();
  return { ...time, start: iso(time.start), end: iso(time.end) };
}

/** Day markers under the date: filled = done session, ring = planned workout still open. At most two. */
export function dayMarkers(date: string, items: readonly CalendarItem[], entries: readonly JournalEntry[]): ("done" | "planned")[] {
  const plan = planDay(date, items, entries);
  const done = plan.done.length + plan.other.filter((e) => e.kind === "session").length;
  return [...Array<"done">(Math.min(2, done)).fill("done"), ...Array<"planned">(plan.planned.length).fill("planned")].slice(0, 2);
}
