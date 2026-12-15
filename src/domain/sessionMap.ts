import type { JournalEntry, Observation } from "../contracts";
import type { SessionField } from "../contracts/sessionStudio";
import { GPX_MAX_POINTS, normalizeObservation } from "./data";
import { RECORDING_LIMITS } from "./recording";

export interface SessionMapPoint {
  readonly latitude: number;
  readonly longitude: number;
  readonly timestamp: number;
  readonly segment: number;
  readonly gapBefore: boolean;
  readonly distanceMeters: number;
  readonly elapsedSeconds: number;
}
export interface SessionMapRoute {
  readonly points: readonly SessionMapPoint[];
  readonly distanceMeters: number | null;
  readonly elapsedSeconds: number;
}
export interface SessionMapProjection {
  readonly points: readonly { readonly x: number; readonly y: number }[];
  readonly paths: readonly string[];
}
export interface SessionMapViewport { readonly zoom: number; readonly x: number; readonly y: number }
export const SESSION_MAP_FIT: SessionMapViewport = { zoom: 1, x: 0, y: 0 };

function distance(a: SessionMapPoint, latitude: number, longitude: number): number {
  const radians = Math.PI / 180;
  const value = Math.sin((latitude - a.latitude) * radians / 2) ** 2 +
    Math.cos(a.latitude * radians) * Math.cos(latitude * radians) * Math.sin((longitude - a.longitude) * radians / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(Math.min(1, value)), Math.sqrt(Math.max(0, 1 - value)));
}

/** Read-only route calculation. Missing intervals never contribute interpolated distance. */
export function buildSessionMapRoute(observations: readonly Observation[]): SessionMapRoute {
  if (!Array.isArray(observations) || observations.length > GPX_MAX_POINTS) throw new Error("Session route exceeds its point limit");
  const points: SessionMapPoint[] = [];
  let cumulative = 0;
  let edges = 0;
  let start = 0;
  for (const raw of observations) {
    const observation = normalizeObservation(raw);
    if (!Number.isSafeInteger(observation.segment) || observation.segment < 0) throw new Error("Invalid session route segment");
    const timestamp = Date.parse(observation.instant);
    const previous = points.at(-1);
    if (previous && (timestamp <= previous.timestamp || observation.segment < previous.segment))
      throw new Error("Session route timestamps and segments must increase");
    if (!previous) start = timestamp;
    const gapBefore = !previous || observation.segment !== previous.segment || timestamp - previous.timestamp > RECORDING_LIMITS.maxGapMs;
    if (previous && !gapBefore) { cumulative += distance(previous, observation.latitudeDegrees, observation.longitudeDegrees); edges++; }
    points.push({ latitude: observation.latitudeDegrees, longitude: observation.longitudeDegrees,
      timestamp, segment: observation.segment, gapBefore, distanceMeters: cumulative, elapsedSeconds: (timestamp - start) / 1000 });
  }
  return { points, distanceMeters: edges ? cumulative : null, elapsedSeconds: points.at(-1)?.elapsedSeconds ?? 0 };
}

/** Local projection unwraps the antimeridian and never modifies the original coordinates. */
export function projectSessionMap(route: SessionMapRoute, width: number, height: number, padding: number): SessionMapProjection {
  if (![width, height, padding].every(Number.isFinite) || width <= padding * 2 || height <= padding * 2 || padding < 0)
    throw new Error("Invalid session map viewport");
  if (!route.points.length) return { points: [], paths: [] };
  const latitude = route.points[0]!.latitude * Math.PI / 180;
  let longitude = route.points[0]!.longitude;
  const coordinates = route.points.map(point => {
    let next = point.longitude;
    while (next - longitude > 180) next -= 360;
    while (next - longitude < -180) next += 360;
    longitude = next;
    return { x: next * Math.max(0.01, Math.cos(latitude)), y: -point.latitude };
  });
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const point of coordinates) { minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x); minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y); }
  const scale = Math.min((width - padding * 2) / Math.max(maxX - minX, 0.000001), (height - padding * 2) / Math.max(maxY - minY, 0.000001));
  const offsetX = (width - (maxX - minX) * scale) / 2;
  const offsetY = (height - (maxY - minY) * scale) / 2;
  const points = coordinates.map(point => ({ x: offsetX + (point.x - minX) * scale, y: offsetY + (point.y - minY) * scale }));
  const paths: string[] = [];
  let current: string[] = [];
  const stride = Math.max(1, Math.ceil(points.length / 1200));
  for (const [index, point] of points.entries()) {
    if (route.points[index]!.gapBefore) { if (current.length) paths.push(current.join(" ")); current = []; }
    if (index % stride === 0 || !current.length || index === points.length - 1 || route.points[index + 1]?.gapBefore)
      current.push(`${point.x.toFixed(2)},${point.y.toFixed(2)}`);
  }
  if (current.length) paths.push(current.join(" "));
  return { points, paths };
}

export function sessionMapIndexAtTime(route: SessionMapRoute, fraction: number): number {
  if (!Number.isFinite(fraction)) throw new Error("Invalid timeline selection");
  if (!route.points.length) return 0;
  const seconds = Math.max(0, Math.min(1, fraction)) * route.elapsedSeconds;
  let low = 0, high = route.points.length - 1;
  while (low < high) { const middle = Math.floor((low + high) / 2); if (route.points[middle]!.elapsedSeconds < seconds) low = middle + 1; else high = middle; }
  return low > 0 && seconds - route.points[low - 1]!.elapsedSeconds <= route.points[low]!.elapsedSeconds - seconds ? low - 1 : low;
}

export function sessionMapViewport(view: SessionMapViewport, zoom: number, x: number, y: number, width: number, height: number): SessionMapViewport {
  if (![view.zoom, zoom, x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) throw new Error("Invalid route map movement");
  const next = Math.max(1, Math.min(16, zoom));
  return { zoom: next, x: Math.max(-width * next, Math.min(width * next, x)), y: Math.max(-height * next, Math.min(height * next, y)) };
}

export function nearestSessionMapPoint(route: SessionMapRoute, longitude: number, latitude: number): number {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) throw new Error("Invalid route selection");
  let nearest = 0, best = Infinity;
  for (const [index, point] of route.points.entries()) {
    const longitudeDelta = (((point.longitude - longitude + 180) % 360 + 360) % 360) - 180;
    const squared = (point.latitude - latitude) ** 2 + (longitudeDelta * Math.cos(latitude * Math.PI / 180)) ** 2;
    if (squared < best) { best = squared; nearest = index; }
  }
  return nearest;
}

export function sessionMapDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return "–";
  const total = Math.floor(Math.max(0, seconds));
  return `${Math.floor(total / 3600)}:${String(Math.floor(total / 60) % 60).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** Native map geometry contains coordinates only, split at every saved pause or gap. */
export function sessionMapGeometry(route: SessionMapRoute) {
  if (!route.points.length) throw new Error("No route coordinates available");
  const lines: number[][][] = []; let line: number[][] = [];
  let longitude = route.points[0]!.longitude;
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
  for (const point of route.points) {
    let next = point.longitude;
    while (next - longitude > 180) next -= 360;
    while (next - longitude < -180) next += 360;
    longitude = next;
    if (point.gapBefore) { if (line.length > 1) lines.push(line); line = []; }
    line.push([next, point.latitude]);
    west = Math.min(west, next); east = Math.max(east, next); south = Math.min(south, point.latitude); north = Math.max(north, point.latitude);
  }
  if (line.length > 1) lines.push(line);
  if (west === east) { west -= 0.0001; east += 0.0001; }
  if (south === north) { south -= 0.0001; north += 0.0001; }
  return { data: { type: "Feature" as const, properties: {}, geometry: { type: "MultiLineString" as const, coordinates: lines } },
    bounds: [west, south, east, north] as [number, number, number, number] };
}

/** Fit both layers together without inventing timestamps or connecting the two routes. */
export function projectSessionMapLayers(route: SessionMapRoute, planned: SessionMapRoute | undefined, width: number, height: number, padding: number) {
  const points = [...route.points, ...(planned?.points.map((point, index) => index === 0 ? { ...point, gapBefore: true } : point) ?? [])];
  const projected = projectSessionMap({ points, distanceMeters: null, elapsedSeconds: 0 }, width, height, padding);
  const count = route.points.length ? 1 + route.points.slice(1).filter(point => point.gapBefore).length : 0;
  return { actual: { points: projected.points.slice(0, route.points.length), paths: projected.paths.slice(0, count) },
    planned: { points: projected.points.slice(route.points.length), paths: projected.paths.slice(count) } };
}

export type SessionTelemetryMetric = "distance" | "speed";
/** Only timestamped GPS evidence is transformed; no HR, power or synthetic timing is inferred. */
export function sessionRouteTelemetry(route: SessionMapRoute, metric: SessionTelemetryMetric): readonly (number | null)[] {
  return route.points.map((point, index) => {
    if (metric === "distance") return point.distanceMeters / 1000;
    const previous = route.points[index - 1];
    const seconds = previous ? (point.timestamp - previous.timestamp) / 1000 : 0;
    if (!previous || point.gapBefore || seconds <= 0) return null;
    return Math.max(0, point.distanceMeters - previous.distanceMeters) / seconds * 3.6;
  });
}

export function projectSessionTelemetry(route: SessionMapRoute, metric: SessionTelemetryMetric, width: number, height: number, padding: number) {
  if (![width, height, padding].every(Number.isFinite) || padding < 0 || width <= 2 * padding || height <= 2 * padding)
    throw new Error("Invalid telemetry viewport");
  const values = sessionRouteTelemetry(route, metric);
  let max = 0;
  for (const value of values) if (value !== null) max = Math.max(max, value);
  const range = max || 1;
  const points = route.points.map((point, index) => ({ x: padding + (route.elapsedSeconds ? point.elapsedSeconds / route.elapsedSeconds : 0) * (width - 2 * padding),
    y: values[index] === null ? null : height - padding - values[index]! / range * (height - 2 * padding), value: values[index] ?? null }));
  const paths: string[] = []; let current: string[] = [];
  for (const [index, point] of points.entries()) {
    if (route.points[index]!.gapBefore || point.y === null) { if (current.length) paths.push(current.join(" ")); current = []; }
    if (point.y !== null) current.push(`${point.x.toFixed(2)},${point.y.toFixed(2)}`);
  }
  if (current.length) paths.push(current.join(" "));
  return { points, paths, max, unit: metric === "distance" ? "km" : "km/h" };
}

/** Summary cards describe saved values, never pretend absent channels were recorded. */
export function sessionReviewMetrics(entry: JournalEntry, fields: readonly SessionField[]) {
  if (entry.kind !== "session") return [];
  const pace = entry.distanceMeters !== null && entry.distanceMeters > 0 ? entry.durationSeconds / (entry.distanceMeters / 1000) : null;
  const values: Record<SessionField, { label: string; value: string }> = {
    elapsed: { label: entry.schemaVersion === 3 ? "Saved active time" : "Saved duration", value: sessionMapDuration(entry.durationSeconds) },
    distance: { label: "Saved distance", value: entry.distanceMeters === null ? "Not available" : `${(entry.distanceMeters / 1000).toFixed(2)} km` },
    pace: { label: "Average saved pace", value: pace === null ? "Not available" : `${Math.floor(pace / 60)}:${String(Math.floor(pace % 60)).padStart(2, "0")} /km` },
    speed: { label: "Average saved speed", value: entry.distanceMeters === null || entry.durationSeconds <= 0 ? "Not available" : `${(entry.distanceMeters / entry.durationSeconds * 3.6).toFixed(1)} km/h` },
    laps: { label: "Laps marked", value: entry.schemaVersion === 3 ? String(entry.source.lapCount) : "Not stored" },
    power: { label: "Average saved power", value: entry.averagePowerWatts === null ? "Not stored" : `${entry.averagePowerWatts.toFixed(0)} W` },
    heartRate: { label: "Average saved heart rate", value: entry.averageHeartRateBpm === null ? "Not stored" : `${entry.averageHeartRateBpm.toFixed(0)} bpm` },
    cadence: { label: "Average saved cadence", value: entry.schemaVersion === 3 && entry.telemetry?.means.cadenceRpm !== undefined
      ? `${entry.telemetry.means.cadenceRpm.toFixed(0)} rpm` : "Not stored" },
  };
  return fields.map(field => ({ field, ...values[field] }));
}
