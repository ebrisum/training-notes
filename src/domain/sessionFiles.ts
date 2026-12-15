/**
 * Session folder layout and derived file formats (SPEC §7). Pure: the infrastructure only writes bytes.
 *
 *   sessions/2026-12-14_long-ride-on-the-dike/
 *     original.fit | original.gpx   as recorded or imported, never rewritten
 *     streams.csv                   derived, 1 row per second
 *     route.gpx                     derived, outdoor only
 *     notes.md                      title, notes, tags, RPE (front matter)
 *     session.json                  metadata, devices, laps, moments, data quality
 */
import type { JournalEntry } from "../contracts";
import type { ExportFormat, SavedMoment, SessionFileName } from "../contracts/sessionFolder";
import { STREAM_CHANNELS, type SessionStreams, type StreamChannel, type StreamGap } from "./sessionStreams";
import type { LapRow, Moment } from "./sessionSummary";
import { rpeFromTags, sportLine } from "./sessionSummary";
export { SESSION_FILE_NAMES } from "../contracts/sessionFolder";
export type { ExportFormat, SavedMoment, SessionFileName } from "../contracts/sessionFolder";


export const SESSION_FILE_ROLES: Record<SessionFileName, string> = {
  "original.fit": "Recorded file · never changed",
  "original.gpx": "Imported file · never changed",
  "streams.csv": "All channels, 1 row per second",
  "route.gpx": "Track only",
  "notes.md": "Notes, tags, RPE",
  "session.json": "Metadata, devices, laps, moments, data quality",
  "saved-moments.json": "Moments you saved",
};

export function slugify(title: string): string {
  const slug = title.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "");
  return slug || "session";
}

/** "2026-12-14_long-ride-on-the-dike", with "-2", "-3" … when the name is taken. */
export function sessionFolderName(localDate: string, title: string, taken: ReadonlySet<string>): string {
  const base = `${/^\d{4}-\d{2}-\d{2}$/.test(localDate) ? localDate : "undated"}_${slugify(title)}`;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

export const isSafeFolderName = (name: string) => /^[a-z0-9_-]{1,80}$/.test(name);

/** entryId → folder name; kept in sessions/index.json so a renamed session keeps its folder. */
export interface SessionFolderIndex { readonly version: 1; readonly folders: Readonly<Record<string, string>> }
export function parseFolderIndex(text: string | null): SessionFolderIndex {
  try {
    const value: unknown = text ? JSON.parse(text) : null;
    if (value && typeof value === "object" && (value as { version?: unknown }).version === 1) {
      const folders = (value as { folders?: unknown }).folders;
      if (folders && typeof folders === "object") {
        const clean: Record<string, string> = {};
        for (const [id, name] of Object.entries(folders)) if (typeof name === "string" && isSafeFolderName(name)) clean[id] = name;
        return { version: 1, folders: clean };
      }
    }
  } catch { /* a damaged index is rebuilt */ }
  return { version: 1, folders: {} };
}

const CSV_COLUMNS: Record<StreamChannel, string> = {
  heart_rate: "heart_rate_bpm", power: "power_w", cadence: "cadence_rpm", speed: "speed_kmh", distance: "distance_km", latitude: "latitude", longitude: "longitude",
};
const DIGITS: Record<StreamChannel, number> = { heart_rate: 0, power: 0, cadence: 0, speed: 2, distance: 3, latitude: 7, longitude: 7 };

/** One row per second from the start; missing samples stay empty, paused seconds have active=0. */
export function streamsCsv(streams: SessionStreams): string {
  const channels = STREAM_CHANNELS.filter((channel) => streams.channels[channel]);
  const lines = [["time", "elapsed_s", "active", ...channels.map((c) => CSV_COLUMNS[c])].join(",")];
  for (let s = 0; s < streams.seconds; s++) {
    const row = [new Date(streams.startMs + s * 1000).toISOString(), String(s), streams.active[s] ? "1" : "0"];
    for (const channel of channels) { const v = streams.channels[channel]![s]; row.push(v === null || v === undefined ? "" : v.toFixed(DIGITS[channel])); }
    lines.push(row.join(","));
  }
  return lines.join("\n") + "\n";
}

const yamlString = (value: string) => JSON.stringify(value);

export function notesMarkdown(entry: JournalEntry): string {
  const rpe = rpeFromTags(entry.tags);
  const tags = entry.tags.filter((tag) => !/^rpe-\d+$/.test(tag));
  return [
    "---",
    `title: ${yamlString(entry.title)}`,
    `date: ${entry.localDate}`,
    `started: ${entry.startedAt}`,
    `sport: ${yamlString(sportLine(entry))}`,
    `tags: [${tags.map(yamlString).join(", ")}]`,
    `rpe: ${rpe ?? "null"}`,
    "---",
    "",
    entry.notes.trim(),
    "",
  ].join("\n");
}

export function parseSavedMoments(text: string | null): SavedMoment[] {
  try {
    const value: unknown = text ? JSON.parse(text) : [];
    if (!Array.isArray(value)) return [];
    return value.filter((m): m is SavedMoment => !!m && typeof m === "object" && typeof m.id === "string" && Number.isFinite(m.start) && Number.isFinite(m.end) &&
      m.end > m.start && typeof m.label === "string" && typeof m.savedAt === "string").slice(0, 500);
  } catch { return []; }
}

export function sessionJson(input: {
  entry: JournalEntry; folder: string; streams: SessionStreams | null; gaps: readonly StreamGap[]; laps: readonly LapRow[];
  moments: readonly Moment[]; saved: readonly SavedMoment[]; devices: readonly string[]; files: readonly string[]; generatedAt: string;
}): string {
  const { entry } = input;
  const recorded = entry.kind === "session" && entry.schemaVersion === 3 ? entry : null;
  return JSON.stringify({
    format: "training-notes-session", version: 1, generatedAt: input.generatedAt, folder: input.folder,
    id: entry.id, revision: entry.revision, title: entry.title, localDate: entry.localDate, timeZone: entry.timeZone,
    startedAt: entry.startedAt, endedAt: recorded?.endedAt ?? null, provenance: entry.provenance, sport: entry.kind === "session" ? entry.sport : null,
    activity: recorded?.studio?.activity ?? null, mode: recorded?.source.mode ?? null,
    totals: entry.kind === "session" ? { activeSeconds: entry.durationSeconds, elapsedSeconds: recorded?.elapsedDurationSeconds ?? entry.durationSeconds,
      distanceMeters: entry.distanceMeters, averagePowerWatts: entry.averagePowerWatts, averageHeartRateBpm: entry.averageHeartRateBpm } : null,
    devices: input.devices,
    channels: input.streams ? STREAM_CHANNELS.filter((c) => input.streams!.channels[c]) : [],
    seconds: input.streams?.seconds ?? 0,
    laps: input.laps.map((lap) => ({ label: lap.label, startSecond: lap.start, activeSeconds: lap.seconds })),
    pauses: recorded?.timeline?.events ?? [],
    moments: input.moments.map((m) => ({ atSecond: m.at, text: m.text, ...(m.range ? { range: m.range } : {}) })),
    savedMoments: input.saved,
    dataQuality: { gaps: input.gaps.map((g) => ({ channel: g.channel, startSecond: g.start, seconds: g.seconds })) },
    plan: recorded?.studio?.workout ? { id: recorded.studio.workout.id, title: recorded.studio.workout.title } : null,
    files: input.files,
  }, null, 2) + "\n";
}

export const EXPORT_FILES: Record<ExportFormat, { label: string; mime: string }> = {
  fit: { label: "FIT", mime: "application/vnd.ant.fit" },
  csv: { label: "CSV", mime: "text/csv" },
  gpx: { label: "GPX", mime: "application/gpx+xml" },
  json: { label: "JSON", mime: "application/json" },
};

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
