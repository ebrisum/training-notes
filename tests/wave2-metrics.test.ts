import assert from "node:assert/strict";
import test from "node:test";
import { MetricService } from "../src/application/MetricService";
import type {
  DataQuery,
  DataQueryResult,
  DataReader,
  SessionSummary,
} from "../src/contracts";
import { RevisionConflictError } from "../src/contracts";
import type {
  DefinitionRef,
  MetricCatalogPort,
  MetricCatalogSnapshot,
  MetricDefinition,
  MetricExpression,
  MetricUnit,
} from "../src/contracts/metrics";
import {
  builtInMetricDefinitions,
  parseMetricCatalogSnapshot,
} from "../src/domain/metrics";

const ref = (id: string, version = 1): DefinitionRef => ({ id, version });
const reference = (id: string, version = 1): MetricExpression => ({
  kind: "reference",
  ref: ref(id, version),
});
const constant = (value: number, unit: MetricUnit = "W"): MetricExpression => ({
  kind: "constant",
  unit,
  value,
});
const definition = (
  id: string,
  expression: MetricExpression,
  unit: MetricUnit = "W",
  version = 1,
): MetricDefinition => ({
  schemaVersion: 1,
  ref: ref(id, version),
  label: id,
  origin: "manual",
  unit,
  expression,
});
const context = {
  fromLocalDate: "2026-12-01",
  toLocalDateExclusive: "2026-12-04",
  sport: "bike",
} as const;
const clock = { now: () => "2026-12-03T10:15:00Z" };

class MemoryCatalog implements MetricCatalogPort {
  saved = 0;
  private value: MetricCatalogSnapshot = {
    revision: 0,
    definitions: builtInMetricDefinitions(),
  };
  async load(): Promise<MetricCatalogSnapshot> {
    return structuredClone(this.value);
  }
  async save(snapshot: MetricCatalogSnapshot, expected: number): Promise<void> {
    if (this.value.revision !== expected) throw new RevisionConflictError();
    this.value = structuredClone(snapshot);
    this.saved++;
  }
}

function row(
  id: string,
  power: number | null,
  distance: number | null,
  heartRate: number | null,
): SessionSummary {
  return {
    id,
    revision: 1,
    sport: "bike",
    localDate: "2026-12-02",
    startedAt: "2026-12-02T10:00:00.000Z",
    durationBasis: "reported",
    durationSeconds: 1800,
    distanceMeters: distance,
    averagePowerWatts: power,
    averageHeartRateBpm: heartRate,
  };
}

function harness(entries: readonly SessionSummary[] = []) {
  const catalog = new MemoryCatalog();
  const queries: DataQuery[] = [];
  let response: DataQueryResult = {
    entries,
    inputRevision: "session-r1",
    truncated: false,
    coverage: "unknown",
  };
  const reader: DataReader = {
    async query(query) {
      queries.push(query);
      return response;
    },
  };
  return {
    metrics: new MetricService(reader, catalog, clock),
    catalog,
    queries,
    input(change: Partial<DataQueryResult>) {
      response = { ...response, ...change };
    },
  };
}

test("native, manual, imported and draft definitions share grammar and scalar evaluation", async () => {
  const { metrics, queries } = harness([
    row("a", 150, 6000, 120),
    row("b", null, null, 130),
    row("c", 250, 10000, null),
  ]);
  const mean = { kind: "reduce", operation: "meanPower" } as const;
  await metrics.install(0, [
    definition("manual.power", mean),
    { ...definition("draft.power", mean), origin: "draft" },
    { ...definition("imported.power", mean), origin: "imported" },
  ]);
  for (const id of [
    "native.mean-power",
    "manual.power",
    "draft.power",
    "imported.power",
  ]) {
    const result = await metrics.evaluate(ref(id), {
      ...context,
      tags: ["outdoor", "easy", "outdoor"],
    });
    assert.equal(result.status, "ready");
    if (result.status !== "ready") throw new Error("Expected a ready metric");
    assert.equal(result.value, 200);
    assert.equal(result.unit, "W");
    assert.equal(result.origin, id.split(".")[0]);
    assert.equal(result.eligibleSampleCount, 2);
    assert.equal(result.evaluatedSampleCount, 3);
    assert.equal(result.coverage, "unknown");
    assert.equal(result.inputRevision, "session-r1");
    assert.equal(result.catalogRevision, 1);
    assert.equal(result.evaluatedAt, clock.now());
    assert.deepEqual(result.definitionClosure, [ref(id)]);
  }
  assert.deepEqual(
    queries,
    Array.from({ length: 4 }, () => ({
      ...context,
      tags: ["easy", "outdoor"],
      limit: 500,
    })),
  );
  const distance = await metrics.evaluate(ref("native.sum-distance"), context);
  assert.equal(distance.status === "ready" && distance.value, 16000);
  assert.equal(distance.eligibleSampleCount, 2);
  const heartRate = await metrics.evaluate(
    ref("native.mean-heart-rate"),
    context,
  );
  assert.equal(heartRate.status === "ready" && heartRate.value, 125);
});

test("pinned expressions reuse a single input snapshot and retain prior dependency versions", async () => {
  const { metrics, queries } = harness([row("a", 200, null, null)]);
  await metrics.install(0, [
    definition("manual.target", constant(100)),
    definition("manual.delta", {
      kind: "subtract",
      left: reference("native.mean-power"),
      right: reference("manual.target"),
    }),
    definition(
      "manual.ratio",
      {
        kind: "divide",
        left: {
          kind: "add",
          left: reference("manual.delta"),
          right: reference("manual.target"),
        },
        right: reference("manual.target"),
      },
      "ratio",
    ),
  ]);
  await metrics.install(1, [
    definition("manual.target", constant(400), "W", 2),
  ]);
  const result = await metrics.evaluate(ref("manual.ratio"), context);
  assert.equal(result.status === "ready" && result.value, 2);
  assert.deepEqual(result.definitionClosure, [
    ref("manual.delta"),
    ref("manual.ratio"),
    ref("manual.target"),
    ref("native.mean-power"),
  ]);
  assert.equal(queries.length, 1);
  const latest = await metrics.evaluate(ref("manual.target", 2), context);
  assert.equal(latest.status === "ready" && latest.value, 400);
  await assert.rejects(
    () => metrics.install(2, [definition("manual.target", constant(800))]),
    /already exists/,
  );
  const original = await metrics.evaluate(ref("manual.target"), context);
  assert.equal(original.status === "ready" && original.value, 100);
});

test("empty, truncated, stale and invalid inputs have explicit statuses without invented scalars", async () => {
  const { metrics, input, queries } = harness();
  const emptyCount = await metrics.evaluate(
    ref("native.count-sessions"),
    context,
  );
  assert.equal(emptyCount.status === "ready" && emptyCount.value, 0);
  assert.equal(emptyCount.coverage, "unknown");
  const missing = await metrics.evaluate(ref("native.sum-distance"), context);
  assert.equal(missing.status, "missing");
  assert.equal("value" in missing, false);
  input({ entries: [row("null", null, null, null)] });
  assert.equal(
    (await metrics.evaluate(ref("native.mean-power"), context)).status,
    "missing",
  );
  input({ entries: [row("data", 0, 0, 100)], truncated: true });
  const truncated = await metrics.evaluate(ref("native.mean-power"), context);
  assert.equal(truncated.status, "insufficient");
  assert.equal("value" in truncated, false);
  input({ truncated: false, inputRevision: "session-r2" });
  const zero = await metrics.evaluate(ref("native.mean-power"), context);
  assert.equal(zero.status === "ready" && zero.value, 0);
  const stale = await metrics.evaluate(
    ref("native.mean-power"),
    context,
    "session-r1",
  );
  assert.equal(stale.status, "stale");
  assert.equal(stale.inputRevision, "session-r2");
  assert.equal("value" in stale, false);
  input({ entries: [row("bad", Number.POSITIVE_INFINITY, 10, 100)] });
  const bad = await metrics.evaluate(ref("native.mean-power"), context);
  assert.equal(bad.status === "invalid" && bad.reason, "invalid-sample");
  const reads = queries.length;
  const unknown = await metrics.evaluate(ref("native.mean-power", 99), context);
  assert.equal(
    unknown.status === "invalid" && unknown.reason,
    "unknown-definition",
  );
  assert.equal(queries.length, reads);
  await assert.rejects(
    () =>
      metrics.evaluate(ref("native.mean-power"), {
        ...context,
        toLocalDateExclusive: context.fromLocalDate,
      }),
    /date range/,
  );
  assert.equal(queries.length, reads);
});

test("arithmetic reports divide-by-zero and range overflow, while finite means remain representable", async () => {
  const { metrics } = harness([
    row("a", Number.MAX_VALUE, Number.MAX_VALUE, null),
    row("b", Number.MAX_VALUE, Number.MAX_VALUE, null),
  ]);
  await metrics.install(0, [
    definition(
      "manual.zero",
      { kind: "divide", left: constant(200), right: constant(0) },
      "ratio",
    ),
    definition("manual.overflow", {
      kind: "add",
      left: constant(Number.MAX_VALUE),
      right: constant(Number.MAX_VALUE),
    }),
  ]);
  const zero = await metrics.evaluate(ref("manual.zero"), context);
  assert.equal(zero.status === "invalid" && zero.reason, "division-by-zero");
  const overflow = await metrics.evaluate(ref("manual.overflow"), context);
  assert.equal(
    overflow.status === "invalid" && overflow.reason,
    "non-finite-value",
  );
  const sumOverflow = await metrics.evaluate(
    ref("native.sum-distance"),
    context,
  );
  assert.equal(
    sumOverflow.status === "invalid" && sumOverflow.reason,
    "non-finite-value",
  );
  const power = await metrics.evaluate(ref("native.mean-power"), context);
  assert.equal(power.status === "ready" && power.value, Number.MAX_VALUE);
});

test("invalid origins, dimensions, references, shapes and excessive graphs never reach persistence", async () => {
  const { catalog, metrics } = harness();
  const original = await metrics.list();
  const tooDeep = Array.from({ length: 9 }).reduce<MetricExpression>(
    (expression) => ({ kind: "add", left: expression, right: constant(1) }),
    constant(1),
  );
  const branching = (depth: number): MetricExpression =>
    depth === 1
      ? constant(1)
      : {
          kind: "add",
          left: branching(depth - 1),
          right: branching(depth - 1),
        };
  const tooManyDependencies = Array.from({ length: 65 }, (_, index) =>
    definition(
      `manual.chain-${index}`,
      index ? reference(`manual.chain-${index - 1}`) : constant(1),
    ),
  );
  const rejected: readonly [readonly unknown[], RegExp][] = [
    [[{ ...definition("manual.x", constant(1)), origin: "remote" }], /origin/],
    [
      [{ ...definition("manual.x", constant(1)), schemaVersion: 2 }],
      /schema version/,
    ],
    [[{ ...definition("manual.x", constant(1)), unknown: 1 }], /fields/],
    [[definition("manual.x", constant(Number.NaN))], /finite/],
    [
      [
        definition("manual.x", {
          kind: "add",
          left: constant(1),
          right: constant(1, "m"),
        }),
      ],
      /matching units/,
    ],
    [[definition("manual.x", constant(1, "m"))], /declared metric unit/i],
    [
      [definition("manual.x", reference("native.mean-power", 999))],
      /unknown metric definition/i,
    ],
    [
      [
        definition("manual.x", reference("manual.y")),
        definition("manual.y", reference("manual.x")),
      ],
      /cycle/,
    ],
    [[definition("manual.x", tooDeep)], /depth limit/],
    [[definition("manual.x", branching(6))], /node or depth limit/],
    [tooManyDependencies, /closure/],
  ];
  for (const [inputs, reason] of rejected) {
    await assert.rejects(
      () => metrics.install(0, inputs as readonly MetricDefinition[]),
      reason,
    );
  }
  assert.deepEqual(await metrics.list(), original);
  assert.equal(catalog.saved, 0);
  assert.throws(
    () => parseMetricCatalogSnapshot({ ...original, revision: Number.NaN }),
    /revision/,
  );
});

test("concurrent catalog edits cannot silently merge against a stale expected revision", async () => {
  const { metrics, catalog } = harness();
  const [first, second] = await Promise.allSettled([
    metrics.install(0, [definition("manual.first", constant(1))]),
    metrics.install(0, [definition("manual.second", constant(2))]),
  ]);
  const rejected = [first, second].filter(
    (result) => result.status === "rejected",
  );
  assert.equal(rejected.length, 1);
  assert.ok(rejected[0]?.reason instanceof RevisionConflictError);
  assert.equal(catalog.saved, 1);
  assert.equal((await metrics.list()).revision, 1);
});
