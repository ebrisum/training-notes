import assert from "node:assert/strict";
import test from "node:test";
import { MetricService } from "../src/application/MetricService";
import type { DataQueryResult, SessionSummary } from "../src/contracts";
import type {
  MetricCatalogSnapshot,
  MetricDefinition,
} from "../src/contracts/metrics";
import { builtInMetricDefinitions } from "../src/domain/metrics";

const power = { id: "native.session-power", version: 1 };
const heartRate = { id: "native.session-heart-rate", version: 1 };
const ratio = { id: "native.mean-paired-power-heart-rate", version: 1 };
const window = {
  fromLocalDate: "2026-12-01",
  toLocalDateExclusive: "2026-12-04",
};

function row(
  id: string,
  watts: number | null,
  bpm: number | null,
): SessionSummary {
  return {
    id,
    revision: 1,
    sport: "bike",
    localDate: "2026-12-02",
    startedAt: "2026-12-02T10:00:00.000Z",
    durationBasis: "reported",
    durationSeconds: 1800,
    distanceMeters: null,
    averagePowerWatts: watts,
    averageHeartRateBpm: bpm,
  };
}

function fixture(
  entries: readonly SessionSummary[],
  options: { truncated?: boolean; legacy?: boolean } = {},
) {
  const builtIns = builtInMetricDefinitions();
  let saved: MetricCatalogSnapshot = {
    revision: 0,
    definitions: options.legacy
      ? builtIns.filter((item) => item.schemaVersion === 1)
      : builtIns,
  };
  let reads = 0;
  const service = new MetricService(
    {
      async query(): Promise<DataQueryResult> {
        reads++;
        return {
          entries,
          inputRevision: "same-observations",
          truncated: options.truncated ?? false,
          coverage: "unknown",
        };
      },
    },
    {
      async load() {
        return saved;
      },
      async save(next) {
        saved = next;
      },
    },
    { now: () => "2026-12-03T08:00:00.000Z" },
    builtIns,
  );
  return { service, reads: () => reads };
}

test("one request shares evidence and joins paired samples by ID and revision instead of timestamp", async () => {
  const { service, reads } = fixture([
    row("d", 300, 0),
    row("b", 150, 100),
    row("c", null, 130),
    row("a", 220, 110),
    row("e", 100, null),
  ]);
  const [watts, bpm, mean] = await service.evaluateOutputs(
    [power, heartRate, ratio],
    window,
  );
  assert.equal(reads(), 1);
  assert.ok(watts && "points" in watts);
  assert.ok(bpm && "points" in bpm);
  assert.deepEqual(
    watts.points.map(({ sessionId, value }) => [sessionId, value]),
    [
      ["a", 220],
      ["b", 150],
      ["c", null],
      ["d", 300],
      ["e", 100],
    ],
  );
  assert.deepEqual(
    bpm.points.map(({ sessionId, value }) => [sessionId, value]),
    [
      ["a", 110],
      ["b", 100],
      ["c", 130],
      ["d", 0],
      ["e", null],
    ],
  );
  assert.ok(mean?.status === "ready" && "value" in mean);
  assert.equal(mean.unit, "W/bpm");
  assert.equal(mean.value, 1.75);
  assert.equal(mean.eligibleSampleCount, 2);
  assert.equal(mean.evaluatedSampleCount, 5);
  assert.deepEqual(
    mean.definitionClosure.map((ref) => ref.id),
    [ratio.id, heartRate.id, power.id],
  );
  assert.equal(watts.evaluatedAt, mean.evaluatedAt);
  assert.equal(bpm.inputRevision, mean.inputRevision);
  const reused = await service.evaluate(ratio, window);
  assert.ok(reused.status === "ready");
  assert.equal(reused.value, 1.75);
  const incompatible = await service.evaluate(power, window);
  assert.ok(incompatible.status === "invalid");
  assert.equal(incompatible.reason, "incompatible-grain");
  assert.equal(reads(), 2, "Scalar-only callers do not query series inputs");
});

test("distinct revisions are preserved and duplicate keys or incomplete snapshots fail closed", async () => {
  const session = row("same", 240, 120);
  const { service } = fixture([
    session,
    { ...session, revision: 2, averagePowerWatts: 180 },
  ]);
  const [series, mean] = await service.evaluateOutputs([power, ratio], window);
  assert.ok(series && "points" in series);
  assert.deepEqual(
    series.points.map(({ revision }) => revision),
    [1, 2],
  );
  assert.ok(mean?.status === "ready" && "value" in mean);
  assert.equal(mean.value, 1.75);

  const duplicated = await fixture([session, session]).service.evaluateOutputs(
    [power, ratio],
    window,
  );
  assert.ok(
    duplicated.every(
      (result) =>
        result.status === "invalid" && result.reason === "invalid-sample",
    ),
  );
  const truncated = await fixture([session], {
    truncated: true,
  }).service.evaluateOutputs([power, ratio], window);
  assert.ok(
    truncated.every(
      (result) =>
        result.status === "insufficient" && result.reason === "truncated-input",
    ),
  );
  const stale = await service.evaluateOutputs(
    [power, ratio],
    window,
    "different",
  );
  assert.ok(stale.every((result) => result.status === "stale"));
  const noPairs = await fixture([
    row("zero", 200, 0),
    row("missing", null, 100),
  ]).service.evaluate(ratio, window);
  assert.equal(noPairs.status, "missing");
  assert.equal(noPairs.eligibleSampleCount, 0);
});

test("legacy catalogs see additive built-ins and reject incompatible V2 dependency graphs atomically", async () => {
  const { service } = fixture([], { legacy: true });
  const initial = await service.list();
  assert.equal(initial.revision, 0);
  assert.ok(initial.definitions.some(({ ref }) => ref.id === ratio.id));
  const ref = { id: "draft.bad", version: 1 };
  const definition: MetricDefinition = {
    schemaVersion: 2,
    grain: "scalar",
    ref,
    label: "Incorrect paired ratio",
    origin: "draft",
    unit: "W/bpm",
    expression: { kind: "pairedMeanRatio", power: heartRate, heartRate: power },
  };
  await assert.rejects(
    () => service.install(0, [definition]),
    /requires session series in W and bpm/,
  );
  await assert.rejects(
    () =>
      service.install(0, [
        {
          schemaVersion: 1,
          ref,
          label: "Incorrect scalar read",
          origin: "manual",
          unit: "W",
          expression: { kind: "reference", ref: power },
        },
      ]),
    /requires scalar metrics/,
  );
  await assert.rejects(
    () =>
      service.install(0, [
        {
          ...definition,
          expression: { ...definition.expression, power: ref },
        },
      ]),
    /cycle/,
  );
  assert.deepEqual(await service.list(), initial);
});
