import assert from "node:assert/strict";
import test from "node:test";
import type {
  DashboardPlacement,
  DashboardWidgetSize,
} from "../src/contracts/dashboardLayout";
import {
  DASHBOARD_MAX_ROWS,
  dashboardReadingOrder,
  dashboardWidgetDimensions,
  previewDashboardPlacement,
  validateDashboardLayout,
} from "../src/domain/dashboardLayout";

function widget(
  id: string,
  x: number,
  y: number,
  size: DashboardWidgetSize = "small",
): DashboardPlacement {
  return { id, moduleId: `module-${id}`, moduleVersion: 1, x, y, size };
}

test("validates the exact widget dimensions, four columns and bounded rows", () => {
  assert.deepEqual(
    (["small", "medium", "wide", "large", "extended"] as const).map(
      dashboardWidgetDimensions,
    ),
    [
      { width: 2, height: 1 },
      { width: 2, height: 2 },
      { width: 4, height: 1 },
      { width: 4, height: 2 },
      { width: 4, height: 3 },
    ],
  );
  validateDashboardLayout([
    widget("right", 2, 0),
    widget("bottom", 0, DASHBOARD_MAX_ROWS - 3, "extended"),
  ]);
  for (const placement of [
    widget("too-wide", 1, 0, "wide"),
    widget("too-tall", 0, DASHBOARD_MAX_ROWS - 2, "extended"),
    widget("negative", -1, 0),
    widget("fractional", 1.5, 0),
  ]) {
    assert.throws(() => validateDashboardLayout([placement]), /dashboard/i);
  }
  assert.throws(
    () =>
      validateDashboardLayout([{ ...widget("unsafe", 0, 0), size: "other" }]),
    /widget size/,
  );
});

test("rejects overlap, duplicate placements, duplicate modules and extra fields", () => {
  const a = widget("a", 0, 0, "medium");
  const b = widget("b", 0, 2);
  assert.throws(() => validateDashboardLayout([a, { ...b, y: 1 }]), /overlap/);
  assert.throws(
    () => validateDashboardLayout([a, { ...b, id: a.id }]),
    /Duplicate/,
  );
  assert.doesNotThrow(() =>
    validateDashboardLayout([a, { ...b, moduleId: a.moduleId }]),
  );
  assert.throws(
    () => validateDashboardLayout([{ ...a, unrecognized: true }]),
    /fields/,
  );
});

test("resize gives the target priority and reflows only collisions in prior reading order", () => {
  const original = Object.freeze(
    [
      widget("d", 0, 2, "medium"),
      widget("c", 2, 1),
      widget("a", 0, 8),
      widget("f", 2, 5),
      widget("b", 0, 1),
      widget("e", 0, 0),
    ].map((placement) => Object.freeze(placement)),
  );
  const untouched = original.map((placement) => ({ ...placement }));
  const expected = [
    widget("d", 2, 3, "medium"),
    widget("c", 0, 3),
    widget("a", 0, 1, "large"),
    widget("f", 2, 5),
    widget("b", 2, 0),
    widget("e", 0, 0),
  ];
  const action = { x: 0, y: 1, size: "large" } as const;
  const preview = previewDashboardPlacement(original, "a", action);
  assert.deepEqual(preview, { status: "ready", placements: expected });
  assert.deepEqual(previewDashboardPlacement(original, "a", action), preview);
  assert.deepEqual(original, untouched);
  validateDashboardLayout(preview.placements);
  assert.deepEqual(
    dashboardReadingOrder(preview.placements).map((placement) => placement.id),
    ["e", "b", "a", "c", "d", "f"],
  );
});

test("moving without collision leaves deliberate gaps and rejects invalid targets", () => {
  const original = [widget("a", 0, 0), widget("b", 2, 3)];
  const target = { x: 1, y: 7, size: "small" } as const;
  assert.deepEqual(previewDashboardPlacement(original, "a", target), {
    status: "ready",
    placements: [widget("a", 1, 7), original[1]],
  });
  assert.throws(
    () => previewDashboardPlacement(original, "missing", target),
    /not found/,
  );
  assert.throws(
    () => previewDashboardPlacement(original, "a", { ...target, x: 3 }),
    /outside/,
  );
});

test("an infeasible resize returns the original layout without partial reflow", () => {
  const full = Array.from({ length: DASHBOARD_MAX_ROWS * 2 }, (_, index) =>
    widget(`widget-${index}`, (index % 2) * 2, Math.floor(index / 2)),
  );
  const preview = previewDashboardPlacement(full, "widget-0", {
    x: 0,
    y: 0,
    size: "medium",
  });
  assert.equal(preview.status, "no-space");
  assert.strictEqual(preview.placements, full);
  assert.equal(full[0]?.size, "small");
  validateDashboardLayout(full);
});
