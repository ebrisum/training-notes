import assert from "node:assert/strict";
import { test } from "node:test";
import type { Observation } from "../src/contracts";
import { SessionMapReader } from "../src/features/session-map/SessionMapReader";
import { GpxSourceAdapter } from "../src/infrastructure/GpxSourceAdapter";
import { utf8ByteLength } from "../src/domain/data";
import { buildSessionMapRoute, nearestSessionMapPoint, projectSessionMap, projectSessionMapLayers, projectSessionTelemetry, SESSION_MAP_FIT, sessionMapDuration, sessionMapGeometry, sessionMapIndexAtTime, sessionMapViewport, sessionReviewMetrics, sessionRouteTelemetry } from "../src/domain/sessionMap";

const observation = (seconds: number, latitude = 52, longitude = 4, segment = 0): Observation => ({ instant: new Date(Date.parse("2026-12-14T10:00:00Z") + seconds * 1000).toISOString(), latitudeDegrees: latitude, longitudeDegrees: longitude, segment });

test("saved GPX reader feeds a read-only route with pause segments and no interpolated distance", () => {
  const content = '<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg><trkpt lat="52" lon="4"><time>2026-12-14T10:00:00Z</time></trkpt><trkpt lat="52.001" lon="4"><time>2026-12-14T10:00:10Z</time></trkpt></trkseg><trkseg><trkpt lat="53" lon="5"><time>2026-12-14T10:01:00Z</time></trkpt><trkpt lat="53.001" lon="5"><time>2026-12-14T10:01:10Z</time></trkpt></trkseg></trk></gpx>';
  const parsed = new GpxSourceAdapter().parse({ name: "saved.gpx", content, byteLength: utf8ByteLength(content) });
  const original = JSON.stringify(parsed);
  const route = buildSessionMapRoute(parsed.observations);
  assert.equal(route.points.length, 4); assert.equal(route.elapsedSeconds, 70);
  assert.ok(Math.abs(route.distanceMeters! - 222.39) < 1);
  assert.equal(route.points[2]!.gapBefore, true);
  assert.equal(sessionMapGeometry(route).data.geometry.coordinates.length, 2);
  assert.equal(projectSessionMap(route, 320, 320, 24).paths.length, 2);
  assert.equal(JSON.stringify(parsed), original);
});

test("GPS outage gaps within a segment break offline and native lines and distance equally", () => {
  const route = buildSessionMapRoute([observation(0), observation(10, 52.001), observation(101, 60), observation(111, 60.001)]);
  assert.equal(route.points[2]!.gapBefore, true);
  assert.ok(route.distanceMeters! < 230);
  assert.equal(projectSessionMap(route, 320, 320, 24).paths.length, 2);
  assert.equal(sessionMapGeometry(route).data.geometry.coordinates.length, 2);
});

test("empty and isolated-point routes preserve missing distance and do not fabricate a GPS edge", () => {
  const empty = buildSessionMapRoute([]);
  assert.equal(empty.distanceMeters, null); assert.equal(empty.points.length, 0);
  assert.deepEqual(projectSessionMap(empty, 320, 320, 24), { points: [], paths: [] });
  const single = buildSessionMapRoute([observation(0)]);
  assert.equal(single.distanceMeters, null);
  const bounds = sessionMapGeometry(single).bounds;
  assert.ok(bounds[0] < bounds[2]); assert.ok(bounds[1] < bounds[3]);
});

test("a manual session has an explicit no-GPS view without invoking any parser or native service", () => {
  const reader = new SessionMapReader({ parse: () => { throw new Error("Unexpected source read"); } });
  const route = reader.read({ schemaVersion: 1, kind: "session", provenance: "manual", id: "manual", title: "Indoor time", startedAt: "2026-12-14T10:00:00Z", localDate: "2026-12-14", timeZone: "UTC", revision: 1, notes: "", tags: [], sport: "bike", durationSeconds: 3600, distanceMeters: null, averagePowerWatts: null, averageHeartRateBpm: null });
  assert.deepEqual(route, { points: [], distanceMeters: null, elapsedSeconds: 0 });
});

test("timeline chooses actual timestamp evidence rather than uniform sample spacing", () => {
  const route = buildSessionMapRoute([observation(0), observation(1), observation(50), observation(100)]);
  assert.equal(sessionMapIndexAtTime(route, 0.5), 2);
  assert.equal(sessionMapIndexAtTime(route, -1), 0);
  assert.equal(sessionMapIndexAtTime(route, 2), 3);
  assert.equal(sessionMapDuration(route.points[2]!.elapsedSeconds), "0:00:50");
});

test("antimeridian routes fit a local viewport and geographic bounds without modifying source longitudes", () => {
  const route = buildSessionMapRoute([observation(0, 0, 179.9), observation(10, 0, -179.9)]);
  const geometry = sessionMapGeometry(route);
  assert.ok(geometry.bounds[2] - geometry.bounds[0] < 1);
  const projected = projectSessionMap(route, 320, 320, 24);
  assert.ok(projected.points.every(point => Number.isFinite(point.x) && Number.isFinite(point.y)));
  assert.equal(route.points[1]!.longitude, -179.9);
  assert.equal(nearestSessionMapPoint(route, -179.9, 0), 1);
});

test("viewport zoom and pan are bounded and fit remains a pure constant", () => {
  assert.deepEqual(sessionMapViewport(SESSION_MAP_FIT, 100, 1e9, -1e9, 320, 320), { zoom: 16, x: 5120, y: -5120 });
  assert.equal(sessionMapViewport(SESSION_MAP_FIT, 0.1, 0, 0, 320, 320).zoom, 1);
  assert.deepEqual(SESSION_MAP_FIT, { zoom: 1, x: 0, y: 0 });
  assert.throws(() => sessionMapViewport(SESSION_MAP_FIT, NaN, 0, 0, 320, 320));
});

test("large routes retain every original sample while only display geometry is downsampled", () => {
  const original = Array.from({ length: 5000 }, (_, index) => observation(index, 52 + index / 100_000));
  const route = buildSessionMapRoute(original);
  const projected = projectSessionMap(route, 320, 320, 24);
  assert.equal(route.points.length, 5000); assert.equal(projected.points.length, 5000);
  assert.ok(projected.paths[0]!.split(" ").length < 1300);
  assert.equal(sessionMapGeometry(route).data.geometry.coordinates[0]!.length, 5000);
});

test("invalid, reversed and excessive samples fail without modifying records", () => {
  for (const samples of [[observation(1), observation(0)], [{ ...observation(0), latitudeDegrees: NaN }], [{ ...observation(0), segment: -1 }], Array.from({ length: 20_001 }, () => observation(0))])
    assert.throws(() => buildSessionMapRoute(samples));
  assert.throws(() => projectSessionMap(buildSessionMapRoute([]), 0, 0, 24));
});

test("linked GPS telemetry uses real sample intervals and leaves paused or missing speed null", () => {
  const route = buildSessionMapRoute([observation(0), observation(10, 52.001), observation(100, 53, 4, 1), observation(120, 53.001, 4, 1)]);
  const before = JSON.stringify(route);
  const speeds = sessionRouteTelemetry(route, "speed");
  assert.equal(speeds[0], null); assert.equal(speeds[2], null);
  assert.ok(Math.abs(speeds[1]! - 40.03) < 0.1); assert.ok(Math.abs(speeds[3]! - 20.015) < 0.1);
  const distance = projectSessionTelemetry(route, "distance", 320, 160, 24);
  const speed = projectSessionTelemetry(route, "speed", 320, 160, 24);
  assert.equal(distance.paths.length, 2); assert.equal(speed.paths.length, 2);
  assert.equal(distance.points[2]!.x, speed.points[2]!.x);
  assert.equal(speed.points[2]!.y, null);
  assert.equal(JSON.stringify(route), before);
});

test("planned and actual overlays share a viewport without merging their independent evidence", () => {
  const actual = buildSessionMapRoute([observation(0), observation(10, 52.001)]);
  const planned = buildSessionMapRoute([observation(0), observation(10, 52.002)]);
  const before = JSON.stringify([actual, planned]);
  const layers = projectSessionMapLayers(actual, planned, 320, 320, 24);
  assert.deepEqual(layers.actual.points[0], layers.planned.points[0]);
  assert.equal(layers.actual.paths.length, 1); assert.equal(layers.planned.paths.length, 1);
  const preview = projectSessionMapLayers(buildSessionMapRoute([]), planned, 320, 320, 24);
  assert.equal(preview.actual.points.length, 0); assert.equal(preview.planned.points.length, 2);
  assert.equal(JSON.stringify([actual, planned]), before);
});

test("review metrics show explicit missing channels and retain actual manually supplied averages", () => {
  const entry = { schemaVersion: 1 as const, kind: "session" as const, provenance: "manual" as const, id: "manual", title: "Manual", startedAt: "2026-12-14T10:00:00Z", localDate: "2026-12-14", timeZone: "UTC", revision: 1, notes: "", tags: [], sport: "run" as const, durationSeconds: 600, distanceMeters: 2000, averagePowerWatts: 212, averageHeartRateBpm: 142 };
  const metrics = sessionReviewMetrics(entry, ["elapsed", "distance", "pace", "laps", "power", "heartRate", "cadence"]);
  assert.equal(metrics[2]!.value, "5:00 /km"); assert.equal(metrics[3]!.value, "Not stored");
  assert.equal(metrics[4]!.value, "212 W"); assert.equal(metrics[5]!.value, "142 bpm"); assert.equal(metrics[6]!.value, "Not stored");
  assert.equal(sessionReviewMetrics({ ...entry, distanceMeters: null }, ["pace"])[0]!.value, "Not available");
});
