import test from "node:test";
import assert from "node:assert/strict";
import type { RecordedTrainingSession } from "../src/contracts";
import type { SensorPacket } from "../src/contracts/sessionData";
import type { SessionFolderStorage } from "../src/contracts/sessionFolder";
import { SessionFolderService } from "../src/application/SessionFolderService";
import { encodeFit, fitCrc } from "../src/domain/fitEncoder";
import { buildSessionStreams } from "../src/domain/sessionStreams";
import { formatBytes, notesMarkdown, parseFolderIndex, parseSavedMoments, sessionFolderName, slugify, streamsCsv } from "../src/domain/sessionFiles";

const T0 = Date.parse("2026-12-14T09:12:00.000Z");
const packet = (ms: number, readings: SensorPacket["readings"]): SensorPacket =>
  ({ timestamp: T0 + ms, deviceId: "d", deviceName: "Assioma", service: "1818", characteristic: "2a63", base64: "AA==", readings });

function recorded(overrides: Partial<RecordedTrainingSession> = {}): RecordedTrainingSession {
  return {
    schemaVersion: 3, provenance: "recorded", durationBasis: "active", kind: "session", id: "record-r1",
    title: "Long ride on the dike", startedAt: new Date(T0).toISOString(), endedAt: new Date(T0 + 4000).toISOString(),
    localDate: "2026-12-14", timeZone: "UTC", revision: 1, notes: "Headwind on the way back.", tags: ["endurance", "rpe-6"], sport: "bike",
    durationSeconds: 4, elapsedDurationSeconds: 4, distanceMeters: null, averagePowerWatts: 150, averageHeartRateBpm: null,
    telemetry: { file: "record-r1.r1.json", packetCount: 3, truncated: false, channels: ["powerWatts"], means: { powerWatts: 150 } },
    source: { adapterVersion: "gps-route-1", mode: "indoor", pointCount: 0, lapCount: 0, originalGpx: null },
    ...overrides,
  };
}

/** Walks a FIT file: checks both CRCs and counts data messages per global number. */
function decodeFit(bytes: Uint8Array): Map<number, number> {
  assert.equal(bytes[0], 14);
  assert.equal(String.fromCharCode(...bytes.slice(8, 12)), ".FIT");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint16(12, true), fitCrc(bytes, 0, 12));
  const size = view.getUint32(4, true);
  assert.equal(bytes.length, 14 + size + 2);
  assert.equal(fitCrc(bytes, 0, bytes.length), 0, "file CRC over data plus CRC is zero");
  const defs = new Map<number, { global: number; size: number }>();
  const counts = new Map<number, number>();
  let i = 14;
  while (i < 14 + size) {
    const header = bytes[i++]!;
    const local = header & 0x0f;
    if (header & 0x40) {
      const global = view.getUint16(i + 2, true), fields = bytes[i + 4]!;
      let total = 0;
      for (let f = 0; f < fields; f++) total += bytes[i + 5 + f * 3 + 1]!;
      defs.set(local, { global, size: total });
      i += 5 + fields * 3;
    } else {
      const def = defs.get(local);
      assert.ok(def, "data message has a definition");
      counts.set(def.global, (counts.get(def.global) ?? 0) + 1);
      i += def.size;
    }
  }
  return counts;
}

test("FIT file is valid and holds one record per second with data", () => {
  const streams = buildSessionStreams({ startMs: T0, endMs: T0 + 4000, packets: [packet(0, { powerWatts: 140, heartRateBpm: 130 }), packet(1000, { powerWatts: 150 }), packet(3000, { powerWatts: 160 })] });
  const fit = encodeFit({ startMs: T0, endMs: T0 + 4000, activeSeconds: 4, sport: "ride", distanceMeters: null, streams, pauses: [], lapEdges: [0, 2, 4] });
  const counts = decodeFit(fit);
  assert.equal(counts.get(0), 1, "file_id");
  assert.equal(counts.get(20), 3, "records: second 2 had no data");
  assert.equal(counts.get(19), 2, "laps");
  assert.equal(counts.get(18), 1, "session");
  assert.equal(counts.get(34), 1, "activity");
  assert.equal(counts.get(21), 2, "timer start and stop");
});

test("pauses become timer stop/start events in the FIT file", () => {
  const timeline = { laps: [], events: [{ kind: "pause" as const, at: T0 + 1000, activeMs: 1000 }, { kind: "resume" as const, at: T0 + 3000, activeMs: 1000 }] };
  const streams = buildSessionStreams({ startMs: T0, endMs: T0 + 4000, packets: [0, 1000, 2000, 3000].map((ms) => packet(ms, { powerWatts: 100 })), timeline });
  const counts = decodeFit(encodeFit({ startMs: T0, endMs: T0 + 4000, activeSeconds: 2, sport: "ride", distanceMeters: null, streams, pauses: [[T0 + 1000, T0 + 3000]], lapEdges: [] }));
  assert.equal(counts.get(20), 2);
  assert.equal(counts.get(21), 4);
});

test("streams.csv has one row per second, empty cells for gaps and an active column", () => {
  const streams = buildSessionStreams({ startMs: T0, endMs: T0 + 3000, packets: [packet(0, { powerWatts: 140 }), packet(2000, { powerWatts: 160 })] });
  assert.equal(streamsCsv(streams), [
    "time,elapsed_s,active,power_w",
    "2026-12-14T09:12:00.000Z,0,1,140",
    "2026-12-14T09:12:01.000Z,1,1,",
    "2026-12-14T09:12:02.000Z,2,1,160",
    "",
  ].join("\n"));
});

test("folder names are dated slugs and never collide", () => {
  assert.equal(slugify("Long ride on the dike 🚴"), "long-ride-on-the-dike");
  assert.equal(slugify("Café · Zürich"), "cafe-zurich");
  assert.equal(slugify("!!!"), "session");
  assert.equal(sessionFolderName("2026-12-14", "Long ride on the dike", new Set()), "2026-12-14_long-ride-on-the-dike");
  assert.equal(sessionFolderName("2026-12-14", "Long ride on the dike", new Set(["2026-12-14_long-ride-on-the-dike"])), "2026-12-14_long-ride-on-the-dike-2");
  assert.deepEqual(parseFolderIndex('{"version":1,"folders":{"a":"ok_name","b":"../escape"}}').folders, { a: "ok_name" });
  assert.deepEqual(parseFolderIndex("not json").folders, {});
  assert.deepEqual(parseSavedMoments('[{"id":"m","start":5,"end":2,"label":"x","savedAt":"t"}]'), []);
  assert.equal(formatBytes(412 * 1024), "412 KB");
});

test("notes.md carries title, tags and RPE in front matter", () => {
  const md = notesMarkdown(recorded());
  assert.match(md, /^---\ntitle: "Long ride on the dike"\ndate: 2026-12-14\n/);
  assert.match(md, /tags: \["endurance"\]\nrpe: 6\n---\n\nHeadwind on the way back\.\n$/);
});

class MemoryStorage implements SessionFolderStorage {
  files = new Map<string, string | Uint8Array>();
  shared: string[] = [];
  writes: string[] = [];
  key = (folder: string | null, name: string) => `${folder ?? ""}/${name}`;
  async read(folder: string | null, name: string) { const v = this.files.get(this.key(folder, name)); return v === undefined ? null : typeof v === "string" ? v : new TextDecoder().decode(v); }
  async write(folder: string | null, name: string, content: string | Uint8Array) { this.writes.push(this.key(folder, name)); this.files.set(this.key(folder, name), content); }
  async list(folder: string) { return [...this.files.entries()].filter(([k]) => k.startsWith(`${folder}/`)).map(([k, v]) => ({ name: k.slice(folder.length + 1), bytes: typeof v === "string" ? v.length : v.byteLength })); }
  async listFolders() { return [...new Set([...this.files.keys()].map((k) => k.split("/")[0]!).filter(Boolean))]; }
  async removeFolder(folder: string) { for (const k of [...this.files.keys()]) if (k.startsWith(`${folder}/`)) this.files.delete(k); }
  async share(folder: string, name: string) { this.shared.push(`${folder}/${name}`); }
  async shareGenerated(name: string) { this.shared.push(`generated:${name}`); }
}

function service(entry: RecordedTrainingSession, storage: MemoryStorage) {
  const journal = { getById: async (id: string) => (id === entry.id ? entry : null) };
  const packets = async () => [packet(0, { powerWatts: 140 }), packet(1000, { powerWatts: 150 }), packet(3000, { powerWatts: 160 })];
  return new SessionFolderService(journal, packets, undefined, storage, { now: () => "2026-12-14T12:00:00.000Z" });
}

test("the session folder keeps the original file unchanged and regenerates notes", async () => {
  const storage = new MemoryStorage();
  let entry = recorded();
  const folders = service(entry, storage);
  const view = await folders.prepare(entry.id);
  assert.equal(view.folder, "2026-12-14_long-ride-on-the-dike");
  assert.deepEqual(view.files.map((f) => f.name), ["original.fit", "streams.csv", "notes.md", "session.json"]);
  const original = storage.files.get(`${view.folder}/original.fit`);
  entry = recorded({ title: "Renamed", notes: "Changed", revision: 2 });
  const again = service(entry, storage);
  const second = await again.prepare(entry.id);
  assert.equal(second.folder, view.folder, "a renamed session keeps its folder");
  assert.equal(storage.files.get(`${view.folder}/original.fit`), original, "original never rewritten");
  assert.equal(storage.writes.filter((w) => w.endsWith("original.fit")).length, 1);
  assert.match(String(storage.files.get(`${view.folder}/notes.md`)), /Changed/);
  const json = JSON.parse(String(storage.files.get(`${view.folder}/session.json`)));
  assert.equal(json.revision, 2);
  assert.deepEqual(json.channels, ["power"]);
  assert.deepEqual(json.dataQuality.gaps, []);
});

test("saved moments, export choices and forgetting a folder", async () => {
  const storage = new MemoryStorage();
  const entry = recorded();
  const folders = service(entry, storage);
  await assert.rejects(folders.saveMoment(entry.id, 3, 1, "x"));
  const moment = await folders.saveMoment(entry.id, 1, 3, "  climb ");
  assert.equal(moment.label, "climb");
  assert.deepEqual((await folders.savedMoments(entry.id)).map((m) => m.label), ["climb"]);
  await folders.exportFile(entry.id, "fit");
  await folders.exportFile(entry.id, "csv");
  await folders.exportFile(entry.id, "json");
  await assert.rejects(folders.exportFile(entry.id, "gpx"), /no route/);
  assert.deepEqual(storage.shared.map((s) => s.split("/")[1]), ["original.fit", "streams.csv", "session.json"]);
  await folders.forget(entry.id);
  assert.deepEqual(await storage.listFolders(), []);
  assert.deepEqual(parseFolderIndex(await storage.read(null, "index.json")).folders, {});
});

test("imported sessions keep their original GPX", async () => {
  const storage = new MemoryStorage();
  const gpx = '<?xml version="1.0"?><gpx></gpx>';
  const entry = { schemaVersion: 2, provenance: "imported", durationBasis: "elapsed", kind: "session", id: "imp-1", title: "Morning run", startedAt: new Date(T0).toISOString(),
    localDate: "2026-12-14", timeZone: "UTC", revision: 1, notes: "", tags: [], sport: "run", durationSeconds: 60, distanceMeters: 200, averagePowerWatts: null, averageHeartRateBpm: null,
    source: { name: "run.gpx", sha256: "a", activitySha256: "b", adapterVersion: "gpx-1", byteLength: gpx.length, originalGpx: gpx } } as const;
  const folders = new SessionFolderService({ getById: async () => entry }, async () => [], undefined, storage, { now: () => "t" });
  const view = await folders.prepare("imp-1");
  assert.deepEqual(view.files.map((f) => f.name), ["original.gpx", "route.gpx", "notes.md", "session.json"]);
  assert.equal(storage.files.get(`${view.folder}/original.gpx`), gpx);
});
