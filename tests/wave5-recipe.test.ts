import assert from "node:assert/strict";
import { test } from "node:test";
import type { MetricDefinition } from "../src/contracts/metrics";
import type { RecipePackage } from "../src/contracts/recipe";
import { builtInMetricDefinitions } from "../src/domain/metrics";
import { parseRecipe, projectRecipe, RECIPE_LIMITS, RecipeValidationError, validateRecipe } from "../src/domain/recipe";

const native = builtInMetricDefinitions().filter(({ ref }) => [
  "native.session-power", "native.session-heart-rate", "native.mean-paired-power-heart-rate",
].includes(ref.id));
const privateRef = { id: "private-athlete-threshold", version: 3 };
const pairedRef = { id: "native.mean-paired-power-heart-rate", version: 1 };
const alignedScalar = {
  schemaVersion: 1, ref: privateRef, label: "Private cyclist label", origin: "manual", unit: "W/bpm",
  expression: { kind: "reference", ref: pairedRef },
} as const satisfies MetricDefinition;
const slot = { id: "private-plan-ftp", label: "Private FTP", unit: "W", minWatts: 150, maxWatts: 300 } as const;
const optionalRule = {
  id: "private-rule", label: "Private rule label", required: false, metricRef: privateRef,
  operator: "gte", unit: "W/bpm", threshold: 1.8, minRows: 2, slotId: slot.id, deltaWatts: 5,
} as const;

function sample(): RecipePackage {
  return {
    schemaVersion: 1, id: "shared-training", version: 1, title: "Private scheduled event", author: "Private athlete", license: "CC0-1.0",
    definitions: [...native, alignedScalar],
    placements: [
      { id: "own-power-widget", moduleId: "power", moduleVersion: 1, x: 0, y: 0, size: "medium" },
      { id: "own-aligned-widget", moduleId: "power-heart-rate", moduleVersion: 1, x: 2, y: 0, size: "small" },
    ],
    bindings: [{ moduleId: "power-heart-rate", moduleVersion: 1, metricRef: privateRef }],
    slots: [slot], rules: [optionalRule, { ...optionalRule, id: "required-rule", label: "Second rule", required: true }],
    workouts: [{ id: "my-actual-workout-id", label: "Private workout label", durationMinutes: 45, slotId: slot.id }],
    requiredCapabilities: ["threshold-rules-v1", "metrics-v2", "dashboard-v1"],
  };
}

function expectError(run: () => unknown, code: string, path: string): void {
  assert.throws(run, (error) => error instanceof RecipeValidationError && error.code === code && error.path === path);
}

test("portable recipe round trips a dashboard, exact recursive pinned closure and inactive templates", () => {
  const entry = validateRecipe(sample());
  assert.deepEqual(parseRecipe(new TextEncoder().encode(JSON.stringify(entry))), entry);
  assert.deepEqual(entry.rules.map(({ required }) => required), [false, true]);
  assert.deepEqual(entry.workouts?.map(({ durationMinutes }) => durationMinutes), [45]);
  assert.equal(entry.definitions.length, 4);
  assert.deepEqual(entry.bindings?.[0]?.metricRef, privateRef);
  const shuffled = { ...sample(), definitions: [...sample().definitions].reverse(), placements: [...sample().placements].reverse() };
  assert.equal(JSON.stringify(validateRecipe(shuffled)), JSON.stringify(entry));
});

test("projection exports selected declarative settings and replaces local names by default", () => {
  const unselected = builtInMetricDefinitions().find(({ ref }) => ref.id === "native.count-sessions")!;
  const source = {
    ...sample(), context: { fromLocalDate: "2026-11-29" }, notes: "an athlete's personal log",
    slots: [{ ...slot, currentWatts: 242 }],
    rules: [{ ...optionalRule, state: "active", throughLocalDate: "2026-12-31" }],
    definitions: [...sample().definitions, unselected],
  };
  const exported = projectRecipe(source);
  const text = JSON.stringify(exported);
  assert.doesNotMatch(text, /private|personal|2026|242|my-actual|own-power|count-sessions|active/i);
  assert.equal(exported.title, "Training recipe");
  assert.deepEqual(exported.rules[0]?.metricRef, { id: "metric-1", version: 3 });
  assert.deepEqual(exported.rules[0]?.metricRef, exported.bindings?.find(({ moduleId }) => moduleId === "power-heart-rate")?.metricRef);
  assert.equal(exported.rules[0]?.slotId, exported.workouts?.[0]?.slotId);
  assert.equal(projectRecipe(source, true).author, "Private athlete");
  assert.equal(projectRecipe(source, true).workouts?.[0]?.label, "Private workout label");
});

test("recipe rejects unknown fields, versions, duplicate keys, invalid UTF-8 and bounds", () => {
  expectError(() => validateRecipe({ ...sample(), context: {} }), "shape", "$.context");
  expectError(() => validateRecipe({ ...sample(), rules: [{ ...optionalRule, active: true }] }), "shape", "$.rules[0].active");
  expectError(() => validateRecipe({ ...sample(), schemaVersion: 2 }), "schema-version", "$.schemaVersion");
  expectError(() => validateRecipe({ ...sample(), requiredCapabilities: ["personal-history"] }), "capability", "$.requiredCapabilities[0]");
  expectError(() => parseRecipe('{"id":1,"\\u0069d":2}'), "duplicate-key", "$.id");
  expectError(() => parseRecipe(Uint8Array.from([0xc3, 0x28])), "utf8", "$");
  expectError(() => parseRecipe("€".repeat(RECIPE_LIMITS.bytes / 3 + 1)), "size", "$");
  assert.throws(() => parseRecipe("[".repeat(RECIPE_LIMITS.depth) + "0" + "]".repeat(RECIPE_LIMITS.depth)), { code: "limit" });
  assert.throws(() => parseRecipe("[" + "0,".repeat(RECIPE_LIMITS.items) + "0]"), { code: "limit" });
  expectError(() => validateRecipe({ ...sample(), rules: [{ ...optionalRule, deltaWatts: 101 }] }), "bounds", "$.rules[0].deltaWatts");
});

test("recipe rejects inaccessible or incompatible layout, references, units and executable metric forms", () => {
  const entry = sample();
  const forward = { ...alignedScalar, expression: { kind: "reference", ref: privateRef } };
  const spoofedNative = { ...native[0], label: "Misleading label" };
  expectError(() => validateRecipe({ ...entry, definitions: [...native, forward] }), "metric-catalog", "$.definitions");
  expectError(() => validateRecipe({ ...entry, definitions: [...native, { ...alignedScalar, expression: { kind: "sql" } }] }), "metric-catalog", "$.definitions");
  expectError(() => validateRecipe({ ...entry, definitions: [spoofedNative, ...entry.definitions.slice(1)] }), "native-metric", "$.definitions");
  expectError(() => validateRecipe({ ...entry, definitions: entry.definitions.slice(1) }), "metric-catalog", "$.definitions");
  expectError(() => validateRecipe({ ...entry, definitions: [...entry.definitions, entry.definitions[0]] }), "metric-catalog", "$.definitions");
  expectError(() => validateRecipe({ ...entry, definitions: [...entry.definitions, builtInMetricDefinitions()[0]] }), "unreachable", "$.definitions");
  expectError(() => validateRecipe({ ...entry, rules: [optionalRule, optionalRule] }), "duplicate-id", "$.rules[1].id");
  expectError(() => validateRecipe({ ...entry, rules: [{ ...optionalRule, unit: "W" }] }), "metric-type", "$.rules[0].metricRef");
  expectError(() => validateRecipe({ ...entry, placements: [{ ...entry.placements[0], size: "wide" }] }), "layout", "$.placements");
  expectError(() => validateRecipe({ ...entry, bindings: [{ ...entry.bindings?.[0], metricRef: native[0]?.ref }] }), "metric-type", "$.placements[1]");
});
