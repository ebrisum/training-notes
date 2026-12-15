import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  DashboardPlacement,
  DashboardWidgetSize,
} from "../src/contracts/dashboardLayout";
import { dashboardGestureTarget } from "../src/domain/dashboardGestures";
import {
  previewDashboardPlacement,
  validateDashboardLayout,
} from "../src/domain/dashboardLayout";

const placement: DashboardPlacement = {
  id: "power",
  moduleId: "power",
  moduleVersion: 1,
  x: 1,
  y: 3,
  size: "medium",
};
const sizes: readonly DashboardWidgetSize[] = ["medium", "large", "extended"];
const target = (
  mode: "move" | "resize",
  dx: number,
  dy: number,
  item = placement,
  supported = sizes,
) => dashboardGestureTarget(item, mode, dx, dy, 100, 104, supported);

test("move uses grid pitches and symmetric midpoint dead zone", () => {
  for (const dx of [-50, 0, 50])
    assert.deepEqual(target("move", dx, 0), { x: 1, y: 3, size: "medium" });
  assert.deepEqual(target("move", 50.01, 52.01), {
    x: 2,
    y: 4,
    size: "medium",
  });
  assert.deepEqual(target("move", -50.01, -52.01), {
    x: 0,
    y: 2,
    size: "medium",
  });
  assert.deepEqual(target("move", 0, -156), { x: 1, y: 2, size: "medium" });
});

test("move clamps all edges with finite extreme deltas", () => {
  assert.deepEqual(target("move", Number.MAX_VALUE, Number.MAX_VALUE), {
    x: 2,
    y: 126,
    size: "medium",
  });
  assert.deepEqual(target("move", -Number.MAX_VALUE, -Number.MAX_VALUE), {
    x: 0,
    y: 0,
    size: "medium",
  });
  assert.deepEqual(
    dashboardGestureTarget(
      placement,
      "move",
      Number.MAX_VALUE,
      Number.MAX_VALUE,
      Number.MIN_VALUE,
      Number.MIN_VALUE,
      sizes,
    ),
    { x: 2, y: 126, size: "medium" },
  );
});

test("resize picks only supported dimensions, retains midpoint size and stable anchors", () => {
  assert.deepEqual(target("resize", 100, 0), { x: 1, y: 3, size: "medium" });
  assert.deepEqual(target("resize", 100.01, 0), { x: 0, y: 3, size: "large" });
  assert.deepEqual(target("resize", 200, 52), { x: 0, y: 3, size: "large" });
  assert.deepEqual(target("resize", 200, 52.01), {
    x: 0,
    y: 3,
    size: "extended",
  });
  assert.deepEqual(target("resize", 200, 1000, placement, ["medium"]), {
    x: 1,
    y: 3,
    size: "medium",
  });
});

test("resize keeps current size at exact ties and renderer ordering cannot affect targets", () => {
  const large: DashboardPlacement = { ...placement, x: 0, size: "large" };
  assert.deepEqual(target("resize", -100, 0, large), {
    x: 0,
    y: 3,
    size: "large",
  });
  for (const [dx, dy] of [
    [100, 52],
    [101, 53],
    [200, 0],
    [-200, -200],
  ]) {
    assert.deepEqual(
      target("resize", dx!, dy!),
      target("resize", dx!, dy!, placement, [...sizes].reverse()),
    );
  }
});

test("resize clamps anchor only when expansion would exceed grid bounds", () => {
  const bottom: DashboardPlacement = { ...placement, x: 2, y: 126 };
  assert.deepEqual(target("resize", 200, 104, bottom), {
    x: 0,
    y: 125,
    size: "extended",
  });
  const expanded: DashboardPlacement = {
    ...placement,
    x: 0,
    y: 125,
    size: "extended",
  };
  assert.deepEqual(target("resize", -200, -104, expanded), {
    x: 0,
    y: 125,
    size: "medium",
  });
});

test("scalar widgets switch only between their supported small and wide shapes", () => {
  const scalar: DashboardPlacement = {
    ...placement,
    moduleId: "power-heart-rate",
    x: 2,
    size: "small",
  };
  assert.deepEqual(target("resize", 99, 1000, scalar, ["small", "wide"]), {
    x: 2,
    y: 3,
    size: "small",
  });
  assert.deepEqual(target("resize", 101, 1000, scalar, ["small", "wide"]), {
    x: 0,
    y: 3,
    size: "wide",
  });
});

test("gesture targets feed existing preview reflow without mutating source placements", () => {
  const other: DashboardPlacement = {
    ...placement,
    id: "heart-rate",
    moduleId: "heart-rate",
    x: 0,
    y: 5,
  };
  const original = [placement, other];
  const preview = previewDashboardPlacement(
    original,
    placement.id,
    target("move", -100, 208),
  );
  assert.equal(preview.status, "ready");
  validateDashboardLayout(preview.placements);
  assert.equal(original[0]!.y, 3);
  assert.deepEqual(placement, {
    id: "power",
    moduleId: "power",
    moduleVersion: 1,
    x: 1,
    y: 3,
    size: "medium",
  });
});

test("invalid gesture input fails before generating an unsafe target", () => {
  for (const value of [NaN, Infinity, -Infinity]) {
    assert.throws(() => target("move", value, 0));
    assert.throws(() => target("resize", 0, value));
  }
  for (const pitch of [0, -1, NaN, Infinity])
    assert.throws(() =>
      dashboardGestureTarget(placement, "move", 0, 0, pitch, 104, sizes),
    );
  assert.throws(() => target("move", 0, 0, placement, []));
  assert.throws(() => target("resize", 0, 0, placement, ["large"]));
  assert.throws(() => target("resize", 0, 0, placement, ["medium", "medium"]));
  assert.throws(() => target("move", 0, 0, { ...placement, x: 4 }));
});
