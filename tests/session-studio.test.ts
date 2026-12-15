import assert from "node:assert/strict";
import { test } from "node:test";
import type { JournalEntry, SessionRepository, TrainingSession } from "../src/contracts";
import type { RecordingState, RecordingStore } from "../src/contracts/recording";
import type { RecordingSetup } from "../src/contracts/sessionStudio";
import { RecordingJournalSink } from "../src/application/RecordingJournalSink";
import { RecordingService } from "../src/application/RecordingService";
import { emptySessionStudio, parseSessionStudio, SessionStudioService } from "../src/application/SessionStudioService";
import { routeDistanceMeters } from "../src/domain/sessionRecommendations";
import { recordingToSessionMap } from "../src/domain/sessionStudio";
import { RecordingMapCache } from "../src/features/recording/RecordingMapCache";
import { setupManualRate, setupTarget } from "../src/features/recording/sessionSetupView";
import { parseRecordingState } from "../src/domain/recording";
import { serializeEntry } from "../src/domain/serialization";
import { GpxSourceAdapter } from "../src/infrastructure/GpxSourceAdapter";

const iso = "2026-12-14T10:00:00.000Z";
const gpx = `<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>
<trkpt lat="52.3500" lon="4.9000"><time>${iso}</time></trkpt><trkpt lat="52.3504" lon="4.9000"><time>2026-12-14T10:00:30.000Z</time></trkpt>
</trkseg><trkseg><trkpt lat="52.3610" lon="4.9000"><time>2026-12-14T10:10:00.000Z</time></trkpt><trkpt lat="52.3614" lon="4.9000"><time>2026-12-14T10:10:30.000Z</time></trkpt></trkseg></trk></gpx>`;

function manual(id: string, tags: string[], speedDistance: number): TrainingSession {
  return { id, schemaVersion: 1, kind: "session", sport: "run", provenance: "manual", title: id,
    startedAt: "2026-12-13T10:00:00.000Z", localDate: "2026-12-13", timeZone: "UTC", tags,
    revision: 1, notes: "", durationSeconds: 1800, distanceMeters: speedDistance, averagePowerWatts: null, averageHeartRateBpm: null };
}

function repository(entries: readonly JournalEntry[] = []) {
  const data = new Map(entries.map((entry) => [entry.id, entry]));
  return {
    async initialize() {}, async list() { return [...data.values()]; },
    async getById(id) { return data.get(id) ?? null; }, async save(entry) { data.set(entry.id, entry); },
  } satisfies SessionRepository;
}

function fixture(entries: readonly JournalEntry[] = []) {
  const repo = repository(entries);
  let state = emptySessionStudio();
  let count = 0;
  let positionReads = 0;
  let routingCalls = 0;
  const service = new SessionStudioService({ async load() { return state; }, async save(next, expected) {
    assert.equal(expected, state.revision); state = parseSessionStudio(next);
  } }, repo, { async getPlan() { return { schemaVersion: 1, revision: 1, parameters: [], workouts: [{ id: "plan-a", revision: 1,
    localDate: "2026-12-14", status: "scheduled", title: "Z2 ride", timeZone: "UTC",
    prescription: { blocks: [{ durationSeconds: 1800, watts: 180, parameter: null }, { durationSeconds: 1200, watts: 220, parameter: null }] } }] }; } },
  { async getState() { return { connectedAccount: null, googleAvailable: false, lastSyncedAt: null, reviews: [], sharing: false, sharingImports: false,
    items: [{ id: "plan-a", source: "plan", title: "Z2 ride", date: "2026-12-14", time: { kind: "day", date: "2026-12-14" } },
      { id: "import-run", source: "import", title: "Easy run 10 km", date: "2026-12-14", time: { kind: "timed", start: iso, end: "2026-12-14T10:55:00.000Z", timeZone: "UTC" } },
      { id: "custom-run", source: "custom", title: "Race prep", date: "2026-12-14", time: { kind: "day", date: "2026-12-14" },
        metadata: { sport: "run", effort: "z2", durationSeconds: 3300, distanceMeters: 9000, powerWatts: 0, heartRateBpm: 144, paceSecondsPerKm: 370, goal: "Half marathon", labels: ["race-prep"] } },
      { id: "other-day", source: "import", title: "Later", date: "2026-12-15", time: { kind: "day", date: "2026-12-15" } }] }; } },
  new GpxSourceAdapter(1), { available: true, async startCoordinate() { positionReads++; return { latitude: 52.35, longitude: 4.9 }; },
    async route(id, points, sport) {
      routingCalls++;
      assert.equal(sport, "run");
      return { id, coordinates: points, distanceMeters: points.slice(1).reduce((sum, point, index) => sum + routeDistanceMeters(points[index]!, point), 0), provider: "test router" };
    } }, { next: () => `studio-${++count}` }, { now: () => iso }, "UTC");
  return { service, repo, network: () => ({ positionReads, routingCalls }) };
}

test("today's plan and timed imports can prefill a session without changing either agenda source", async () => {
  const sample = fixture();
  const result = await sample.service.getSetup();
  assert.deepEqual(result.agenda.map(({ id, sport, durationSeconds, distanceMeters, targetWatts }) =>
    [id, sport, durationSeconds, distanceMeters, targetWatts]), [
    ["plan-a", "bike", 3000, null, 180], ["import-run", "run", 3300, 10000, null], ["custom-run", "run", 3300, 9000, 0],
  ]);
  assert.deepEqual(result.agenda[2], { id: "custom-run", title: "Race prep", plannedDate: "2026-12-14", sport: "run", durationSeconds: 3300,
    distanceMeters: 9000, targetWatts: 0, effort: "z2", targetHeartRateBpm: 144, targetPaceSecondsPerKm: 370, goal: "Half marathon", labels: ["race-prep"] });
  assert.deepEqual(sample.network(), { positionReads: 0, routingCalls: 0 });
});

test("time recommendations use recent matching personal effort or explicit pace, with no location access offline", async () => {
  const sample = fixture([manual("z2-first", ["Zone 2"], 5000), manual("z2-second", ["Z2"], 6000), manual("z3", ["z3"], 8000)]);
  const z2 = await sample.service.recommend({ sport: "run", effort: "z2", target: { kind: "time", value: 3600 } });
  assert.equal(z2.basis, "history"); assert.equal(z2.sampleCount, 2); assert.equal(z2.targetMeters, 11000);
  const z3 = await sample.service.recommend({ sport: "run", effort: "z3", target: { kind: "time", value: 3600 }, online: true });
  assert.equal(z3.basis, "needs-rate");
  assert.deepEqual(sample.network(), { positionReads: 0, routingCalls: 0 });
  const manualRate = await sample.service.recommend({ sport: "run", effort: "easy", target: { kind: "time", value: 1800 }, manualRate: 360 });
  assert.equal(manualRate.basis, "manual"); assert.equal(manualRate.targetMeters, 5000);
  const routed = await sample.service.recommend({ sport: "run", effort: "any", target: { kind: "distance", value: 5000 }, online: true });
  assert.ok(routed.routes.length > 0);
  assert.equal(routed.routes[0]?.origin, "online");
  assert.deepEqual(sample.network(), { positionReads: 1, routingCalls: 2 });
});

test("saved route reuse preserves recording gaps, deduplicates and keeps live and review fields independent", async () => {
  const sample = fixture();
  const entry = { ...manual("record-a", [], 88), schemaVersion: 3, provenance: "recorded", durationBasis: "active", startedAt: iso,
    localDate: "2026-12-14", endedAt: "2026-12-14T10:10:30.000Z", elapsedDurationSeconds: 630, durationSeconds: 60,
    source: { adapterVersion: "gps-route-1", mode: "outdoor", originalGpx: gpx, lapCount: 0, pointCount: 4 } } satisfies TrainingSession;
  await sample.repo.save(entry);
  const [route, retry] = await Promise.all([sample.service.saveRoute(entry.id), sample.service.saveRoute(entry.id)]);
  assert.equal(route.id, retry.id);
  assert.deepEqual(route.points.map(({ segment }) => segment), [0, 0, 1, 1]);
  assert.ok(route.distanceMeters > 80 && route.distanceMeters < 100);
  const before = await sample.service.getSetup();
  await sample.service.setFields("live", ["elapsed", "heartRate"]);
  await sample.service.setFields("review", ["distance", "laps"]);
  const after = await sample.service.getSetup();
  assert.notDeepEqual(before.liveFields, after.liveFields);
  assert.deepEqual(after.liveFields, ["elapsed", "heartRate"]);
  assert.deepEqual(after.reviewFields, ["distance", "laps"]);
  assert.equal((await sample.service.recommend({ sport: "run", effort: "any", target: { kind: "distance", value: 100 } })).routes[0]?.id, route.id);
  assert.deepEqual(sample.network(), { positionReads: 0, routingCalls: 0 });
});

test("recording setup survives a restart and keeps the planned route available for review and reuse", async () => {
  const sample = fixture();
  let persisted: RecordingState | null = null;
  let now = Date.parse(iso);
  const store: RecordingStore = {
    async read() { return persisted; }, async update(transform) { persisted = transform(persisted); return persisted; },
  };
  const sink = new RecordingJournalSink(sample.repo, "UTC");
  const open = () => new RecordingService(store, { now: () => now, timeZone: () => "UTC" }, { next: () => "test-studio" },
    { async start() {}, async stop() {} }, (state) => sink.save(state));
  const setup: RecordingSetup = { sport: "run", effort: "z2", workout: (await sample.service.getSetup()).agenda[1],
    route: { id: "route-a", name: "My loop", sport: "run", origin: "online", distanceMeters: 1000,
      points: [{ latitude: 52.35, longitude: 4.9, segment: 0 }, { latitude: 52.36, longitude: 4.9, segment: 0 }] } };
  await assert.rejects(open().start("indoor", setup), /outdoor route/);
  await open().start("outdoor", setup);
  assert.deepEqual(parseRecordingState(await open().get()).setup, setup);
  now += 120_000;
  const id = await open().finish();
  const saved = await sample.repo.getById(id);
  assert.ok(saved?.schemaVersion === 3);
  assert.equal(saved.sport, "run");
  assert.deepEqual(saved.tags, ["z2"]);
  assert.deepEqual(saved.studio?.route, setup.route);
  assert.equal(saved.studio?.workout?.id, "import-run");
  assert.ok(serializeEntry(saved).includes('"studio"'));
  const savedPlan = await sample.service.saveRoute(id, "My kept route", "planned");
  assert.deepEqual(savedPlan.points, setup.route?.points);
  assert.deepEqual(await sample.service.saveRoute(id, undefined, "planned"), savedPlan);
  assert.equal((await sample.service.getSetup()).routes.length, 1);
});

test("live map projects append-only position changes and skips unchanged recorder polls", () => {
  let calls = 0;
  const cache = new RecordingMapCache((state) => { calls++; return recordingToSessionMap(state); });
  const point = { latitude: 52.35, longitude: 4.9, timestamp: Date.parse(iso), accuracy: 15, segment: 0 };
  const first = cache.read({ id: "a", points: [point] });
  assert.equal(cache.read({ id: "a", points: [{ ...point }] }), first);
  assert.equal(calls, 1);
  const next = cache.read({ id: "a", points: [point, { ...point, latitude: 52.3501, timestamp: point.timestamp + 1000 }] });
  assert.equal(next.points.length, 2);
  cache.read({ id: "different-recording", points: [point] });
  assert.equal(calls, 3);
});

test("setup inputs preserve SI values and cannot submit an invalid or assumed personal pace", () => {
  assert.deepEqual(setupTarget("distance", "5,2"), { kind: "distance", value: 5200 });
  assert.deepEqual(setupTarget("time", "37"), { kind: "time", value: 2220 });
  assert.equal(setupTarget("none", "5"), undefined);
  assert.throws(() => setupTarget("time", "1441"), /24 hours/);
  assert.equal(setupManualRate("run", "5:45"), 345);
  assert.equal(setupManualRate("bike", "24,5"), 24.5);
  assert.equal(setupManualRate("bike", ""), undefined);
  assert.throws(() => setupManualRate("run", "5:60"), /minutes:seconds/);
});
