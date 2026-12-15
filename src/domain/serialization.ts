import type { JournalEntry } from "../contracts";
import type { SavedSessionSetup } from "../contracts/sessionStudio";
import { validateSavedSessionSetup } from "./sessionSetup";
import { validateRecordedTelemetry } from "./sessionData";
import {
  GPX_MAX_BYTES,
  isCalendarDate,
  localDateAt,
  utf8ByteLength,
} from "./data";

import { journalSport } from "./activityProfile";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function validateEntry(value: unknown): asserts value is JournalEntry {
  if (!record(value)) throw new Error("Entry must be an object");
  if (
    value.schemaVersion !== 1 &&
    value.schemaVersion !== 2 &&
    value.schemaVersion !== 3
  )
    throw new Error("Unsupported entry schema version");
  if (value.kind !== "session" && value.kind !== "note")
    throw new Error("Unknown entry kind");
  if (value.schemaVersion !== 1 && value.kind !== "session")
    throw new Error("Unsupported entry schema kind");
  const fields = [
    "schemaVersion",
    "id",
    "title",
    "startedAt",
    "localDate",
    "timeZone",
    "provenance",
    "revision",
    "notes",
    "tags",
    "kind",
    ...(value.schemaVersion !== 1 ? ["source", "durationBasis"] : []),
    ...(value.schemaVersion === 3 ? ["endedAt", "elapsedDurationSeconds", "studio", "telemetry", "timeline"] : []),
    ...(value.kind === "session"
      ? [
          "sport",
          "durationSeconds",
          "distanceMeters",
          "averagePowerWatts",
          "averageHeartRateBpm",
        ]
      : []),
  ];
  if (Object.keys(value).some((key) => !fields.includes(key)))
    throw new Error("Unknown entry property");
  for (const key of [
    "id",
    "title",
    "startedAt",
    "localDate",
    "timeZone",
    "notes",
  ]) {
    if (typeof value[key] !== "string") throw new Error(`Invalid ${key}`);
  }
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(value.id as string))
    throw new Error("Invalid entry id");
  if (!(value.title as string).trim() || (value.title as string).length > 500)
    throw new Error("Invalid title");
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(
      value.startedAt as string,
    ) ||
    !Number.isFinite(Date.parse(value.startedAt as string))
  )
    throw new Error("Invalid UTC timestamp");
  const timestamp = value.startedAt as string;
  if (
    new Date(timestamp).toISOString() !==
    (timestamp.includes(".") ? timestamp : timestamp.replace("Z", ".000Z"))
  )
    throw new Error("Invalid UTC timestamp");
  const localDate = value.localDate as string;
  if (!isCalendarDate(localDate)) throw new Error("Invalid local date");
  try {
    new Intl.DateTimeFormat("en", {
      timeZone: value.timeZone as string,
    }).format(0);
  } catch {
    throw new Error("Invalid timezone");
  }
  const expectedDate = localDateAt(
    value.startedAt as string,
    value.timeZone as string,
  );
  if (expectedDate !== localDate)
    throw new Error("Local date does not match timezone");
  if (
    value.schemaVersion === 1
      ? value.provenance !== "manual" && value.provenance !== "synthetic"
      : value.provenance !==
        (value.schemaVersion === 2 ? "imported" : "recorded")
  )
    throw new Error("Invalid provenance");
  if (!Number.isSafeInteger(value.revision) || (value.revision as number) < 1)
    throw new Error("Invalid revision");
  if (
    !Array.isArray(value.tags) ||
    !value.tags.every((tag) => typeof tag === "string")
  )
    throw new Error("Invalid tags");
  if (
    value.schemaVersion !== 1 &&
    ((value.notes as string).length > 100_000 ||
      (value.tags as string[]).length > 20 ||
      !(value.tags as string[]).every((tag) => tag.length <= 80))
  )
    throw new Error("Entry text exceeds supported limits");
  if (value.schemaVersion === 2) {
    if (value.durationBasis !== "elapsed")
      throw new Error("Unsupported imported duration basis");
    const source = value.source;
    if (
      !record(source) ||
      Object.keys(source).some(
        (key) =>
          ![
            "name",
            "sha256",
            "activitySha256",
            "adapterVersion",
            "byteLength",
            "originalGpx",
          ].includes(key),
      ) ||
      typeof source.name !== "string" ||
      !source.name.trim() ||
      source.name.length > 255 ||
      source.adapterVersion !== "gpx-1" ||
      typeof source.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(source.sha256) ||
      typeof source.activitySha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(source.activitySha256) ||
      typeof source.originalGpx !== "string" ||
      !Number.isSafeInteger(source.byteLength) ||
      (source.byteLength as number) < 1 ||
      (source.byteLength as number) > GPX_MAX_BYTES ||
      utf8ByteLength(source.originalGpx) !== source.byteLength
    )
      throw new Error("Invalid imported source");
    if (value.id !== `import-${source.activitySha256}`)
      throw new Error("Imported identity does not match source fingerprint");
    if (value.averagePowerWatts !== null || value.averageHeartRateBpm !== null)
      throw new Error("GPX adapter does not provide HR or power");
  }
  if (value.schemaVersion === 3) {
    if (Object.hasOwn(value, "telemetry")) validateRecordedTelemetry(value.telemetry, value.id as string);
    if (Object.hasOwn(value, "timeline")) validateRecordedTimeline(value.timeline);
    if (Object.hasOwn(value, "studio")) {
      const studio = value.studio as SavedSessionSetup;
      validateSavedSessionSetup(studio);
      const expectedSport = studio.activity ? journalSport(studio.activity) : studio.sport;
      if (expectedSport !== value.sport || (studio.route && record(value.source) && value.source.mode === "indoor"))
        throw new Error("Recorded setup does not match the entry");
    }
    const { source, endedAt, elapsedDurationSeconds } = value;
    const cutoff = typeof endedAt === "string" ? Date.parse(endedAt) : NaN;
    if (
      value.durationBasis !== "active" ||
      typeof endedAt !== "string" ||
      !Number.isFinite(cutoff) ||
      new Date(cutoff).toISOString() !== endedAt ||
      typeof elapsedDurationSeconds !== "number" ||
      elapsedDurationSeconds !==
        Math.floor((cutoff - Date.parse(timestamp)) / 1000) ||
      elapsedDurationSeconds < 0 ||
      typeof value.durationSeconds !== "number" ||
      value.durationSeconds > elapsedDurationSeconds ||
      (!value.telemetry && (value.averagePowerWatts !== null || value.averageHeartRateBpm !== null)) ||
      !record(source) ||
      Object.keys(source).length !== 5 ||
      source.adapterVersion !== "gps-route-1" ||
      (source.mode !== "outdoor" && source.mode !== "indoor") ||
      !Number.isSafeInteger(source.pointCount) ||
      Number(source.pointCount) < 0 ||
      Number(source.pointCount) > 12000 ||
      !Number.isSafeInteger(source.lapCount) ||
      Number(source.lapCount) < 0 ||
      Number(source.lapCount) > 1000 ||
      (source.mode === "indoor" &&
        (source.pointCount !== 0 || value.distanceMeters !== null)) ||
      (source.pointCount === 0
        ? source.originalGpx !== null
        : typeof source.originalGpx !== "string" ||
          !source.originalGpx.startsWith("<?xml") ||
          utf8ByteLength(source.originalGpx) > GPX_MAX_BYTES) ||
      !(value.id as string).startsWith("record-")
    )
      throw new Error("Invalid recorded session");
  }
  if (value.kind === "session") {
    if (
      !["bike", "run", "swim", "strength", "other"].includes(
        value.sport as string,
      )
    )
      throw new Error("Invalid sport");
    if (
      typeof value.durationSeconds !== "number" ||
      !Number.isFinite(value.durationSeconds) ||
      value.durationSeconds < 0
    )
      throw new Error("Invalid duration");
    for (const key of [
      "distanceMeters",
      "averagePowerWatts",
      "averageHeartRateBpm",
    ]) {
      const metric = value[key];
      if (
        metric !== null &&
        (typeof metric !== "number" || !Number.isFinite(metric) || metric < 0)
      )
        throw new Error(`Invalid ${key}`);
    }
  }
}
export function parseEntry(content: string): JournalEntry {
  const value: unknown = JSON.parse(content);
  validateEntry(value);
  return value;
}
export function serializeEntry(entry: JournalEntry): string {
  validateEntry(entry);
  return `${JSON.stringify(entry, null, 2)}\n`;
}
export function serializeMarkdown(entry: JournalEntry): string {
  return `# ${entry.title.replace(/[\r\n]/g, " ")}\n\n${entry.localDate} · ${entry.kind === "session" ? entry.sport : "Note"}\n\n${entry.notes}\n`;
}

/** Laps ascend; events alternate kinds in time order. Bounded like the recording draft. */
export function validateRecordedTimeline(value: unknown): void {
  const fail = () => { throw new Error("Invalid recorded timeline"); };
  if (!record(value) || Object.keys(value).length !== 2 || !Array.isArray(value.laps) || !Array.isArray(value.events)) return fail();
  const laps = value.laps as unknown[], events = value.events as unknown[];
  if (laps.length > 1000 || events.length > 4000) return fail();
  let prior = -1;
  for (const lap of laps) { if (!Number.isSafeInteger(lap) || (lap as number) <= prior) return fail(); prior = lap as number; }
  let at = -Infinity;
  for (const event of events) {
    if (!record(event) || Object.keys(event).length !== 3 || (event.kind !== "pause" && event.kind !== "resume") ||
      !Number.isSafeInteger(event.at) || !Number.isSafeInteger(event.activeMs) || (event.activeMs as number) < 0 || (event.at as number) < at) return fail();
    at = event.at as number;
  }
}
