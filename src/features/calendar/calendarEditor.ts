import type { CalendarMetadata, CalendarSchedule } from "../../contracts/calendarExchange";
import { validateCalendarMetadata, validateCalendarSchedule } from "../../domain/calendarExchange";
import { parseCalendarTimestamp } from "../../domain/calendarFiles";

export interface CalendarSessionForm {
  readonly title: string; readonly date: string; readonly timed: boolean;
  readonly start: string; readonly end: string; readonly timeZone: string;
  readonly sport: "" | NonNullable<CalendarMetadata["sport"]>;
  readonly effort: "" | NonNullable<CalendarMetadata["effort"]>;
  readonly pace: string; readonly heartRate: string; readonly power: string;
  readonly minutes: string; readonly kilometers: string; readonly goal: string; readonly labels: string;
}
export type EditableCalendarSession = CalendarSchedule & { readonly metadata?: CalendarMetadata };

function localTime(instant: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(instant));
  const get = (name: string) => parts.find(part => part.type === name)!.value;
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")}`;
}
export function calendarSessionForm(value: EditableCalendarSession, defaultTimeZone: string): CalendarSessionForm {
  const time = value.time, metadata = value.metadata;
  const date = time.kind === "day" ? time.date : localTime(time.start, time.timeZone).slice(0, 10);
  return { title: value.title, date, timed: time.kind === "timed", timeZone: time.kind === "timed" ? time.timeZone : defaultTimeZone,
    // UTC offsets on existing events preserve the exact instant through fall-back.
    start: time.kind === "timed" ? time.start : `${date} 09:00`, end: time.kind === "timed" ? time.end : `${date} 10:00`,
    sport: metadata?.sport ?? "", effort: metadata?.effort ?? "", pace: metadata?.paceSecondsPerKm?.toString() ?? "",
    heartRate: metadata?.heartRateBpm?.toString() ?? "", power: metadata?.powerWatts?.toString() ?? "",
    minutes: metadata?.durationSeconds === undefined ? "" : String(metadata.durationSeconds / 60),
    kilometers: metadata?.distanceMeters === undefined ? "" : String(metadata.distanceMeters / 1000),
    goal: metadata?.goal ?? "", labels: metadata?.labels?.join(", ") ?? "" };
}
function number(value: string, label: string): number | undefined {
  if (!value.trim()) return undefined;
  if (!/^\d+(?:[.,]\d+)?$/.test(value.trim())) throw new Error(`${label} needs a positive number`);
  const result = Number(value.trim().replace(",", "."));
  if (!Number.isFinite(result)) throw new Error(`Invalid ${label}`);
  return result;
}
export function parseCalendarSessionForm(form: CalendarSessionForm): EditableCalendarSession {
  const metadata: CalendarMetadata = {
    ...(form.sport ? { sport: form.sport } : {}), ...(form.effort ? { effort: form.effort } : {}),
    ...(form.goal.trim() ? { goal: form.goal.trim() } : {}),
    ...(form.labels.trim() ? { labels: form.labels.split(",").map(label => label.trim()).filter(Boolean) } : {}),
  };
  let pace: number | undefined;
  if (form.pace.includes(":")) {
    const match = /^(\d+):([0-5]\d)$/.exec(form.pace.trim());
    if (!match) throw new Error("Pace uses seconds/km or minutes:seconds/km");
    pace = Number(match[1]) * 60 + Number(match[2]);
  } else pace = number(form.pace, "pace");
  const numbers = { paceSecondsPerKm: pace, heartRateBpm: number(form.heartRate, "heart rate"), powerWatts: number(form.power, "power"),
    durationSeconds: number(form.minutes, "duration"), distanceMeters: number(form.kilometers, "distance") };
  const markers = { ...metadata, ...Object.fromEntries(Object.entries(numbers).filter(([, value]) => value !== undefined).map(([key, value]) =>
    [key, value! * (key === "durationSeconds" ? 60 : key === "distanceMeters" ? 1000 : 1)])) };
  validateCalendarMetadata(markers);
  const schedule: CalendarSchedule = { title: form.title.trim(), time: form.timed ? { kind: "timed", start: parseCalendarTimestamp(form.start, form.timeZone),
    end: parseCalendarTimestamp(form.end, form.timeZone), timeZone: form.timeZone } : { kind: "day", date: form.date.trim() } };
  validateCalendarSchedule(schedule);
  return { ...schedule, ...(Object.keys(markers).length ? { metadata: markers } : {}) };
}

export function calendarMarkerText(metadata?: CalendarMetadata): string {
  if (!metadata) return "";
  const pace = metadata.paceSecondsPerKm === undefined ? undefined : Math.round(metadata.paceSecondsPerKm);
  return [metadata.sport, metadata.effort && metadata.effort !== "any" ? metadata.effort.toUpperCase() : undefined,
    metadata.durationSeconds === undefined ? undefined : `${Math.round(metadata.durationSeconds / 60)} min`,
    metadata.distanceMeters === undefined ? undefined : `${metadata.distanceMeters / 1000} km`,
    pace === undefined ? undefined : `${Math.floor(pace / 60)}:${String(pace % 60).padStart(2, "0")}/km`,
    metadata.heartRateBpm === undefined ? undefined : `${metadata.heartRateBpm} bpm`, metadata.powerWatts === undefined ? undefined : `${metadata.powerWatts} W`,
    ...(metadata.labels ?? []), metadata.goal].filter(Boolean).join(" · ");
}
