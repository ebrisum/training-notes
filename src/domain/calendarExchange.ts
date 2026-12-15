import type { CalendarMetadata, CalendarSchedule, CalendarTime } from "../contracts/calendarExchange";
import { isCalendarDate, localDateAt, utf8ByteLength } from "./data";

export function calendarDate(time: CalendarTime): string {
  return time.kind === "day" ? time.date : localDateAt(time.start, time.timeZone);
}

export function nextCalendarDate(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

export function validateCalendarTime(value: unknown): asserts value is CalendarTime {
  const time = value as Partial<Extract<CalendarTime, { kind: "timed" }>> | Partial<Extract<CalendarTime, { kind: "day" }>> | null;
  if (time?.kind === "day" && typeof time.date === "string" && isCalendarDate(time.date) && Object.keys(time).length === 2) return;
  if (time?.kind === "timed" && Object.keys(time).length === 4 && typeof time.timeZone === "string") {
    if (isCanonicalTime(time.start) && isCanonicalTime(time.end) && Date.parse(time.start) < Date.parse(time.end) && time.timeZone.length <= 100) {
      new Intl.DateTimeFormat("en", { timeZone: time.timeZone });
      return;
    }
  }
  throw new Error("Invalid calendar timing");
}

function isCanonicalTime(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

export function validateCalendarSchedule(value: CalendarSchedule): void {
  if (!value || typeof value.title !== "string" || !value.title.trim() || value.title.length > 120 || /[\r\n\u0000]/.test(value.title))
    throw new Error("Invalid calendar event title");
  validateCalendarTime(value.time);
}

export function sameCalendarTime(left: CalendarTime, right: CalendarTime): boolean {
  if (left.kind === "day") return right.kind === "day" && left.date === right.date;
  return right.kind === "timed" && Date.parse(left.start) === Date.parse(right.start) && Date.parse(left.end) === Date.parse(right.end) && left.timeZone === right.timeZone;
}

export function sameCalendarSchedule(left: CalendarSchedule, right: CalendarSchedule): boolean {
  return left.title === right.title && sameCalendarTime(left.time, right.time);
}

export function validateCalendarMetadata(value: unknown): asserts value is CalendarMetadata {
  const metadata = value as CalendarMetadata;
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata) || Object.keys(metadata).some(key =>
    !["sport", "effort", "paceSecondsPerKm", "heartRateBpm", "powerWatts", "durationSeconds", "distanceMeters", "goal", "labels"].includes(key)))
    throw new Error("Invalid calendar workout markers");
  if (metadata.sport !== undefined && !["bike", "run", "swim", "strength", "other"].includes(metadata.sport)) throw new Error("Choose a calendar sport");
  if (metadata.effort !== undefined && !["any", "easy", "z2", "z3"].includes(metadata.effort)) throw new Error("Choose a calendar effort");
  for (const [field, maximum, zero] of [["paceSecondsPerKm", 3600, false], ["heartRateBpm", 300, false], ["powerWatts", 5000, true],
    ["durationSeconds", 86400, false], ["distanceMeters", 1000000, false]] as const) {
    const number = metadata[field];
    if (number !== undefined && (typeof number !== "number" || !Number.isFinite(number) || (zero ? number < 0 : number <= 0) || number > maximum))
      throw new Error(`Invalid calendar ${field}`);
  }
  if (metadata.goal !== undefined && (typeof metadata.goal !== "string" || metadata.goal.length > 500 || /[\u0000-\u001f\u007f]/.test(metadata.goal))) throw new Error("Goal must be a single line up to 500 characters");
  if (metadata.labels !== undefined && (!Array.isArray(metadata.labels) || metadata.labels.length > 12 ||
    metadata.labels.some(label => typeof label !== "string" || !label.trim() || label.length > 40 || /[\u0000-\u001f\u007f]/.test(label)) || new Set(metadata.labels).size !== metadata.labels.length))
    throw new Error("Use up to 12 distinct labels of 40 characters");
}

export function calendarExportFilename(value = "training-notes.ics"): string {
  const name = value.trim().replace(/\.ics$/i, "");
  if (!name || name.length > 80 || utf8ByteLength(name) > 180 || !/^[\p{L}\p{N}][\p{L}\p{N} _.-]*$/u.test(name) || name.includes("..") || name.endsWith(".") ||
    /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)) throw new Error("Use a filename with letters, numbers, spaces, dots, dashes or underscores");
  return `${name}.ics`;
}
