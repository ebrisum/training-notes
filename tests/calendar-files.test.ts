import assert from "node:assert/strict";
import test from "node:test";
import type { CalendarFileEntry } from "../src/contracts/calendarExchange";
import { CALENDAR_FILE_LIMITS, parseCalendarFile, writeCalendarFile } from "../src/domain/calendarFiles";

const sentAt = "2026-12-14T10:15:30.123Z";
const frame = (events: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events}\r\nEND:VCALENDAR\r\n`;
const event = (properties: string) => `BEGIN:VEVENT\r\nUID:synthetic-event\r\nSUMMARY:Synthetic workout\r\n${properties}\r\nEND:VEVENT`;

test("calendar files preserve a single all-day date and emit its exclusive next-day end", () => {
  const entries: readonly CalendarFileEntry[] = [{ uid: "synthetic-leap-day", title: "Synthetic easy session", time: { kind: "day", date: "2028-02-29" } }];
  const written = writeCalendarFile(entries, sentAt);
  assert.match(written, /DTSTART;VALUE=DATE:20280229\r\nDTEND;VALUE=DATE:20280301/);
  assert.deepEqual(parseCalendarFile(written, "ics", "Europe/Amsterdam"), entries);
  assert.deepEqual(parseCalendarFile(frame(event("DTSTART;VALUE=DATE:20261214")), "ics", "UTC")[0]?.time, { kind: "day", date: "2026-12-14" });
});

test("calendar UTC, numeric offsets, floating times and quoted TZID identify the correct instants", () => {
  const utc = parseCalendarFile(frame(event("DTSTART:20261214T090000Z\r\nDTEND:20261214T100000Z")), "ics", "Europe/Amsterdam");
  assert.deepEqual(utc[0]?.time, { kind: "timed", start: "2026-12-14T09:00:00.000Z", end: "2026-12-14T10:00:00.000Z", timeZone: "UTC" });
  const offset = parseCalendarFile(frame(event("DTSTART:20261214T100000+0100\r\nDTEND:20261214T110000+01:00")), "ics", "Europe/Amsterdam");
  assert.deepEqual(offset[0]?.time, { kind: "timed", start: "2026-12-14T09:00:00.000Z", end: "2026-12-14T10:00:00.000Z", timeZone: "Europe/Amsterdam" });
  const zoned = parseCalendarFile(frame(event('DTSTART;TZID="Europe/Amsterdam":20260714T100000\r\nDTEND;TZID=Europe/Amsterdam:20260714T110000')), "ics", "UTC");
  assert.deepEqual(zoned[0]?.time, { kind: "timed", start: "2026-07-14T08:00:00.000Z", end: "2026-07-14T09:00:00.000Z", timeZone: "Europe/Amsterdam" });
  const floating = parseCalendarFile(frame(event("DTSTART:20261214T100000\r\nDTEND:20261214T110000")), "ics", "Europe/Amsterdam");
  assert.deepEqual(floating[0]?.time, offset[0]?.time);
});

test("calendar wall-time DST gaps and ambiguity require an explicit offset instead of silently choosing", () => {
  for (const date of ["20260329", "20261025"]) {
    assert.throws(() => parseCalendarFile(frame(event(`DTSTART;TZID=Europe/Amsterdam:${date}T023000\r\nDTEND;TZID=Europe/Amsterdam:${date}T043000`)), "ics", "UTC"), /ambiguous|does not exist/);
  }
  const input = "uid,title,start,end,timeZone\nfall-back,Synthetic explicit fall-back,2026-10-25T02:30:00+01:00,2026-10-25T03:30:00+01:00,Europe/Amsterdam";
  const entries = parseCalendarFile(input, "csv", "UTC");
  assert.deepEqual(entries[0]?.time, { kind: "timed", start: "2026-10-25T01:30:00.000Z", end: "2026-10-25T02:30:00.000Z", timeZone: "Europe/Amsterdam" });
  assert.deepEqual(parseCalendarFile(writeCalendarFile(entries, sentAt), "ics", "UTC"), entries, "Export preserves the unique instant even during a repeated hour");
});

test("calendar folds preserve UTF-8 text, quoted CSV and RFC text escapes without content injection", () => {
  const title = 'Synthetic café, intervals; \\ "quoted" ' + "山🚴".repeat(25);
  const entries: readonly CalendarFileEntry[] = [{ uid: "synthetic-escaped-uid@example.test", title, time: { kind: "day", date: "2026-12-14" } }];
  const written = writeCalendarFile(entries, sentAt);
  assert.ok(written.includes("\r\n "), "Long properties are folded");
  assert.ok(written.split("\r\n").every(line => Buffer.byteLength(line, "utf8") <= 75));
  assert.deepEqual(parseCalendarFile(written, "ics", "UTC"), entries);
  const parsed = parseCalendarFile('uid,title,date\r\nq,"Synthetic, ""quoted"" title",2026-12-14\r\n', "csv", "UTC");
  assert.equal(parsed[0]?.title, 'Synthetic, "quoted" title');
  const maliciousTitle = "Synthetic\nBEGIN:VEVENT\nUID:injected";
  assert.throws(() => writeCalendarFile([{ ...entries[0]!, title: maliciousTitle }], sentAt), /title/);
  assert.throws(() => parseCalendarFile(frame(event("DTSTART;VALUE=DATE:20261214")).replace("SUMMARY:Synthetic workout", "SUMMARY:Synthetic\\nInjected title"), "ics", "UTC"), /title/);
});

test("calendar CSV supports mixed date/timed rows and does not execute formula-like titles", () => {
  const csv = "uid,title,date,start,end,timeZone\nfirst,=SYNTHETIC(),2026-12-14,,,\nsecond,Synthetic timed,,2026-12-15T09:00:00,2026-12-15T10:00:00,Europe/Amsterdam\n";
  const entries = parseCalendarFile(csv, "csv", "UTC");
  assert.equal(entries.length, 2);
  assert.equal(entries[0]?.title, "=SYNTHETIC()");
  assert.deepEqual(entries[0]?.time, { kind: "day", date: "2026-12-14" });
  assert.deepEqual(entries[1]?.time, { kind: "timed", start: "2026-12-15T08:00:00.000Z", end: "2026-12-15T09:00:00.000Z", timeZone: "Europe/Amsterdam" });
  assert.deepEqual(parseCalendarFile(writeCalendarFile(entries, sentAt), "ics", "UTC"), entries);
});

test("calendar unsupported recurrence, custom zones, multiple frames and cancellation fail explicitly", () => {
  const times = "DTSTART:20261214T090000Z\r\nDTEND:20261214T100000Z";
  for (const recurrence of ["RRULE:FREQ=DAILY", "RDATE:20261215T090000Z", "EXDATE:20261215T090000Z", "RECURRENCE-ID:20261214T090000Z"]) {
    assert.throws(() => parseCalendarFile(frame(event(`${times}\r\n${recurrence}`)), "ics", "UTC"), /recurrence|duration/);
  }
  assert.throws(() => parseCalendarFile(frame(event(times)) + frame(event(times)), "ics", "UTC"), /one VCALENDAR/);
  assert.throws(() => parseCalendarFile(frame("BEGIN:VTIMEZONE\r\nTZID:Custom\r\nEND:VTIMEZONE\r\n" + event("DTSTART;TZID=Custom:20261214T090000\r\nDTEND;TZID=Custom:20261214T100000")), "ics", "UTC"), /timezone/);
  assert.throws(() => parseCalendarFile(frame(event(`${times}\r\nSTATUS:CANCELLED`)), "ics", "UTC"), /Cancelled/);
  assert.equal(parseCalendarFile(frame(event(`${times}\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nEND:VALARM`)), "ics", "UTC").length, 1);
  assert.throws(() => parseCalendarFile(frame(event(`${times}\r\nDURATION:PT1H`)), "ics", "UTC"), /DTEND and DURATION/);
});

test("common ICS exports accept duration, invitation method, minute times, IANA wrappers and ignored reminders", () => {
  const text = frame("METHOD:REQUEST\r\nX-WR-TIMEZONE:Europe/Amsterdam\r\nBEGIN:VTIMEZONE\r\nTZID:Europe/Amsterdam\r\nBEGIN:STANDARD\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0100\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n" +
    event("DTSTART;TZID=Europe/Amsterdam:20261214T0900\r\nDURATION:PT45M\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT15M\r\nEND:VALARM"));
  const result = parseCalendarFile(text, "ics", "UTC");
  assert.deepEqual(result[0]?.time, { kind: "timed", start: "2026-12-14T08:00:00.000Z", end: "2026-12-14T08:45:00.000Z", timeZone: "Europe/Amsterdam" });
  assert.equal(parseCalendarFile(frame(event("DTSTART;VALUE=DATE:20261214\r\nDURATION:P1D")), "ics", "UTC")[0]?.time.kind, "day");
  for (const span of ["-PT1H", "PT0S", "P1D", "P1M", "PT999999H"])
    assert.throws(() => parseCalendarFile(frame(event(`DTSTART:20261214T090000Z\r\nDURATION:${span}`)), "ics", "UTC"));
  assert.throws(() => parseCalendarFile(frame(event("DTSTART:20261214T090000Z\r\nDURATION:PT1H\r\nBEGIN:VALARM\r\nBEGIN:VEVENT\r\nEND:VEVENT\r\nEND:VALARM")), "ics", "UTC"), /nesting/);
});

test("calendar workout markers survive optional CSV fields and ICS round-trip without inventing unknown measurements", () => {
  const entries = parseCalendarFile("uid,title,date,sport,effort,paceSecondsPerKm,heartRateBpm,powerWatts,durationSeconds,distanceMeters,goal,labels\nsynthetic-markers,Tempo,2026-12-14,run,z3,285,150,0,1800,6000,Finish controlled,race|goal", "csv", "UTC");
  assert.deepEqual(entries[0]?.metadata, { sport: "run", effort: "z3", paceSecondsPerKm: 285, heartRateBpm: 150, powerWatts: 0, durationSeconds: 1800, distanceMeters: 6000, goal: "Finish controlled", labels: ["race", "goal"] });
  assert.deepEqual(parseCalendarFile(writeCalendarFile(entries, sentAt), "ics", "UTC"), entries);
  assert.equal(parseCalendarFile("uid,title,date\na,No targets,2026-12-14", "csv", "UTC")[0]?.metadata, undefined);
  assert.throws(() => parseCalendarFile("uid,title,date,heartRateBpm\na,Bad,2026-12-14,NaN", "csv", "UTC"));
  assert.throws(() => parseCalendarFile(frame(event('DTSTART;VALUE=DATE:20261214\r\nX-TRAINING-NOTES-METADATA:{"powerWatts":-1}')), "ics", "UTC"), /powerWatts/);
});

test("calendar malformed values and duplicates never normalize into different scheduled workouts", () => {
  const invalid = [
    frame(event("DTSTART;VALUE=DATE:20260230")),
    frame(event("DTSTART;VALUE=DATE:20261214\r\nDTEND;VALUE=DATE:20261216")),
    frame(event("DTSTART:20261214T250000Z\r\nDTEND:20261215T030000Z")),
    frame(event("DTSTART;TZID=Europe/Amsterdam:20261214T090000Z\r\nDTEND:20261214T100000Z")),
    frame(event("DTSTART:20261214T090000Z\r\nDTEND:20261214T080000Z")),
    frame(event("DTSTART:20261214T090000Z")),
    frame(event("DTSTART:20261214T090000Z\r\nDTSTART:20261214T100000Z\r\nDTEND:20261214T110000Z")),
    frame(event("DTSTART;VALUE=DATE:20261214") + "\r\n" + event("DTSTART;VALUE=DATE:20261215")),
  ];
  for (const text of invalid) assert.throws(() => parseCalendarFile(text, "ics", "UTC"));
  for (const csv of ["uid,title\n", "uid,title,date\na,Synthetic,2026-02-30", "uid,title,date\na,Synthetic,2026-12-14\na,Duplicate,2026-12-15", 'uid,title,date\na,"Unclosed,2026-12-14', "uid,title,date,extra\na,Synthetic,2026-12-14,unsupported", "uid,title,date,start,end\na,Synthetic,2026-12-14,2026-12-14T09:00:00Z,2026-12-14T10:00:00Z"]) {
    assert.throws(() => parseCalendarFile(csv, "csv", "UTC"));
  }
  assert.throws(() => parseCalendarFile(frame(""), "ics", "Not/A_Timezone"), /timezone/);
});

test("calendar payload/event bounds and export precision are explicit", () => {
  assert.throws(() => parseCalendarFile("x".repeat(CALENDAR_FILE_LIMITS.bytes + 1), "ics", "UTC"), /1 MiB/);
  const rows = Array.from({ length: 501 }, (_, index) => `synthetic-${index},Synthetic,2026-12-14`).join("\n");
  assert.throws(() => parseCalendarFile(`uid,title,date\n${rows}`, "csv", "UTC"), /500/);
  const entries: readonly CalendarFileEntry[] = [{ uid: "synthetic-subsecond", title: "Synthetic", time: { kind: "timed", start: "2026-12-14T09:00:00.123Z", end: "2026-12-14T10:00:00.000Z", timeZone: "UTC" } }];
  assert.throws(() => writeCalendarFile(entries, sentAt), /whole-second/);
  assert.throws(() => writeCalendarFile([], "2026-02-30T00:00:00.000Z"));
  assert.deepEqual(parseCalendarFile(writeCalendarFile([], sentAt), "ics", "UTC"), []);
});
