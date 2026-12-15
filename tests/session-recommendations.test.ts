import assert from "node:assert/strict";
import { test } from "node:test";
import type { RouteCoordinate } from "../src/contracts/sessionStudio";
import { estimateRouteTarget, generateLoopWaypoints, rankRouteCandidates, routeDistanceMeters,
  type RoutedCandidate } from "../src/domain/sessionRecommendations";

// Synthetic geometry fixtures only; none are navigable road recommendations.
const start = { latitude: 52, longitude: 4 };
const square = [start, { latitude: 52.002, longitude: 4 }, { latitude: 52.002, longitude: 4.003 },
  { latitude: 52, longitude: 4.003 }, start];
const length = (points: readonly RouteCoordinate[]) => points.slice(1).reduce((sum, point, index) => sum + routeDistanceMeters(points[index]!, point), 0);
const candidate = (id: string, coordinates: RoutedCandidate["coordinates"] = square): RoutedCandidate =>
  ({ id, coordinates, distanceMeters: length(coordinates), provider: "synthetic-test-router" });

test("time targets need actual sport/effort history or an explicit personal rate", () => {
  assert.equal(estimateRouteTarget({ sport: "run", durationSeconds: 1800, history: [] }), null);
  const history = [
    { sport: "run" as const, effort: "easy" as const, durationSeconds: 1800, distanceMeters: 6000 },
    { sport: "run" as const, effort: "z3" as const, durationSeconds: 1800, distanceMeters: 9000 },
    { sport: "bike" as const, effort: "easy" as const, durationSeconds: 1800, distanceMeters: 15000 },
    { sport: "run" as const, effort: "easy" as const, durationSeconds: 1800, distanceMeters: 12000, synthetic: true },
    { sport: "run" as const, durationSeconds: 0, distanceMeters: 999999 },
    { sport: "run" as const, effort: "easy" as const, durationSeconds: 1800, distanceMeters: null },
  ];
  assert.deepEqual(estimateRouteTarget({ sport: "run", effort: "easy", durationSeconds: 900, history }),
    { distanceMeters: 3000, source: "history", sampleCount: 1 });
  assert.equal(estimateRouteTarget({ sport: "run", effort: "z2", durationSeconds: 900, history }), null);
  assert.deepEqual(estimateRouteTarget({ sport: "run", effort: "z2", durationSeconds: 900, manualRate: 300, history }),
    { distanceMeters: 3000, source: "manual", sampleCount: 0 });
  const cycling = estimateRouteTarget({ sport: "bike", durationSeconds: 1800, manualRate: 24, history: [] })!;
  assert.ok(Math.abs(cycling.distanceMeters - 12000) < 0.000001);
  assert.equal(cycling.source, "manual");
  assert.equal(cycling.sampleCount, 0);
});

test("explicit distance is exact and median history resists one extreme session without modifying input", () => {
  assert.deepEqual(estimateRouteTarget({ sport: "run", explicitDistanceMeters: 5123.5, history: [] }),
    { distanceMeters: 5123.5, source: "distance", sampleCount: 0 });
  const history = [6000, 100000, 6600].map(distanceMeters => ({ sport: "run" as const, distanceMeters, durationSeconds: 1800 }));
  const before = JSON.stringify(history);
  assert.deepEqual(estimateRouteTarget({ sport: "run", durationSeconds: 900, history }),
    { distanceMeters: 3300, source: "history", sampleCount: 3 });
  assert.equal(JSON.stringify(history), before);
  for (const manualRate of [0, -1, NaN, Infinity])
    assert.throws(() => estimateRouteTarget({ sport: "run", durationSeconds: 60, manualRate, history: [] }));
  assert.throws(() => estimateRouteTarget({ sport: "run", explicitDistanceMeters: 0, history: [] }));
  assert.throws(() => estimateRouteTarget({ sport: "bike", durationSeconds: Infinity, history: [] }));
});

test("geometric loop variants are deterministic closed distinct polygons, not fake routed roads", () => {
  const variants = generateLoopWaypoints(start, 5000, { seed: 42 });
  assert.deepEqual(variants, generateLoopWaypoints(start, 5000, { seed: 42 }));
  assert.notDeepEqual(variants, generateLoopWaypoints(start, 5000, { seed: 43 }));
  assert.equal(variants.length, 3);
  assert.equal(new Set(variants.map(v => JSON.stringify(v.waypoints[1]))).size, 3);
  for (const variant of variants) {
    assert.equal(variant.waypoints.length, 6);
    assert.deepEqual(variant.waypoints[0], start);
    assert.deepEqual(variant.waypoints.at(-1), start);
    assert.ok(Math.abs(length(variant.waypoints) - 5000) < 2);
  }
  assert.deepEqual(start, { latitude: 52, longitude: 4 });
  for (const origin of [{ latitude: 89.9, longitude: 179.99 }, { latitude: 0, longitude: 179.99 }]) {
    for (const variant of generateLoopWaypoints(origin, 10000))
      assert.ok(variant.waypoints.every(p => Number.isFinite(p.latitude) && Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180));
  }
  assert.throws(() => generateLoopWaypoints(start, 5000, { variants: 6 }));
  assert.throws(() => generateLoopWaypoints({ latitude: 91, longitude: 0 }, 5000));
  assert.throws(() => generateLoopWaypoints(start, 500001));
});

test("ranked routes consider target distance, snapped endpoints and deterministic tie order", () => {
  const exact = candidate("b");
  const closer = candidate("a");
  const mismatch = { ...candidate("farther"), distanceMeters: exact.distanceMeters + 100 };
  const input = [exact, mismatch, closer];
  const before = JSON.stringify(input);
  const ranked = rankRouteCandidates(input, { start, targetMeters: exact.distanceMeters });
  assert.deepEqual(ranked.map(route => route.id), ["a", "b", "farther"]);
  assert.equal(ranked[0]!.qualityScore, 100);
  assert.equal(ranked[0]!.endpointErrorMeters, 0);
  assert.equal(ranked[0]!.distanceErrorMeters, 0);
  assert.equal(JSON.stringify(input), before);
  const shifted = square.map(p => ({ latitude: p.latitude + 0.0001, longitude: p.longitude }));
  const shiftedCandidate = candidate("shifted", shifted);
  const result = rankRouteCandidates([shiftedCandidate], { start, targetMeters: shiftedCandidate.distanceMeters });
  assert.ok(result[0]!.endpointErrorMeters > 20);
  assert.ok(result[0]!.cost > 20);
  assert.equal(rankRouteCandidates([shiftedCandidate], { start, targetMeters: shiftedCandidate.distanceMeters, maxEndpointMeters: 5 }).length, 0);
  const oppositeSnaps = [{ latitude: start.latitude - 0.0007, longitude: start.longitude }, ...square.slice(1, -1),
    { latitude: start.latitude + 0.0007, longitude: start.longitude }];
  const open = candidate("opposite-snaps", oppositeSnaps);
  assert.equal(rankRouteCandidates([open], { start, targetMeters: open.distanceMeters }).length, 0);
});

test("hairpins and repeated out-and-back geometry lose quality to a clean closed route", () => {
  const outAndBack = [start, { latitude: 52.003, longitude: 4 }, start,
    { latitude: 51.997, longitude: 4 }, start];
  const clean = candidate("clean");
  const bad = candidate("out-and-back", outAndBack);
  const ranked = rankRouteCandidates([bad, clean], { start, targetMeters: clean.distanceMeters });
  const out = ranked.find(route => route.id === bad.id)!;
  assert.ok(out.sharpUTurns >= 1);
  assert.ok(out.overlapPairs > 0);
  assert.ok(out.qualityScore < 100);
  assert.equal(ranked[0]!.id, "clean");
});

test("gap-safe filtering never joins saved segments, outages, distant endpoints or corrupt geometry", () => {
  const valid = candidate("valid", square.map(point => ({ ...point, segment: 0 })));
  const candidates: RoutedCandidate[] = [valid,
    candidate("segments", square.map((point, i) => ({ ...point, segment: i < 2 ? 0 : 1 }))),
    candidate("gap", square.map((point, i) => ({ ...point, gapBefore: i === 2 }))),
    candidate("long-edge", [start, { latitude: 53, longitude: 4 }, start]),
    candidate("open-end", square.slice(0, -1)),
    { ...candidate("false-distance"), distanceMeters: 10000 },
    { ...candidate("nan"), coordinates: [start, { latitude: NaN, longitude: 4 }, start] },
    { ...candidate("bad-segment"), coordinates: square.map(point => ({ ...point, segment: -1 })) },
    { ...candidate("missing-segment"), coordinates: square.map((point, i) => i ? point : { ...point, segment: 0 }) },
    { ...candidate("too-short"), coordinates: [start, start, start], distanceMeters: 1 },
  ];
  assert.deepEqual(rankRouteCandidates(candidates, { start, targetMeters: valid.distanceMeters }).map(route => route.id), ["valid"]);
});

test("quality comparison is stable across resampling density and antimeridian geometry", () => {
  const dense = square.flatMap((p, i) => i === square.length - 1 ? [p] : Array.from({ length: 10 }, (_, j) => ({
    latitude: p.latitude + (square[i + 1]!.latitude - p.latitude) * j / 10,
    longitude: p.longitude + (square[i + 1]!.longitude - p.longitude) * j / 10,
  })));
  const ranked = rankRouteCandidates([candidate("sparse"), candidate("dense", dense)], { start, targetMeters: length(square) });
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0]!.qualityScore, ranked[1]!.qualityScore);
  const dateline = [{ latitude: 0, longitude: 179.999 }, { latitude: 0.001, longitude: 179.999 },
    { latitude: 0.001, longitude: -179.999 }, { latitude: 0, longitude: -179.999 }, { latitude: 0, longitude: 179.999 }];
  const crossing = candidate("dateline", dateline);
  assert.ok(crossing.distanceMeters < 1000);
  assert.equal(rankRouteCandidates([crossing], { start: dateline[0]!, targetMeters: crossing.distanceMeters }).length, 1);
});

test("candidate/history/point bounds reject unbounded work with no global effects", () => {
  assert.throws(() => estimateRouteTarget({ sport: "run", durationSeconds: 100, history: Array(5001).fill({}) }));
  assert.throws(() => rankRouteCandidates(Array(31).fill(candidate("a")), { start, targetMeters: 1000 }));
  assert.equal(rankRouteCandidates([{ ...candidate("large"), coordinates: Array(20001).fill(start) }], { start, targetMeters: 1000 }).length, 0);
  assert.throws(() => rankRouteCandidates([], { start, targetMeters: 1000, maxGapMeters: Infinity }));
  assert.throws(() => rankRouteCandidates([], { start, targetMeters: 1000, maxEndpointMeters: -1 }));
  assert.equal(rankRouteCandidates([candidate("a"), candidate("a")], { start, targetMeters: 1000 }).length, 1);
});
