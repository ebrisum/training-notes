import type { CalendarFileEntry, CalendarMetadata, CalendarTime } from "../contracts/calendarExchange";
import { isCalendarDate, utf8ByteLength } from "./data";
import { validateCalendarMetadata, validateCalendarSchedule } from "./calendarExchange";

/** Bounded interchange, not a recurrence engine or a calendar subscription client.
 * CSV columns: uid,title,date OR uid,title,start,end[,timeZone]. Both groups may
 * share one header; each row must select exactly one. Local timestamps use the
 * row/default IANA timezone. Ambiguous/nonexistent wall times need an explicit
 * numeric UTC offset. ICS supports one VCALENDAR containing ordinary VEVENTs;
 * IANA TZID uses device timezone rules; embedded timezone definitions and alarms
 * are ignored with a preview notice. Recurrence/custom timezone IDs remain unsupported.
 */
export const CALENDAR_FILE_LIMITS = { bytes: 1_048_576, entries: 500, lineBytes: 32_768 } as const;
type Property = { readonly name: string; readonly parameters: ReadonlyMap<string, string>; readonly value: string };

function inputText(value: string): string {
  if (typeof value !== "string" || value.length > CALENDAR_FILE_LIMITS.bytes ||
      utf8ByteLength(value) > CALENDAR_FILE_LIMITS.bytes || value.includes("\u0000")) {
    throw new Error("Calendar file must be UTF-8 text no larger than 1 MiB");
  }
  return value.replace(/^\uFEFF/, "");
}

function zone(value: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > 100) throw new Error("An IANA timezone is required");
  try { return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone; }
  catch { throw new Error("Unsupported calendar timezone; use an IANA timezone"); }
}

function textValue(value: string, field: string, maximum: number, multiline = false): string {
  if (typeof value !== "string" || !value.trim() || value.length > maximum ||
      (multiline ? /[\u0000-\u0008\u000b-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/).test(value)) {
    throw new Error(`Invalid calendar ${field}`);
  }
  utf8ByteLength(value);
  return value;
}

function day(value: string): string {
  if (!isCalendarDate(value) || value.startsWith("0000")) throw new Error("Invalid calendar date");
  return value;
}

function nextDay(value: string): string {
  const date = new Date(`${day(value)}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  const result = date.toISOString().slice(0, 10);
  return day(result);
}

function utc(value: number): string {
  if (!Number.isFinite(value)) throw new Error("Invalid calendar timestamp");
  const result = new Date(value).toISOString();
  if (!/^\d{4}-/.test(result) || result.startsWith("0000")) throw new Error("Calendar timestamp is outside the supported range");
  return result;
}

function localParts(value: string): { readonly iso: string; readonly stamp: number } {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?$/.test(value)) throw new Error("Invalid calendar date/time");
  const iso = value.includes(".") ? value : `${value}.000`;
  const stamp = Date.parse(`${iso}Z`);
  if (!Number.isFinite(stamp) || utc(stamp) !== `${iso}Z`) throw new Error("Invalid calendar date/time");
  return { iso, stamp };
}

function localAt(stamp: number, formatter: Intl.DateTimeFormat): string {
  const parts = formatter.formatToParts(new Date(stamp));
  const get = (name: string) => parts.find(part => part.type === name)!.value;
  return `${get("year").padStart(4, "0")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}`;
}

function localInstant(value: string, timeZone: string): string {
  const local = localParts(value);
  const formatter = new Intl.DateTimeFormat("en-GB-u-ca-iso8601-nu-latn", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
    minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  const wholeSecond = local.stamp - local.stamp % 1000;
  const offsets = new Set<number>();
  // Both sides of nearby civil-time transitions are inspected, not just the
  // device's current offset. This also detects fall-back ambiguity explicitly.
  for (const hours of [-36, -24, -12, 0, 12, 24, 36]) {
    const sample = wholeSecond + hours * 3_600_000;
    offsets.add(localParts(localAt(sample, formatter)).stamp - sample);
  }
  const candidates = [...offsets].map(offset => local.stamp - offset)
    .filter(candidate => localAt(candidate, formatter) === local.iso.slice(0, 19));
  if (candidates.length !== 1) throw new Error("Calendar wall time is ambiguous or does not exist at a daylight-saving transition; supply a UTC offset");
  return utc(candidates[0]!);
}

function timestamp(value: string, timeZone: string): string {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?)(Z|[+-]\d{2}:?\d{2})?$/.exec(value);
  if (!match) throw new Error("Invalid calendar timestamp");
  const local = localParts(match[1]!);
  const suffix = match[2];
  if (!suffix) return localInstant(match[1]!, timeZone);
  if (suffix === "Z") return utc(local.stamp);
  const digits = suffix.slice(1).replace(":", "");
  const hours = Number(digits.slice(0, 2)), minutes = Number(digits.slice(2));
  if (hours > 23 || minutes > 59) throw new Error("Invalid calendar UTC offset");
  return utc(local.stamp - (suffix[0] === "+" ? 1 : -1) * (hours * 60 + minutes) * 60_000);
}

/** Explicit editor conversion shares import DST/offset validation. */
export function parseCalendarTimestamp(value: string, timeZone: string): string {
  const normalized = value.trim().replace(" ", "T");
  return timestamp(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(normalized) ? `${normalized}:00` : normalized, zone(timeZone));
}

function timed(start: string, end: string, timeZone: string): CalendarTime {
  if (Date.parse(end) <= Date.parse(start)) throw new Error("Calendar end must be after its start");
  return { kind: "timed", start, end, timeZone };
}

function splitOutsideQuotes(value: string, separator: string): string[] {
  const result: string[] = [];
  let quoted = false, start = 0;
  for (let index = 0; index < value.length; index++) {
    if (value[index] === '"') quoted = !quoted;
    else if (!quoted && value[index] === separator) { result.push(value.slice(start, index)); start = index + 1; }
  }
  if (quoted) throw new Error("Malformed calendar property parameters");
  result.push(value.slice(start));
  return result;
}

function property(line: string): Property {
  let quoted = false, delimiter = -1;
  for (let index = 0; index < line.length; index++) {
    if (line[index] === '"') quoted = !quoted;
    else if (!quoted && line[index] === ":") { delimiter = index; break; }
  }
  if (delimiter < 1) throw new Error("Malformed calendar content line");
  const [rawName, ...parts] = splitOutsideQuotes(line.slice(0, delimiter), ";");
  const name = rawName!.toUpperCase();
  if (!/^[A-Z][A-Z0-9-]*$/.test(name)) throw new Error("Malformed calendar property name");
  const parameters = new Map<string, string>();
  for (const part of parts) {
    const equal = part.indexOf("=");
    if (equal < 1) throw new Error("Malformed calendar property parameter");
    const key = part.slice(0, equal).toUpperCase();
    let value = part.slice(equal + 1);
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    if (!/^[A-Z][A-Z0-9-]*$/.test(key) || !value || parameters.has(key)) throw new Error("Invalid or repeated calendar property parameter");
    parameters.set(key, value);
  }
  return { name, parameters, value: line.slice(delimiter + 1) };
}

function unescapeText(value: string): string {
  let result = "";
  for (let index = 0; index < value.length; index++) {
    const char = value[index]!;
    if (char !== "\\") { result += char; continue; }
    const escaped = value[++index];
    if (escaped === "n" || escaped === "N") result += "\n";
    else if (escaped === "\\" || escaped === "," || escaped === ";") result += escaped;
    else throw new Error("Unsupported calendar text escape");
  }
  return result;
}

function calendarDate(property: Property, defaultTimeZone: string): { readonly kind: "day"; readonly date: string } | { readonly kind: "timed"; readonly instant: string; readonly timeZone: string } {
  if ([...property.parameters.keys()].some(key => key !== "VALUE" && key !== "TZID")) throw new Error("Unsupported calendar time parameter");
  const type = property.parameters.get("VALUE")?.toUpperCase();
  if (type === "DATE") {
    if (property.parameters.has("TZID") || !/^\d{8}$/.test(property.value)) throw new Error("Invalid all-day calendar value");
    return { kind: "day", date: day(`${property.value.slice(0, 4)}-${property.value.slice(4, 6)}-${property.value.slice(6)}`) };
  }
  if (type && type !== "DATE-TIME") throw new Error("Unsupported calendar time value type");
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z|[+-]\d{2}:?\d{2})?$/.exec(property.value);
  if (!match) throw new Error("Expected a calendar date-time with seconds");
  const ownZone = property.parameters.get("TZID");
  if (ownZone && match[7]) throw new Error("A calendar time cannot combine TZID and a UTC offset");
  const timeZone = ownZone ? zone(ownZone) : match[7] === "Z" ? "UTC" : defaultTimeZone;
  return { kind: "timed", instant: timestamp(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6] ?? "00"}${match[7] ?? ""}`, timeZone), timeZone };
}

function duration(property: Property): { days: number; seconds: number } {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(property.value);
  if (!match || !match.slice(1).some(Boolean)) throw new Error("Unsupported calendar duration; use positive days or hours/minutes/seconds");
  const days = Number(match[1] ?? 0), seconds = Number(match[2] ?? 0) * 3600 + Number(match[3] ?? 0) * 60 + Number(match[4] ?? 0);
  if (!Number.isSafeInteger(days) || !Number.isSafeInteger(seconds) || days > 1 || seconds > 86400 || days + seconds <= 0) throw new Error("Calendar duration is outside its supported range");
  return { days, seconds };
}

function metadataProperty(properties: ReadonlyMap<string, Property>): { metadata?: CalendarMetadata } {
  const property = properties.get("X-TRAINING-NOTES-METADATA");
  if (!property) return {};
  let metadata: unknown;
  try { metadata = JSON.parse(unescapeText(property.value)); } catch { throw new Error("Invalid calendar workout markers"); }
  validateCalendarMetadata(metadata);
  return { metadata };
}

function event(properties: ReadonlyMap<string, Property>, defaultTimeZone: string): CalendarFileEntry {
  const startProperty = properties.get("DTSTART");
  if (!properties.has("UID") || !properties.has("SUMMARY") || !startProperty) throw new Error("Calendar event needs UID, SUMMARY and DTSTART");
  const uid = textValue(unescapeText(properties.get("UID")!.value), "UID", 500);
  const title = textValue(unescapeText(properties.get("SUMMARY")!.value), "title", 120);
  const start = calendarDate(startProperty, defaultTimeZone);
  const endProperty = properties.get("DTEND");
  const durationProperty = properties.get("DURATION");
  if (durationProperty && endProperty) throw new Error("Calendar event cannot combine DTEND and DURATION");
  const span = durationProperty ? duration(durationProperty) : null;
  const markers = metadataProperty(properties);
  if (start.kind === "day") {
    if (span && (span.days !== 1 || span.seconds !== 0)) throw new Error("Only single-day all-day durations are supported");
    const end = endProperty ? calendarDate(endProperty, defaultTimeZone) : { kind: "day", date: nextDay(start.date) } as const;
    if (end.kind !== "day" || end.date !== nextDay(start.date)) throw new Error("Only single-day all-day events are supported");
    return { uid, title, time: { kind: "day", date: start.date }, ...markers };
  }
  if (!endProperty && !span) throw new Error("Timed calendar events need DTEND or a DURATION");
  if (span?.days) throw new Error("Timed day durations require an explicit DTEND to preserve daylight-saving timing");
  const end = endProperty ? calendarDate(endProperty, defaultTimeZone) : { kind: "timed" as const, instant: utc(Date.parse(start.instant) + span!.seconds * 1000) };
  if (end.kind !== "timed") throw new Error("Calendar start and end must use the same value type");
  const hint = properties.get("X-TRAINING-NOTES-TIMEZONE");
  return { uid, title, time: timed(start.instant, end.instant, hint ? zone(hint.value) : start.timeZone), ...markers };
}

function parseIcs(text: string, defaultTimeZone: string): readonly CalendarFileEntry[] {
  if (/\r(?!\n)/.test(text)) throw new Error("Malformed calendar line endings");
  const lines: string[] = [];
  for (const line of text.split(/\r\n|\n/)) {
    if (/^[ \t]/.test(line)) {
      if (!lines.length) throw new Error("Calendar fold has no preceding content line");
      lines[lines.length - 1] += line.slice(1);
    } else if (line) lines.push(line);
    if (lines.length && utf8ByteLength(lines[lines.length - 1]!) > CALENDAR_FILE_LIMITS.lineBytes) throw new Error("Calendar content line is too large");
  }
  const entries: CalendarFileEntry[] = [];
  const ids = new Set<string>();
  let state: "before" | "calendar" | "event" | "after" = "before";
  let version = false;
  let fileTimeZone = defaultTimeZone;
  const ignored: string[] = [];
  let current = new Map<string, Property>();
  for (const line of lines) {
    const item = property(line);
    if (ignored.length) {
      if (item.name === "BEGIN") {
        if (ignored.length !== 1 || ignored[0] !== "VTIMEZONE" || !["STANDARD", "DAYLIGHT"].includes(item.value.toUpperCase())) throw new Error("Unsupported calendar component nesting");
        ignored.push(item.value.toUpperCase());
      } else if (item.name === "END" && ignored.pop() !== item.value.toUpperCase()) throw new Error("Malformed ignored calendar component");
      continue;
    }
    if (item.name === "BEGIN") {
      if (item.parameters.size) throw new Error("Calendar component parameters are unsupported");
      if (item.value.toUpperCase() === "VCALENDAR" && state === "before") state = "calendar";
      else if (item.value.toUpperCase() === "VEVENT" && state === "calendar") { state = "event"; current = new Map(); }
      else if ((state === "calendar" && item.value.toUpperCase() === "VTIMEZONE") || (state === "event" && item.value.toUpperCase() === "VALARM")) ignored.push(item.value.toUpperCase());
      else throw new Error("Only one VCALENDAR with ordinary VEVENT components is supported");
      continue;
    }
    if (item.name === "END") {
      if (item.parameters.size) throw new Error("Calendar component parameters are unsupported");
      if (item.value.toUpperCase() === "VEVENT" && state === "event") {
        const entry = event(current, fileTimeZone);
        validateCalendarSchedule(entry);
        if (ids.has(entry.uid)) throw new Error("Duplicate calendar UID; recurrence is unsupported");
        ids.add(entry.uid); entries.push(entry);
        if (entries.length > CALENDAR_FILE_LIMITS.entries) throw new Error("Calendar file exceeds 500 events");
        state = "calendar";
      } else if (item.value.toUpperCase() === "VCALENDAR" && state === "calendar") state = "after";
      else throw new Error("Malformed calendar component ending");
      continue;
    }
    if (state === "calendar") {
      if (item.name === "VERSION") { if (version || item.value !== "2.0") throw new Error("Only calendar version 2.0 is supported"); version = true; }
      if (item.name === "CALSCALE" && item.value !== "GREGORIAN") throw new Error("Only Gregorian calendars are supported");
      if (item.name === "METHOD" && !["PUBLISH", "REQUEST"].includes(item.value)) throw new Error("Calendar cancellation/reply methods are unsupported");
      if (item.name === "X-WR-TIMEZONE") fileTimeZone = zone(item.value);
    } else if (state === "event") {
      if (["RRULE", "RDATE", "EXDATE", "RECURRENCE-ID"].includes(item.name)) throw new Error("Calendar recurrence is unsupported; supply individual events");
      if (item.name === "STATUS" && item.value.toUpperCase() === "CANCELLED") throw new Error("Cancelled calendar events require review and are not imported as workouts");
      if (["UID", "SUMMARY", "DTSTART", "DTEND", "DURATION", "X-TRAINING-NOTES-TIMEZONE", "X-TRAINING-NOTES-METADATA"].includes(item.name)) {
        if (current.has(item.name)) throw new Error("Duplicate calendar event property");
        current.set(item.name, item);
      }
    } else throw new Error("Calendar content is outside its single VCALENDAR frame");
  }
  if (state !== "after" || !version || ignored.length) throw new Error("Calendar needs one complete VCALENDAR version 2.0 frame");
  return entries;
}

function csvRows(text: string): readonly (readonly string[])[] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false, closed = false;
  const finishField = () => { row.push(field); field = ""; closed = false; };
  const finishRow = () => { finishField(); if (row.some(value => value.trim())) rows.push(row); row = []; if (rows.length > CALENDAR_FILE_LIMITS.entries + 1) throw new Error("Calendar CSV exceeds 500 rows"); };
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"') { if (text[index + 1] === '"') { field += '"'; index++; } else { quoted = false; closed = true; } }
      else field += char;
    } else if (char === '"') {
      if (field || closed) throw new Error("Malformed CSV quoting");
      quoted = true;
    } else if (char === ",") finishField();
    else if (char === "\n" || char === "\r") { if (char === "\r" && text[index + 1] === "\n") index++; finishRow(); }
    else { if (closed) throw new Error("Unexpected content after CSV closing quote"); field += char; }
    if (field.length > CALENDAR_FILE_LIMITS.lineBytes) throw new Error("Calendar CSV field is too large");
  }
  if (quoted) throw new Error("Unterminated CSV quoted field");
  if (field || row.length || closed) finishRow();
  return rows;
}

function parseCsv(text: string, defaultTimeZone: string): readonly CalendarFileEntry[] {
  const rows = csvRows(text);
  if (!rows.length) throw new Error("Calendar CSV needs a header row");
  const headers = rows[0]!.map(value => value.trim().toLowerCase());
  if (new Set(headers).size !== headers.length || headers.some(key => !["uid", "title", "date", "start", "end", "timezone", "sport", "effort", "pacesecondsperkm", "heartratebpm", "powerwatts", "durationseconds", "distancemeters", "goal", "labels"].includes(key)) || !headers.includes("uid") || !headers.includes("title") ||
      !(headers.includes("date") || (headers.includes("start") && headers.includes("end")))) throw new Error("CSV headers must include uid,title and date or start,end; optional timeZone");
  const ids = new Set<string>();
  return rows.slice(1).map(row => {
    if (row.length !== headers.length) throw new Error("Calendar CSV row has the wrong number of columns");
    const read = (name: string) => row[headers.indexOf(name)]?.trim() ?? "";
    const uid = textValue(read("uid"), "UID", 500), title = textValue(read("title"), "title", 120);
    if (ids.has(uid)) throw new Error("Duplicate calendar CSV UID");
    ids.add(uid);
    const metadata: Record<string, unknown> = {};
    for (const key of ["sport", "effort", "goal"] as const) if (read(key)) metadata[key] = read(key);
    for (const key of ["paceSecondsPerKm", "heartRateBpm", "powerWatts", "durationSeconds", "distanceMeters"] as const) if (read(key.toLowerCase())) {
      if (!/^\d+(?:\.\d+)?$/.test(read(key.toLowerCase()))) throw new Error(`Invalid calendar CSV ${key}`);
      metadata[key] = Number(read(key.toLowerCase()));
    }
    if (read("labels")) metadata.labels = read("labels").split("|").map(value => value.trim());
    validateCalendarMetadata(metadata);
    const markers = Object.keys(metadata).length ? { metadata } : {};
    const date = read("date"), start = read("start"), end = read("end");
    if (date) { if (start || end) throw new Error("Calendar CSV row must use date or start/end, not both"); return { uid, title, time: { kind: "day", date: day(date) }, ...markers }; }
    if (!start || !end) throw new Error("Calendar CSV timed rows need start and end");
    const timeZone = zone(read("timezone") || defaultTimeZone);
    const entry = { uid, title, time: timed(timestamp(start, timeZone), timestamp(end, timeZone), timeZone), ...markers };
    validateCalendarSchedule(entry);
    return entry;
  });
}

export function parseCalendarFile(text: string, format: "ics" | "csv", defaultTimeZone: string): readonly CalendarFileEntry[] {
  const value = inputText(text);
  const timeZone = zone(defaultTimeZone);
  if (format === "ics") return parseIcs(value, timeZone);
  if (format === "csv") return parseCsv(value, timeZone);
  throw new Error("Unsupported calendar file format");
}

function escapeText(value: string): string { return value.replace(/\\/g, "\\\\").replace(/\r\n?/g, "\n").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;"); }
function compactUtc(value: string, eventTime = false): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || utc(Date.parse(value)) !== value) throw new Error("Calendar export requires canonical UTC timestamps");
  if (eventTime && !value.endsWith(".000Z")) throw new Error("Calendar event export requires whole-second timestamps");
  return value.slice(0, 19).replace(/[-:]/g, "") + "Z";
}
function fold(line: string): readonly string[] {
  const lines: string[] = [];
  let part = "", length = 0;
  for (const character of line) {
    const bytes = utf8ByteLength(character);
    if (length + bytes > 75) { lines.push(part); part = " "; length = 1; }
    part += character; length += bytes;
  }
  lines.push(part);
  return lines;
}

/** Writes a static ICS export. A shared file is not a live Webcal subscription.
 * Event instants use UTC; the per-event IANA hint preserves local display context
 * when this app reimports its export, including fall-back DST instants.
 */
export function writeCalendarFile(entries: readonly CalendarFileEntry[], sentAt: string): string {
  if (!Array.isArray(entries) || entries.length > CALENDAR_FILE_LIMITS.entries) throw new Error("Calendar export exceeds 500 events");
  const stamp = compactUtc(sentAt);
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Training Notes//Local Calendar Exchange//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  const ids = new Set<string>();
  for (const entry of entries) {
    validateCalendarSchedule(entry);
    const uid = textValue(entry.uid, "UID", 500), title = textValue(entry.title, "title", 120);
    if (ids.has(uid)) throw new Error("Duplicate calendar export UID");
    ids.add(uid);
    lines.push("BEGIN:VEVENT", `UID:${escapeText(uid)}`, `DTSTAMP:${stamp}`, `SUMMARY:${escapeText(title)}`);
    if (entry.metadata !== undefined) { validateCalendarMetadata(entry.metadata); lines.push(`X-TRAINING-NOTES-METADATA:${escapeText(JSON.stringify(entry.metadata))}`); }
    if (entry.time.kind === "day") lines.push(`DTSTART;VALUE=DATE:${day(entry.time.date).replace(/-/g, "")}`, `DTEND;VALUE=DATE:${nextDay(entry.time.date).replace(/-/g, "")}`);
    else if (entry.time.kind === "timed") {
      const timeZone = zone(entry.time.timeZone);
      timed(entry.time.start, entry.time.end, timeZone);
      lines.push(`DTSTART:${compactUtc(entry.time.start, true)}`, `DTEND:${compactUtc(entry.time.end, true)}`, `X-TRAINING-NOTES-TIMEZONE:${timeZone}`);
    } else throw new Error("Unsupported calendar schedule time");
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return inputText(lines.flatMap(fold).join("\r\n") + "\r\n");
}
