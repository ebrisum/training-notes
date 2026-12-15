import assert from "node:assert/strict";
import test from "node:test";
import { MetricService } from "../src/application/MetricService";
import { ThresholdRuleService } from "../src/application/ThresholdRuleService";
import type { SessionSummary } from "../src/contracts";
import type {
  MetricCatalogSnapshot,
  MetricResult,
} from "../src/contracts/metrics";
import type { ThresholdRuleInput } from "../src/contracts/thresholdRule";
import { builtInMetricDefinitions } from "../src/domain/metrics";

const ref = { id: "native.mean-power", version: 1 };
const context = {
  fromLocalDate: "2026-12-01",
  toLocalDateExclusive: "2026-12-04",
};
const now = "2026-12-04T08:00:00Z";
const rule: ThresholdRuleInput = {
  ref,
  context,
  operator: "gte",
  threshold: 200,
  unit: "W",
  minimumEligibleRows: 2,
};

function row(id: string, averagePowerWatts: number | null): SessionSummary {
  return {
    id,
    revision: 1,
    localDate: "2026-12-02",
    startedAt: "2026-12-02T08:00:00Z",
    sport: "bike",
    durationBasis: "reported",
    durationSeconds: 1200,
    distanceMeters: null,
    averagePowerWatts,
    averageHeartRateBpm: null,
  };
}

function metricFixture(): MetricService {
  let catalog: MetricCatalogSnapshot = {
    revision: 0,
    definitions: builtInMetricDefinitions(),
  };
  return new MetricService(
    {
      async query() {
        return {
          entries: [
            row("first", 190),
            row("second", 210),
            row("missing", null),
          ],
          inputRevision: "sessions-v1",
          truncated: false,
          coverage: "unknown",
        };
      },
    },
    {
      async load() {
        return catalog;
      },
      async save(next, expectedRevision) {
        assert.equal(catalog.revision, expectedRevision);
        catalog = next;
      },
    },
    { now: () => now },
  );
}

function ready(overrides: Partial<MetricResult> = {}): MetricResult {
  return {
    ref,
    context,
    unit: "W",
    origin: "native",
    definitionClosure: [ref],
    inputRevision: "sessions-v1",
    catalogRevision: 0,
    evaluatedAt: now,
    coverage: "unknown",
    eligibleSampleCount: 2,
    evaluatedSampleCount: 3,
    status: "ready",
    value: 200,
    ...overrides,
  } as MetricResult;
}

test("manual threshold reads a pinned metric version and reports contributing evidence", async () => {
  const metrics = metricFixture();
  await metrics.install(0, [
    {
      schemaVersion: 1,
      ref: { id: "custom.power", version: 1 },
      label: "Reported power",
      origin: "draft",
      unit: "W",
      expression: { kind: "reference", ref },
    },
  ]);
  const rules = new ThresholdRuleService(metrics);
  const pinned = { ...rule, ref: { id: "custom.power", version: 1 } };
  const first = await rules.evaluate(pinned);
  await metrics.install(1, [
    {
      schemaVersion: 1,
      ref: { id: "custom.power", version: 2 },
      label: "New definition",
      origin: "manual",
      unit: "W",
      expression: { kind: "constant", unit: "W", value: 400 },
    },
  ]);
  assert.deepEqual(await rules.evaluate(pinned), first);
  assert.equal(first.status, "match", first.reason);
  assert.equal(first.eligibleSampleCount, 2);
  assert.equal(first.evaluatedSampleCount, 3);
  if (first.status === "match") assert.equal(first.value, 200);
  assert.equal(
    (await rules.evaluate({ ...pinned, operator: "gt" })).status,
    "no-match",
  );
  assert.equal(
    (await rules.evaluate({ ...pinned, minimumEligibleRows: 3 })).reason,
    "minimum-evidence",
  );
});

test("non-ready, unavailable, stale or mismatched evidence cannot match", async () => {
  const readings = [
    [
      ready({ status: "missing", reason: "no-eligible-samples" }),
      "metric-missing",
    ],
    [
      ready({ status: "insufficient", reason: "truncated-input" }),
      "metric-insufficient",
    ],
    [
      ready({ status: "stale", reason: "input-revision-changed" }),
      "metric-stale",
    ],
    [
      ready({ status: "invalid", reason: "unknown-definition" }),
      "metric-invalid",
    ],
    [ready({ ref: { ...ref, version: 2 } }), "evidence-mismatch"],
    [ready({ context: { ...context, sport: "run" } }), "evidence-mismatch"],
    [ready({ unit: "bpm" }), "unit-mismatch"],
    [ready({ eligibleSampleCount: 4 }), "evidence-mismatch"],
    [ready({ inputRevision: null }), "evidence-mismatch"],
    [ready({ value: Number.POSITIVE_INFINITY }), "evidence-mismatch"],
  ] as const;
  for (const [result, reason] of readings) {
    const decision = await new ThresholdRuleService({
      async evaluate() {
        return result;
      },
    }).evaluate(rule);
    assert.equal(decision.reason, reason);
    assert.ok(
      decision.status === "insufficient" || decision.status === "invalid",
    );
    assert.equal("value" in decision, false);
  }
  const unavailable = new ThresholdRuleService({
    async evaluate() {
      throw new Error("Offline data source");
    },
  });
  assert.equal((await unavailable.evaluate(rule)).reason, "metric-unavailable");
});

test("threshold validates before reading and detaches the rule context from editable state", async () => {
  let reads = 0;
  const mutable = {
    ...rule,
    ref: { ...ref },
    context: { ...context, tags: ["z", "a", "z"] },
  };
  const reader = new ThresholdRuleService({
    async evaluate(requestRef, requestContext) {
      reads++;
      await Promise.resolve();
      assert.deepEqual(requestRef, ref);
      assert.deepEqual(requestContext.tags, ["a", "z"]);
      return ready({ context: requestContext });
    },
  });
  await assert.rejects(
    reader.evaluate({ ...mutable, threshold: Number.NaN }),
    /comparison/,
  );
  await assert.rejects(
    reader.evaluate({ ...mutable, minimumEligibleRows: 0 }),
    /minimum/,
  );
  assert.equal(reads, 0);
  const pending = reader.evaluate(mutable);
  mutable.context.tags.push("new");
  mutable.context.fromLocalDate = "2026-12-03";
  mutable.ref.version = 2;
  const decision = await pending;
  assert.equal(decision.status, "match");
  assert.deepEqual(decision.rule.context, { ...context, tags: ["a", "z"] });
  assert.deepEqual(decision.rule.ref, ref);
});
