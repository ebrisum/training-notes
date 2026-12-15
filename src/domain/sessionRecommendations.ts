import type { RouteCoordinate, RouteEffort, RouteSport, RoutedCandidate } from "../contracts/sessionStudio";
export type { RoutedCandidate } from "../contracts/sessionStudio";

/** Resource/geometry guards, not athlete performance defaults or route safety guarantees. */
export const ROUTE_RECOMMENDATION_LIMITS = {
  history: 5000, candidates: 30, points: 20000, samples: 4000,
  distanceMeters: 500000, durationSeconds: 86400,
  endpointMeters: 100, gapMeters: 2000,
} as const;

export interface RouteHistorySample {
  readonly sport: RouteSport;
  readonly effort?: RouteEffort;
  readonly durationSeconds: number;
  readonly distanceMeters: number | null;
  readonly synthetic?: boolean;
}
export interface RouteTargetInput {
  readonly sport: RouteSport;
  readonly effort?: RouteEffort;
  readonly durationSeconds?: number;
  readonly explicitDistanceMeters?: number;
  /** Running seconds/km; cycling km/h. An explicit personal override. */
  readonly manualRate?: number;
  /** Caller selects a relevant recent window and comparable duration basis. */
  readonly history: readonly RouteHistorySample[];
}
export interface RouteTargetEstimate {
  readonly distanceMeters: number;
  readonly source: "distance" | "history" | "manual";
  readonly sampleCount: number;
}
export interface LoopWaypointVariant {
  readonly id: string;
  /** Geometric hints only: these have not been checked against roads/access. */
  readonly waypoints: readonly RouteCoordinate[];
}
export interface RankedRouteCandidate extends RoutedCandidate {
  readonly geometryDistanceMeters: number;
  readonly endpointErrorMeters: number;
  readonly distanceErrorMeters: number;
  readonly sharpUTurns: number;
  readonly overlapPairs: number;
  /** Geometry heuristic only, never a traffic/access/surface safety rating. */
  readonly qualityScore: number;
  readonly cost: number;
}
export interface RouteRankingOptions {
  readonly start: RouteCoordinate;
  readonly targetMeters: number;
  readonly maxEndpointMeters?: number;
  readonly maxGapMeters?: number;
}

const radians = Math.PI / 180;
const earthRadius = 6371000;
const validPositive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
const validCoordinate = (p: RouteCoordinate): boolean => !!p && Number.isFinite(p.latitude) &&
  Number.isFinite(p.longitude) && Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180;
const longitudeDelta = (n: number): number => ((n + 540) % 360 + 360) % 360 - 180;
function requireCoordinate(p: RouteCoordinate): void {
  if (!validCoordinate(p)) throw new Error("Invalid route coordinate");
}
function requireTarget(n: number): void {
  if (!validPositive(n) || n > ROUTE_RECOMMENDATION_LIMITS.distanceMeters) throw new Error("Invalid route target distance");
}
function requireSport(sport: RouteSport, effort?: RouteEffort): void {
  if (sport !== "run" && sport !== "bike") throw new Error("Unsupported route sport");
  if (effort !== undefined && !["any", "easy", "z2", "z3"].includes(effort)) throw new Error("Unsupported route effort");
}

export function routeDistanceMeters(a: RouteCoordinate, b: RouteCoordinate): number {
  requireCoordinate(a); requireCoordinate(b);
  const v = Math.sin((b.latitude - a.latitude) * radians / 2) ** 2 +
    Math.cos(a.latitude * radians) * Math.cos(b.latitude * radians) * Math.sin(longitudeDelta(b.longitude - a.longitude) * radians / 2) ** 2;
  return earthRadius * 2 * Math.atan2(Math.sqrt(Math.min(1, v)), Math.sqrt(Math.max(0, 1 - v)));
}

/** Median individual session speed avoids a single corrupt/extreme workout dominating.
 * Unknown/synthetic history and unmatched efforts never supply an assumed pace. */
export function estimateRouteTarget(input: RouteTargetInput): RouteTargetEstimate | null {
  requireSport(input.sport, input.effort);
  if (input.explicitDistanceMeters !== undefined) {
    requireTarget(input.explicitDistanceMeters);
    return { distanceMeters: input.explicitDistanceMeters, source: "distance", sampleCount: 0 };
  }
  if (!validPositive(input.durationSeconds) || input.durationSeconds > ROUTE_RECOMMENDATION_LIMITS.durationSeconds)
    throw new Error("A positive route duration no longer than one day is required");
  if (!Array.isArray(input.history) || input.history.length > ROUTE_RECOMMENDATION_LIMITS.history) throw new Error("Route history exceeds its limit");
  let speed: number;
  let source: "manual" | "history";
  let sampleCount = 0;
  if (input.manualRate !== undefined) {
    if (!validPositive(input.manualRate)) throw new Error("A positive personal pace or speed is required");
    speed = input.sport === "run" ? 1000 / input.manualRate : input.manualRate / 3.6;
    source = "manual";
  } else {
    const speeds = input.history.filter(sample => sample && sample.synthetic !== true && sample.sport === input.sport &&
      (!input.effort || input.effort === "any" || sample.effort === input.effort) &&
      validPositive(sample.durationSeconds) && sample.durationSeconds <= ROUTE_RECOMMENDATION_LIMITS.durationSeconds &&
      validPositive(sample.distanceMeters) && sample.distanceMeters <= ROUTE_RECOMMENDATION_LIMITS.distanceMeters)
      .map(sample => sample.distanceMeters! / sample.durationSeconds).sort((a, b) => a - b);
    if (!speeds.length) return null;
    sampleCount = speeds.length;
    const middle = Math.floor(speeds.length / 2);
    speed = speeds.length % 2 ? speeds[middle]! : (speeds[middle - 1]! + speeds[middle]!) / 2;
    source = "history";
  }
  const distanceMeters = speed * input.durationSeconds;
  requireTarget(distanceMeters);
  return { distanceMeters, source, sampleCount };
}

function offset(start: RouteCoordinate, meters: number, bearing: number): RouteCoordinate {
  const latitude = start.latitude * radians, longitude = start.longitude * radians;
  const angle = meters / earthRadius;
  const nextLat = Math.asin(Math.max(-1, Math.min(1, Math.sin(latitude) * Math.cos(angle) + Math.cos(latitude) * Math.sin(angle) * Math.cos(bearing))));
  const nextLon = longitude + Math.atan2(Math.sin(bearing) * Math.sin(angle) * Math.cos(latitude), Math.cos(angle) - Math.sin(latitude) * Math.sin(nextLat));
  return { latitude: nextLat / radians, longitude: longitudeDelta(nextLon / radians) };
}

/** Closed regular polygon variants. A routing adapter must resolve these hints;
 * never present the straight edges as a navigable generated route. */
export function generateLoopWaypoints(start: RouteCoordinate, targetMeters: number,
  options: { readonly variants?: number; readonly seed?: number } = {}): readonly LoopWaypointVariant[] {
  requireCoordinate(start); requireTarget(targetMeters);
  const variants = options.variants ?? 3, seed = options.seed ?? 1;
  if (!Number.isInteger(variants) || variants < 1 || variants > 5 || !Number.isSafeInteger(seed)) throw new Error("Invalid loop variant options");
  const count = 5;
  const radius = targetMeters / (2 * count * Math.sin(Math.PI / count));
  // Integer hash gives reproducible bearings without clock/random/global state.
  let hash = seed >>> 0;
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  const base = (hash >>> 0) / 0x100000000 * 2 * Math.PI;
  return Array.from({ length: variants }, (_, variant) => {
    const bearing = base + variant * 2 * Math.PI / variants;
    const center = offset(start, radius, bearing);
    // Initial reverse bearing from centre is important near poles/antimeridian.
    const reverse = bearingBetween(center, start);
    const direction = variant % 2 ? -1 : 1;
    const waypoints: RouteCoordinate[] = [{ ...start }];
    for (let i = 1; i < count; i++) waypoints.push(offset(center, radius, reverse + direction * i * 2 * Math.PI / count));
    waypoints.push({ ...start });
    return { id: `loop-${seed}-${variant + 1}`, waypoints };
  });
}

function bearingBetween(a: RouteCoordinate, b: RouteCoordinate): number {
  const lat1 = a.latitude * radians, lat2 = b.latitude * radians;
  const delta = longitudeDelta(b.longitude - a.longitude) * radians;
  return Math.atan2(Math.sin(delta) * Math.cos(lat2), Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(delta));
}

/** Even-distance sampling bounds quality work and makes dense/sparse equivalent
 * geometries comparable. Interpolation never crosses a gap: ranker rejects gaps first. */
function sampleGeometry(points: readonly RouteCoordinate[], total: number): RouteCoordinate[] {
  const spacing = Math.max(30, total / (ROUTE_RECOMMENDATION_LIMITS.samples - 1));
  const sampled: RouteCoordinate[] = [points[0]!];
  let covered = 0, next = spacing;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!, length = routeDistanceMeters(a, b);
    while (length > 0 && next <= covered + length && sampled.length < ROUTE_RECOMMENDATION_LIMITS.samples - 1) {
      const fraction = (next - covered) / length;
      sampled.push({ latitude: a.latitude + (b.latitude - a.latitude) * fraction,
        longitude: longitudeDelta(a.longitude + longitudeDelta(b.longitude - a.longitude) * fraction) });
      next += spacing;
    }
    covered += length;
  }
  sampled.push(points[points.length - 1]!);
  return sampled;
}

function geometryQuality(points: readonly RouteCoordinate[], total: number) {
  const sampled = sampleGeometry(points, total);
  let sharpUTurns = 0, overlapPairs = 0;
  for (let i = 1; i < sampled.length - 1; i++) {
    if (routeDistanceMeters(sampled[i - 1]!, sampled[i]!) < 1 || routeDistanceMeters(sampled[i]!, sampled[i + 1]!) < 1) continue;
    const turn = Math.abs(longitudeDelta((bearingBetween(sampled[i]!, sampled[i + 1]!) - bearingBetween(sampled[i - 1]!, sampled[i]!)) / radians));
    if (turn >= 145) sharpUTurns++;
  }
  // Bounded spatial buckets, avoiding the prototype's quadratic pair scan.
  const origin = sampled[0]!, cos = Math.max(0.000001, Math.cos(origin.latitude * radians));
  const buckets = new Map<string, number[]>();
  for (let i = 2; i < sampled.length - 2; i++) {
    const point = sampled[i]!;
    const x = Math.floor(longitudeDelta(point.longitude - origin.longitude) * radians * earthRadius * cos / 16);
    const y = Math.floor((point.latitude - origin.latitude) * radians * earthRadius / 16);
    let overlaps = false;
    for (let dx = -1; dx <= 1 && !overlaps; dx++) for (let dy = -1; dy <= 1 && !overlaps; dy++) {
      for (const index of buckets.get(`${x + dx},${y + dy}`) ?? []) {
        if (i - index >= 5 && routeDistanceMeters(point, sampled[index]!) < 16) { overlaps = true; break; }
      }
    }
    if (overlaps) overlapPairs++;
    const key = `${x},${y}`;
    const bucket = buckets.get(key) ?? [];
    // Retain a bounded early sample per bucket: this is a proximity heuristic,
    // not a complete intersection count, and must stay bounded on repeated laps.
    if (bucket.length < 8) bucket.push(i);
    buckets.set(key, bucket);
  }
  return { sharpUTurns, overlapPairs, qualityScore: Math.max(0, 100 - sharpUTurns * 18 - Math.max(0, overlapPairs - 1) * 6) };
}

/** Reject disconnected geometry; never close it by inventing a joining edge.
 * Endpoint tolerance is checked at both ends against the requested origin and
 * between the route endpoints; two opposite snaps must not mask an open loop.
 * Distance is provider-reported, with a geometry consistency guard (35%/200m).
 * Cost combines absolute metres off target, endpoint snap error and geometry
 * penalties from the supplied reference. It is not an athletic suitability score. */
export function rankRouteCandidates(candidates: readonly RoutedCandidate[], options: RouteRankingOptions): readonly RankedRouteCandidate[] {
  requireCoordinate(options.start); requireTarget(options.targetMeters);
  const endpointLimit = options.maxEndpointMeters ?? ROUTE_RECOMMENDATION_LIMITS.endpointMeters;
  const gapLimit = options.maxGapMeters ?? ROUTE_RECOMMENDATION_LIMITS.gapMeters;
  if (!Number.isFinite(endpointLimit) || endpointLimit < 0 || endpointLimit > 1000 || !validPositive(gapLimit) || gapLimit > 10000)
    throw new Error("Invalid route geometry tolerances");
  if (!Array.isArray(candidates) || candidates.length > ROUTE_RECOMMENDATION_LIMITS.candidates) throw new Error("Route candidates exceed their limit");
  const ranked: RankedRouteCandidate[] = [];
  const ids = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate || typeof candidate.id !== "string" || !candidate.id.trim() || candidate.id.length > 200 || ids.has(candidate.id) ||
      typeof candidate.provider !== "string" || !candidate.provider.trim() || candidate.provider.length > 200 ||
      !validPositive(candidate.distanceMeters) || candidate.distanceMeters > ROUTE_RECOMMENDATION_LIMITS.distanceMeters ||
      !Array.isArray(candidate.coordinates) || candidate.coordinates.length < 3 || candidate.coordinates.length > ROUTE_RECOMMENDATION_LIMITS.points) continue;
    ids.add(candidate.id);
    const points: RoutedCandidate["coordinates"] = candidate.coordinates;
    let total = 0, invalid = false;
    for (let i = 0; i < points.length; i++) {
      const point = points[i]!;
      if (!validCoordinate(point) || (point.segment !== undefined && (!Number.isSafeInteger(point.segment) || point.segment < 0)) ||
        (point.gapBefore !== undefined && typeof point.gapBefore !== "boolean")) { invalid = true; break; }
      if (i > 0) {
        const previous = points[i - 1]!;
        const edge = routeDistanceMeters(previous, point);
        if (point.gapBefore || point.segment !== previous.segment || edge > gapLimit) { invalid = true; break; }
        total += edge;
      }
    }
    if (invalid || total < 1 || Math.abs(total - candidate.distanceMeters) > Math.max(200, total * 0.35)) continue;
    const startError = routeDistanceMeters(options.start, points[0]!);
    const endError = routeDistanceMeters(options.start, points[points.length - 1]!);
    if (startError > endpointLimit || endError > endpointLimit || routeDistanceMeters(points[0]!, points[points.length - 1]!) > endpointLimit) continue;
    const endpointErrorMeters = startError + endError;
    const distanceErrorMeters = candidate.distanceMeters - options.targetMeters;
    const quality = geometryQuality(points, total);
    ranked.push({ ...candidate, coordinates: points.map(point => ({ ...point })), geometryDistanceMeters: total,
      endpointErrorMeters, distanceErrorMeters, ...quality,
      cost: Math.abs(distanceErrorMeters) + endpointErrorMeters + quality.sharpUTurns * 140 + quality.overlapPairs * 45 });
  }
  return ranked.sort((a, b) => a.cost - b.cost || b.qualityScore - a.qualityScore || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
