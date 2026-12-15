import test from "node:test";
import assert from "node:assert/strict";
import type { RecordedTrainingSession } from "../src/contracts";
import type { RecordingState, RecordingStore } from "../src/contracts/recording";
import type { SensorPacket } from "../src/contracts/sessionData";
import { RecordingService } from "../src/application/RecordingService";
import { RecordingJournalSink } from "../src/application/RecordingJournalSink";
import { parseRecordingState, reopenFinishedRecording } from "../src/domain/recording";
import { validateEntry } from "../src/domain";
import { validateRecordedTimeline } from "../src/domain/serialization";
import { activeToElapsedSeconds, buildSessionStreams, dataQualityLine, downsample, pauseIntervals, recordedChannels, streamGaps } from "../src/domain/sessionStreams";
import { buildSessionMapRoute } from "../src/domain/sessionMap";
import { clockSeconds, decoupling, devicesLine, lapRows, normalizedPower, planComparison, rpeFromTags, sessionMoments, sportLine, summaryValues, withRpe } from "../src/domain/sessionSummary";

const T0 = Date.parse("2026-12-14T09:00:00.000Z");
const packet = (offsetMs: number, readings: SensorPacket["readings"], deviceName = "Polar H10"): SensorPacket =>
  ({ timestamp: T0 + offsetMs, deviceId: "d1", deviceName, service: "180d", characteristic: "2a37", base64: "AA==", readings });

function recorded(overrides: Partial<RecordedTrainingSession> = {}): RecordedTrainingSession {
  return {
    schemaVersion: 3, provenance: "recorded", durationBasis: "active", kind: "session", id: "record-r1",
    title: "Outdoor ride", startedAt: new Date(T0).toISOString(), endedAt: new Date(T0 + 3_600_000).toISOString(),
    localDate: "2026-12-14", timeZone: "UTC", revision: 1, notes: "", tags: [], sport: "bike",
    durationSeconds: 3600, elapsedDurationSeconds: 3600, distanceMeters: null, averagePowerWatts: null, averageHeartRateBpm: null,
    source: { adapterVersion: "gps-route-1", mode: "indoor", pointCount: 0, lapCount: 0, originalGpx: null },
    ...overrides,
  };
}

test("streams keep the last value per second and leave gaps empty", () => {
  const streams = buildSessionStreams({ startMs: T0, endMs: T0 + 5000, packets: [
    packet(100, { heartRateBpm: 120 }), packet(900, { heartRateBpm: 125 }), packet(2500, { heartRateBpm: 130, powerWatts: 200 }),
  ] });
  assert.equal(streams.seconds, 5);
  assert.deepEqual(streams.channels.heart_rate, [125, null, 130, null, null]);
  assert.deepEqual(streams.channels.power, [null, null, 200, null, null]);
  assert.deepEqual(recordedChannels(streams), ["heart_rate", "power"]);
});

test("paused seconds never get values and are not gaps", () => {
  const timeline = { laps: [], events: [{ kind: "pause" as const, at: T0 + 2000, activeMs: 2000 }, { kind: "resume" as const, at: T0 + 4000, activeMs: 2000 }] };
  const packets = [0, 1000, 2000, 3000, 4000, 5000].map((ms) => packet(ms, { heartRateBpm: 100 + ms / 1000 }));
  const streams = buildSessionStreams({ startMs: T0, endMs: T0 + 6000, packets, timeline });
  assert.deepEqual(streams.active, [true, true, false, false, true, true]);
  assert.deepEqual(streams.channels.heart_rate, [100, 101, null, null, 104, 105]);
  assert.deepEqual(streamGaps(streams), []);
  assert.deepEqual(pauseIntervals(timeline, T0 + 6000), [[T0 + 2000, T0 + 4000]]);
  assert.equal(activeToElapsedSeconds(3000, T0, pauseIntervals(timeline, T0 + 6000)), 5);
});

test("gaps are listed by channel and summarised", () => {
  const packets = [0, 1000, 6000, 7000].map((ms) => packet(ms, { heartRateBpm: 120 }))
    .concat([0, 1000, 2000, 5000, 6000, 7000].map((ms) => packet(ms, { powerWatts: 150 })));
  const gaps = streamGaps(buildSessionStreams({ startMs: T0, endMs: T0 + 8000, packets }));
  assert.deepEqual(gaps.map((g) => [g.channel, g.start, g.seconds]), [["heart_rate", 2, 4], ["power", 3, 2]]);
  assert.equal(dataQualityLine(gaps), "2 short gaps: heart rate 4 s, power 2 s");
  assert.equal(dataQualityLine([]), "No gaps");
});

test("GPS route gives distance, position and speed when no speed sensor is present", () => {
  const route = buildSessionMapRoute([0, 1, 2].map((s) => ({ instant: new Date(T0 + s * 1000).toISOString(), latitudeDegrees: 52 + s * 0.0001, longitudeDegrees: 4, segment: 0 })));
  const streams = buildSessionStreams({ startMs: T0, endMs: T0 + 3000, packets: [], route });
  assert.equal(streams.channels.latitude?.[2], 52.0002);
  assert.ok((streams.channels.speed?.[1] ?? 0) > 39 && (streams.channels.speed?.[1] ?? 0) < 41);
  assert.equal(streams.channels.speed?.[0], null);
});

test("downsampling keeps empty buckets empty", () => {
  assert.deepEqual(downsample([1, 3, null, null, 5, 7], 3), [2, null, 6]);
});

test("summary values follow the profile order and show a dash when missing", () => {
  const packets = Array.from({ length: 1200 }, (_, s) => packet(s * 1000, { powerWatts: 200, heartRateBpm: s < 600 ? 140 : 150 }));
  const entry = recorded({ durationSeconds: 1200, elapsedDurationSeconds: 1200, endedAt: new Date(T0 + 1_200_000).toISOString() });
  const streams = buildSessionStreams({ startMs: T0, endMs: T0 + 1_200_000, packets });
  const values = summaryValues(entry, streams, ["duration", "avg_power", "max_heart_rate", "elevation_gain", "module:x", "decoupling", "normalized_power"]);
  assert.deepEqual(values.map((v) => [v.id, v.value, v.unit]), [
    ["duration", "0:20:00", ""], ["avg_power", "200", "W"], ["max_heart_rate", "150", "bpm"], ["elevation_gain", "—", ""], ["decoupling", "7.1", "%"], ["normalized_power", "200", "W"],
  ]);
  assert.equal(normalizedPower([100]), null);
  assert.ok(Math.abs((decoupling(streams) ?? 0) - 7.14) < 0.01);
});

test("laps come from the saved timeline and skip paused time", () => {
  const timeline = { laps: [600_000], events: [{ kind: "pause" as const, at: T0 + 300_000, activeMs: 300_000 }, { kind: "resume" as const, at: T0 + 360_000, activeMs: 300_000 }] };
  const entry = recorded({ timeline, durationSeconds: 1200, elapsedDurationSeconds: 1260, endedAt: new Date(T0 + 1_260_000).toISOString() });
  const packets = Array.from({ length: 1260 }, (_, s) => packet(s * 1000, { powerWatts: s < 660 ? 100 : 200 }));
  const streams = buildSessionStreams({ startMs: T0, endMs: T0 + 1_260_000, packets, timeline });
  const laps = lapRows(entry, streams);
  assert.deepEqual(laps.map((l) => [l.label, l.time, l.power]), [["Lap 1", "10:00", "100 W"], ["Lap 2", "10:00", "200 W"]]);
  assert.deepEqual(lapRows(recorded(), streams), []);
});

test("moments are rule based: hard start, drift and best five minutes", () => {
  const packets = Array.from({ length: 2400 }, (_, s) => packet(s * 1000, {
    powerWatts: s < 360 ? 260 : 190, heartRateBpm: s < 1200 ? 140 : 152,
  }));
  const streams = buildSessionStreams({ startMs: T0, endMs: T0 + 2_400_000, packets });
  const moments = sessionMoments(streams, "bike");
  assert.match(moments[0]!.text, /^Started \d+% above your average power for 6 minutes\.$/);
  assert.equal(moments[0]!.at, 0);
  assert.ok(moments.some((m) => m.text.startsWith("Heart rate drifts up at the same power")));
  assert.ok(moments.some((m) => m.text === "Best 5 minutes: 260 W."));
  assert.deepEqual(sessionMoments(null, "bike"), []);
});

test("RPE lives in a tag; sport line and devices read plainly", () => {
  assert.equal(rpeFromTags(["endurance", "rpe-6"]), 6);
  assert.deepEqual(withRpe(["rpe-4", "x"], 7), ["x", "rpe-7"]);
  assert.deepEqual(withRpe(["rpe-4"], null), []);
  assert.equal(sportLine(recorded()), "Cycling, indoor");
  assert.equal(sportLine(recorded({ studio: { sport: "run", activity: "walk", effort: "any" } as never, sport: "other" })), "Walking, indoor");
  assert.equal(devicesLine(["Polar H10", "Assioma", "Polar H10"], true), "Polar H10 · Assioma · phone GPS");
  assert.equal(clockSeconds(3725), "1:02:05");
});

test("plan comparison lists only planned values", () => {
  const studio = { sport: "bike", effort: "any", workout: { id: "p", title: "Easy spin", sport: "bike", plannedDate: "2026-12-14", durationSeconds: 3600, distanceMeters: null, targetWatts: 150 } } as never;
  const rows = planComparison(recorded({ studio }), null);
  assert.deepEqual(rows.map((r) => [r.label, r.planned, r.actual]), [["Duration", "1:00:00", "1:00:00"], ["Power", "150 W", "— W"]]);
});

test("recorded timeline validates and round-trips in the entry", () => {
  const timeline = { laps: [1000, 2000], events: [{ kind: "pause" as const, at: T0 + 5, activeMs: 5 }] };
  validateEntry(recorded({ timeline }));
  assert.throws(() => validateRecordedTimeline({ laps: [2000, 1000], events: [] }));
  assert.throws(() => validateRecordedTimeline({ laps: [], events: [{ kind: "stop", at: 1, activeMs: 0 }] }));
  assert.throws(() => validateEntry({ ...recorded(), timeline: { laps: [], events: [], extra: 1 } } as never));
});

class MemoryStore implements RecordingStore {
  state: RecordingState | null = null;
  async read() { return this.state ? parseRecordingState(this.state) : null; }
  async update(transform: (state: RecordingState | null) => RecordingState | null) {
    const next = transform(this.state ? parseRecordingState(this.state) : null);
    this.state = next ? parseRecordingState(next) : null;
    return this.state;
  }
}

test("Undo after Finish reopens the recording paused and removes the saved session", async () => {
  const store = new MemoryStore();
  let now = T0, n = 0;
  const discarded: [string, string][] = [];
  const service = new RecordingService(store, { now: () => now }, { next: () => `rec-${++n}` },
    { start: async () => undefined, stop: async () => undefined }, async (state) => `record-${state.id}`,
    async (entryId, reopened) => { discarded.push([entryId, reopened]); });
  await service.start("indoor");
  now += 60_000;
  await service.lap();
  now += 60_000;
  const id = await service.finish();
  const current = (): RecordingState | null => store.state;
  assert.equal(current(), null);
  await assert.rejects(service.undoFinish("record-other"));
  await service.undoFinish(id);
  assert.deepEqual(discarded, [["record-rec-1", "rec-2"]]);
  assert.equal(current()?.status, "paused");
  assert.equal(current()?.id, "rec-2");
  assert.equal(current()?.cutoff, null);
  assert.deepEqual(current()?.laps, [60_000]);
  assert.equal(current()?.events?.at(-1)?.kind, "pause");
  await assert.rejects(service.undoFinish(id), /no longer be undone/);
  now += 30_000;
  await service.resume();
  assert.equal(current()?.status, "recording");
});

test("reopening needs a finished recording and drops the off-day choice", () => {
  const finishing = parseRecordingState({ id: "a", mode: "indoor", status: "finishing", startedAt: T0, activeSince: null, activeMs: 1000,
    segment: 0, points: [], laps: [], cutoff: T0 + 1000, offDay: true });
  const reopened = reopenFinishedRecording(finishing, "b");
  assert.equal(reopened.offDay, undefined);
  assert.equal(reopened.events?.length, 1);
  assert.throws(() => reopenFinishedRecording(reopened, "c"));
});

test("the journal sink saves the timeline and Undo archives the saved record", async () => {
  const saved = new Map<string, RecordedTrainingSession>();
  const archived: string[] = [];
  const repository = {
    initialize: async () => undefined, list: async () => [...saved.values()],
    getById: async (id: string) => saved.get(id) ?? null,
    save: async (entry: RecordedTrainingSession) => { saved.set(entry.id, entry); },
    setArchived: async (id: string) => { archived.push(id); },
  };
  const sink = new RecordingJournalSink(repository as never, "UTC");
  const state = parseRecordingState({ id: "x", mode: "indoor", status: "finishing", startedAt: T0, activeSince: null, activeMs: 120_000,
    segment: 0, points: [], laps: [60_000], cutoff: T0 + 120_000, events: [{ kind: "pause", at: T0 + 120_000, activeMs: 120_000 }] });
  const id = await sink.save(state);
  validateEntry(saved.get(id)!);
  assert.deepEqual(saved.get(id)!.timeline, { laps: [60_000], events: [{ kind: "pause", at: T0 + 120_000, activeMs: 120_000 }] });
  await sink.discard(id, "y");
  assert.deepEqual(archived, [id]);
  await assert.rejects(sink.discard("record-missing", "z"));
});

test("recorded walks and swims save with their own sport (activity decides the journal sport)", async () => {
  const saved = new Map<string, RecordedTrainingSession>();
  const repository = { initialize: async () => undefined, list: async () => [], getById: async (id: string) => saved.get(id) ?? null,
    save: async (entry: RecordedTrainingSession) => { validateEntry(entry); saved.set(entry.id, entry); } };
  const sink = new RecordingJournalSink(repository as never, "UTC");
  for (const activity of ["walk", "swim", "strength", "ride"]) {
    const state = parseRecordingState({ id: activity, mode: "indoor", status: "finishing", startedAt: T0, activeSince: null, activeMs: 60_000,
      segment: 0, points: [], laps: [], cutoff: T0 + 60_000, setup: { sport: activity === "ride" ? "bike" : "run", effort: "any", activity } });
    const id = await sink.save(state);
    assert.equal(saved.get(id)!.sport, ({ walk: "other", swim: "swim", strength: "strength", ride: "bike" } as Record<string, string>)[activity]);
  }
  assert.throws(() => validateEntry(recorded({ sport: "swim", studio: { sport: "run", effort: "any", activity: "walk" } as never })));
});
