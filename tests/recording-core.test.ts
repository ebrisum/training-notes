import assert from "node:assert/strict";
import { test } from "node:test";
import { RecordingService } from "../src/application/RecordingService";
import type {
  RecordingPoint,
  RecordingState,
  RecordingStore,
} from "../src/contracts/recording";
import {
  appendRecordingPoints,
  parseRecordingState,
  pauseInterruptedRecording,
  recordingActiveMs,
  recordingDistanceMeters,
  recordingPointsContinuous,
  RECORDING_LIMITS,
} from "../src/domain/recording";

const initial: RecordingState = {
  id: "recording-1",
  mode: "outdoor",
  status: "recording",
  startedAt: 1000,
  activeSince: 1000,
  activeMs: 0,
  segment: 0,
  points: [],
  laps: [],
  cutoff: null,
};
const point = (
  timestamp: number,
  latitude = 52,
  longitude = 4,
): RecordingPoint => ({ timestamp, latitude, longitude, accuracy: 10 });
class MemoryStore implements RecordingStore {
  state: RecordingState | null = null;
  failClear = false;
  private pending: Promise<unknown> = Promise.resolve();
  async read() {
    await this.pending;
    return this.state ? parseRecordingState(this.state) : null;
  }
  update(
    transform: (state: RecordingState | null) => RecordingState | null,
  ): Promise<RecordingState | null> {
    const operation = this.pending.then(() => {
      const next = transform(
        this.state ? parseRecordingState(this.state) : null,
      );
      if (!next && this.failClear)
        throw new Error("Interrupted clearing transaction");
      this.state = next ? parseRecordingState(next) : null;
      return this.state ? parseRecordingState(this.state) : null;
    });
    this.pending = operation.catch(() => undefined);
    return operation;
  }
}
function harness() {
  const store = new MemoryStore();
  let now = 1000;
  let sequence = 0;
  let starts = 0;
  let stops = 0;
  let saveFailures = 0;
  let startFailure = false;
  let stopFailure = false;
  const saves: RecordingState[] = [];
  const location = {
    start: async () => {
      starts++;
      if (startFailure) throw new Error("Location denied");
    },
    stop: async () => {
      stops++;
      if (stopFailure) throw new Error("Location stop failed");
    },
  };
  const sink = async (state: RecordingState) => {
    saves.push(parseRecordingState(state));
    if (saveFailures-- > 0) throw new Error("Save interrupted");
    return `entry-${state.id}`;
  };
  const make = () =>
    new RecordingService(
      store,
      { now: () => now },
      { next: () => `recording-${++sequence}` },
      location,
      sink,
    );
  return {
    store,
    service: make(),
    make,
    saves,
    setNow: (value: number) => {
      now = value;
    },
    failSaves: (count: number) => {
      saveFailures = count;
    },
    failStart: (value: boolean) => {
      startFailure = value;
    },
    failStop: (value: boolean) => {
      stopFailure = value;
    },
    counts: () => ({ starts, stops }),
  };
}

test("timestamped batches filter bad accuracy, invalid coordinates, future/stale/duplicate points and sort deterministically", () => {
  const state = appendRecordingPoints(
    initial,
    [
      point(3000),
      point(2000),
      point(2000),
      point(999),
      point(4001),
      { ...point(2500), accuracy: 101 },
      point(2500, NaN),
      point(2500, 91),
    ],
    4000,
  );
  assert.deepEqual(
    state.points.map((item) => item.timestamp),
    [2000, 3000],
  );
  assert.equal(initial.points.length, 0);
  assert.equal(
    appendRecordingPoints(
      { ...state, status: "paused", activeSince: null },
      [point(4000)],
      4000,
    ).points.length,
    2,
  );
  assert.equal(
    appendRecordingPoints({ ...initial, mode: "indoor" }, [point(2000)], 2000)
      .points.length,
    0,
  );
});

test("distance never bridges pauses and missing distance is null", () => {
  assert.equal(recordingDistanceMeters(initial), null);
  const first = appendRecordingPoints(
    initial,
    [point(1000), point(2000, 52.001)],
    2000,
  );
  const resumed = { ...first, activeMs: 1000, activeSince: 5000, segment: 1 };
  const final = appendRecordingPoints(
    resumed,
    [point(3000, 60), point(5000, 60), point(6000, 60.001)],
    6000,
  );
  assert.deepEqual(
    final.points.map((item) => item.timestamp),
    [1000, 2000, 5000, 6000],
  );
  assert.ok(Math.abs(recordingDistanceMeters(final)! - 222.39) < 1);
  assert.equal(recordingDistanceMeters({ ...initial, mode: "indoor" }), null);
});

test("recording bounds reject oversized batches and atomically auto-pause at the point cap", () => {
  assert.throws(
    () =>
      appendRecordingPoints(
        initial,
        Array.from({ length: RECORDING_LIMITS.batch + 1 }, () => point(1000)),
        1000,
      ),
    /batch/,
  );
  const nearlyFull = {
    ...initial,
    points: Array.from({ length: RECORDING_LIMITS.points - 1 }, (_, index) => ({
      ...point(1000 + index),
      segment: 0,
    })),
  };
  const capped = appendRecordingPoints(
    nearlyFull,
    [point(20_000), point(21_000)],
    30_000,
  );
  assert.equal(capped.status, "paused");
  assert.equal(capped.activeSince, null);
  assert.equal(capped.points.length, RECORDING_LIMITS.points);
  assert.equal(capped.points.at(-1)!.timestamp, 20_000);
  assert.equal(capped.activeMs, 19_000);
  assert.equal(nearlyFull.points.length, RECORDING_LIMITS.points - 1);
  assert.deepEqual(parseRecordingState(capped), capped);
  const afterLap = appendRecordingPoints(
    { ...nearlyFull, laps: [25_000] },
    [point(20_000)],
    30_000,
  );
  assert.equal(afterLap.activeMs, 25_000);
  assert.deepEqual(parseRecordingState(afterLap), afterLap);
});

test("a recording paused at the point cap cannot resume but remains finishable", async () => {
  const h = harness();
  await h.service.start("outdoor");
  await h.store.update((state) =>
    appendRecordingPoints(
      {
        ...state!,
        points: Array.from(
          { length: RECORDING_LIMITS.points - 1 },
          (_, index) => ({ ...point(1000 + index), segment: 0 }),
        ),
      },
      [point(20_000)],
      20_000,
    ),
  );
  h.setNow(30_000);
  await assert.rejects(() => h.service.resume(), /point limit reached/);
  assert.equal((await h.service.get())!.status, "paused");
  await h.service.finish();
  assert.equal(h.saves[0]!.activeMs, 19_000);
});

test("GPS outages break distance and route continuity with the same bounded gap policy", () => {
  const state = appendRecordingPoints(
    initial,
    [
      point(1000),
      point(2000, 52.001),
      point(100_000, 60),
      point(101_000, 60.001),
    ],
    101_000,
  );
  assert.equal(
    recordingPointsContinuous(state.points[1]!, state.points[2]!),
    false,
  );
  assert.equal(
    recordingPointsContinuous(state.points[2]!, state.points[3]!),
    true,
  );
  assert.ok(Math.abs(recordingDistanceMeters(state)! - 222.39) < 1);
  assert.equal(
    recordingPointsContinuous(
      { ...point(1000), segment: 0 },
      { ...point(91_000), segment: 0 },
    ),
    true,
  );
  assert.equal(
    recordingPointsContinuous(
      { ...point(1000), segment: 0 },
      { ...point(91_001), segment: 0 },
    ),
    false,
  );
});

test("stored state validates lifecycle, chronology and missing-value semantics", () => {
  assert.deepEqual(parseRecordingState(initial), initial);
  for (const change of [
    { activeSince: null },
    { status: "paused" },
    { cutoff: 2000 },
    { mode: "other" },
    { activeMs: NaN },
    { points: [{ ...point(1000), segment: -1 }] },
    {
      points: [
        { ...point(1000), segment: 0 },
        { ...point(1000), segment: 0 },
      ],
    },
  ])
    assert.throws(() => parseRecordingState({ ...initial, ...change }));
  assert.throws(() => recordingActiveMs(initial, 999), /backwards/);
});

test("indoor lifecycle includes laps, excludes pauses and never starts GPS", async () => {
  const h = harness();
  await h.service.start("indoor");
  h.setNow(6000);
  await h.service.lap();
  await h.service.lap();
  await h.service.pause();
  h.setNow(16000);
  await h.service.resume();
  h.setNow(19000);
  const id = await h.service.finish();
  assert.equal(id, "entry-recording-1");
  assert.equal(h.saves[0]!.activeMs, 8000);
  assert.deepEqual(h.saves[0]!.laps, [5000]);
  assert.equal(h.saves[0]!.cutoff, 19000);
  assert.equal(await h.service.get(), null);
  assert.deepEqual(h.counts(), { starts: 0, stops: 0 });
});

test("outdoor pause/resume persists boundaries before late GPS callbacks", async () => {
  const h = harness();
  await h.service.start("outdoor");
  await h.store.update((state) =>
    appendRecordingPoints(state!, [point(2000)], 2000),
  );
  h.setNow(3000);
  await h.service.pause();
  await h.store.update((state) =>
    appendRecordingPoints(state!, [point(3500)], 4000),
  );
  h.setNow(5000);
  await h.service.resume();
  await h.store.update((state) =>
    appendRecordingPoints(state!, [point(4000), point(5000)], 6000),
  );
  assert.deepEqual(
    (await h.service.get())!.points.map((item) => [
      item.timestamp,
      item.segment,
    ]),
    [
      [2000, 0],
      [5000, 1],
    ],
  );
  assert.deepEqual(h.counts(), { starts: 2, stops: 1 });
});

test("failed location start leaves a recoverable paused state rather than pretending recording works", async () => {
  const h = harness();
  h.failStart(true);
  await assert.rejects(() => h.service.start("outdoor"), /Location denied/);
  assert.equal((await h.service.get())!.status, "paused");
  h.failStart(false);
  h.setNow(2000);
  await h.service.resume();
  assert.equal((await h.service.get())!.status, "recording");
});

test("permission preparation denial creates no blank recording and paused resume stays unchanged", async () => {
  const store = new MemoryStore();
  let now = 1000;
  let denied = true;
  let starts = 0;
  const service = new RecordingService(
    store,
    { now: () => now },
    { next: () => "prepared-recording" },
    {
      prepare: async () => {
        now += 10_000;
        if (denied) throw new Error("Permission denied");
      },
      start: async () => {
        starts++;
      },
      stop: async () => {},
    },
    async (state) => state.id,
  );
  await assert.rejects(() => service.start("outdoor"), /Permission denied/);
  assert.equal(await service.get(), null);
  assert.equal(starts, 0);
  denied = false;
  await service.start("outdoor");
  assert.equal((await service.get())!.startedAt, 21_000);
  now = 22_000;
  await service.pause();
  const paused = await service.get();
  denied = true;
  await assert.rejects(() => service.resume(), /Permission denied/);
  assert.deepEqual(await service.get(), paused);
  denied = false;
  await service.resume();
  assert.equal((await service.get())!.activeSince, 42_000);
  assert.equal((await service.get())!.activeMs, 1000);
});

test("finish retries after service restart freeze the same ID, cutoff, duration and samples", async () => {
  const h = harness();
  await h.service.start("outdoor");
  await h.store.update((state) =>
    appendRecordingPoints(state!, [point(2000)], 2000),
  );
  h.setNow(3000);
  h.failSaves(1);
  await assert.rejects(() => h.service.finish(), /Save interrupted/);
  const frozen = await h.service.get();
  assert.equal(frozen!.status, "finishing");
  await h.store.update((state) =>
    appendRecordingPoints(state!, [point(4000)], 4000),
  );
  h.setNow(9000);
  assert.equal(await h.make().finish(), "entry-recording-1");
  assert.deepEqual(h.saves[0], h.saves[1]);
  assert.equal(h.saves[1]!.cutoff, 3000);
  assert.equal(await h.service.get(), null);
});

test("sink success followed by interrupted clear remains safely retryable", async () => {
  const h = harness();
  await h.service.start("indoor");
  h.setNow(3000);
  h.store.failClear = true;
  await assert.rejects(() => h.service.finish(), /clearing/);
  assert.equal((await h.service.get())!.status, "finishing");
  h.store.failClear = false;
  h.setNow(10000);
  await h.service.finish();
  assert.deepEqual(h.saves[0], h.saves[1]);
});

test("native stop failure retains finishing snapshot without saving or resuming", async () => {
  const h = harness();
  await h.service.start("outdoor");
  h.setNow(3000);
  h.failStop(true);
  await assert.rejects(() => h.service.finish(), /stop failed/);
  assert.equal(h.saves.length, 0);
  assert.equal((await h.service.get())!.status, "finishing");
  await assert.rejects(() => h.service.resume(), /No paused/);
  h.failStop(false);
  h.setNow(9000);
  await h.service.finish();
  assert.equal(h.saves[0]!.cutoff, 3000);
});

test("serialized commands prevent duplicate starts and concurrent finish duplicates", async () => {
  const h = harness();
  const starts = await Promise.allSettled([
    h.service.start("indoor"),
    h.service.start("indoor"),
  ]);
  assert.equal(starts.filter((item) => item.status === "fulfilled").length, 1);
  h.setNow(3000);
  assert.deepEqual(
    await Promise.all([h.service.finish(), h.service.finish()]),
    ["entry-recording-1", "entry-recording-1"],
  );
  assert.equal(h.saves.length, 1);
});

test("returned and queued recording data cannot mutate durable state", async () => {
  const h = harness();
  await h.service.start("outdoor");
  await h.store.update((state) =>
    appendRecordingPoints(state!, [point(2000)], 2000),
  );
  const state = (await h.service.get())!;
  (state.points[0] as { latitude: number }).latitude = 1;
  (state.laps as number[]).push(50);
  assert.equal((await h.service.get())!.points[0]!.latitude, 52);
  assert.deepEqual((await h.service.get())!.laps, []);
});

test("restart reconciliation pauses stopped outdoor GPS at admitted evidence without counting the outage", async () => {
  const store = new MemoryStore();
  const points = appendRecordingPoints(
    initial,
    [point(2000), point(3000)],
    3000,
  ).points;
  store.state = {
    ...initial,
    activeMs: 2000,
    activeSince: 10_000,
    segment: 1,
    points,
    laps: [2500],
  };
  let starts = 0;
  const service = new RecordingService(
    store,
    { now: () => 1_000_000 },
    { next: () => "unused" },
    {
      isRunning: async () => false,
      start: async () => {
        starts++;
      },
      stop: async () => {},
    },
    async (state) => state.id,
  );
  const recovered = (await service.get())!;
  assert.equal(recovered.status, "paused");
  assert.equal(recovered.activeMs, 2500); // No samples in resumed segment: retain prior active/lap evidence only.
  assert.equal(recovered.activeSince, null);
  assert.deepEqual(recovered.points, points);
  assert.equal(starts, 0);
  assert.equal((await store.read())!.status, "paused");
  store.state = { ...initial, points, laps: [1500] };
  assert.equal((await service.get())!.activeMs, 2000); // Latest admitted sample at 3000, not wall clock.
});

test("GPS reconciliation serializes behind native start and never pauses an acknowledged running task", async () => {
  const store = new MemoryStore();
  let running = false;
  let release!: () => void;
  const starting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const service = new RecordingService(
    store,
    { now: () => 1000 },
    { next: () => "race-recording" },
    {
      start: async () => {
        await starting;
        running = true;
      },
      stop: async () => {},
      isRunning: async () => running,
    },
    async (state) => state.id,
  );
  const start = service.start("outdoor");
  const read = service.get();
  release();
  await start;
  assert.equal((await read)!.status, "recording");
});

test("recording pins the original timezone and rejects invalid persisted timezone values", async () => {
  const store = new MemoryStore();
  let zone = "Europe/Amsterdam";
  const service = new RecordingService(
    store,
    { now: () => 1000, timeZone: () => zone },
    { next: () => "zoned-recording" },
    { start: async () => {}, stop: async () => {} },
    async (state) => state.id,
  );
  await service.start("indoor");
  zone = "America/New_York";
  assert.equal((await service.get())!.timeZone, "Europe/Amsterdam");
  assert.deepEqual(parseRecordingState(initial), initial); // Earlier draft format remains readable.
  for (const timeZone of ["Not/AZone", "", undefined, 1])
    assert.throws(
      () => parseRecordingState({ ...initial, timeZone }),
      /timezone/,
    );
  const h = harness();
  await h.service.start("indoor");
  assert.equal((await h.service.get())!.timeZone, "UTC");
});

test("interruption helper is deterministic, preserves samples and does not count inactive intervals", () => {
  const state = appendRecordingPoints(
    initial,
    [point(2000), point(3000)],
    3000,
  );
  const paused = pauseInterruptedRecording(state);
  assert.equal(paused.activeMs, 2000);
  assert.equal(paused.status, "paused");
  assert.deepEqual(paused.points, state.points);
  assert.equal(pauseInterruptedRecording(paused), paused);
  assert.equal(
    pauseInterruptedRecording({
      ...initial,
      activeMs: 2000,
      activeSince: 10_000,
      segment: 1,
      points: state.points,
    }).activeMs,
    2000,
  );
});

test("pause and finish remain possible after backwards or invalid wall clocks without adding outage time", async () => {
  for (const brokenClock of [500, NaN]) {
    const h = harness();
    await h.service.start("outdoor");
    await h.store.update((state) =>
      appendRecordingPoints(state!, [point(2000), point(3000)], 3000),
    );
    h.setNow(brokenClock);
    await h.service.pause();
    assert.equal((await h.service.get())!.activeMs, 2000);
    assert.equal((await h.service.get())!.status, "paused");
    assert.equal(h.counts().stops, 1);
    await h.service.finish();
    assert.equal(h.saves[0]!.activeMs, 2000);
    assert.equal(h.saves[0]!.cutoff, 3000);
  }
  const h = harness();
  await h.service.start("outdoor");
  await h.store.update((state) =>
    appendRecordingPoints(state!, [point(2000)], 2000),
  );
  h.setNow(500);
  await h.service.finish();
  assert.equal(h.saves[0]!.activeMs, 1000);
  assert.equal(h.saves[0]!.cutoff, 2000);
});

test("off-day finish freezes the flag with cutoff and retains it across failed save and service restart", async () => {
  const h = harness(); await h.service.start("indoor"); h.setNow(3000); h.failSaves(1);
  await assert.rejects(() => h.service.finish({ offDay: true }), /Save interrupted/);
  const finishing = (await h.service.get())!;
  assert.equal(finishing.status, "finishing"); assert.equal(finishing.cutoff, 3000); assert.equal(finishing.offDay, true);
  h.setNow(10_000); await h.make().finish();
  assert.deepEqual(h.saves[0], h.saves[1]); assert.equal(h.saves[1]!.offDay, true);
});

test("finishing retries cannot replace the already reviewed wellness choice", async () => {
  for (const offDay of [undefined, false, true]) {
    const h = harness(); await h.service.start("indoor"); h.setNow(3000); h.failSaves(1);
    await assert.rejects(() => h.service.finish(offDay === undefined ? undefined : { offDay }), /Save interrupted/);
    h.setNow(4000); await h.service.finish({ offDay: !offDay });
    assert.equal(h.saves[1]!.offDay, offDay); assert.deepEqual(h.saves[0], h.saves[1]);
  }
});

test("older recording snapshots remain readable and off-day flag is valid only on a finishing draft", () => {
  assert.deepEqual(parseRecordingState(initial), initial);
  for (const offDay of [true, false, "true", null, undefined])
    assert.throws(() => parseRecordingState({ ...initial, offDay }), /off-day/);
  const finishing = { ...initial, status: "finishing", activeSince: null, cutoff: 1000 };
  assert.equal(parseRecordingState({ ...finishing, offDay: true }).offDay, true);
  assert.equal(parseRecordingState({ ...finishing, offDay: false }).offDay, false);
  assert.equal(parseRecordingState(finishing).offDay, undefined);
});
