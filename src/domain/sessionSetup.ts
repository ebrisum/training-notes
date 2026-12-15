import type { RecordingSetup, RouteCoordinate, RouteTrackPoint, SavedSessionSetup, SessionField, SessionRoute } from "../contracts/sessionStudio";
import { isCalendarDate } from "./data";

export const sessionFields: readonly SessionField[] = ["elapsed", "distance", "pace", "speed", "laps", "power", "heartRate", "cadence"];
export const defaultLiveFields: readonly SessionField[] = ["elapsed", "distance", "speed", "power", "heartRate", "cadence"];
export const defaultReviewFields: readonly SessionField[] = ["elapsed", "distance", "pace", "laps"];
export const routePointLimit = 1_200;

export function validateSessionFields(fields: readonly SessionField[]): void {
  if (!Array.isArray(fields) || fields.length < 1 || fields.length > sessionFields.length ||
      new Set(fields).size !== fields.length || fields.some((field) => !sessionFields.includes(field)))
    throw new Error("Choose at least one available session field.");
}

function bounded(value: unknown, max: number): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= max;
}

function positive(value: unknown, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= max;
}

function strictKeys(value: object, keys: readonly string[]): boolean {
  return !Array.isArray(value) && Object.keys(value).every((key) => keys.includes(key));
}

export function validateCoordinate(point: RouteCoordinate): void {
  if (!point || !Number.isFinite(point.latitude) || Math.abs(point.latitude) > 90 ||
      !Number.isFinite(point.longitude) || Math.abs(point.longitude) > 180) throw new Error("Invalid route coordinate");
}

function validateRouteInfo(route: SessionRoute): void {
  if (!route || typeof route !== "object" || !bounded(route.id, 160) || !bounded(route.name, 120) ||
      !positive(route.distanceMeters, 5_000_000) || !["recorded", "imported", "online"].includes(route.origin))
    throw new Error("Invalid session route");
}

export function validateSessionRoute(route: SessionRoute): void {
  validateRouteInfo(route);
  if (!strictKeys(route, ["id", "name", "sport", "points", "distanceMeters", "origin", "provider", "sourceSessionId"]) ||
      !["run", "bike"].includes(route.sport) || (route.provider !== undefined && !bounded(route.provider, 100)) ||
      (route.sourceSessionId !== undefined && !bounded(route.sourceSessionId, 100)) ||
      !Array.isArray(route.points) || route.points.length < 2 || route.points.length > routePointLimit)
    throw new Error("Invalid saved route geometry");
  let segment = -1;
  let edges = 0;
  for (const point of route.points) {
    validateCoordinate(point);
    if (!strictKeys(point, ["latitude", "longitude", "segment"]) || !Number.isSafeInteger(point.segment) || point.segment < 0 || point.segment < segment)
      throw new Error("Invalid saved route segment");
    if (point.segment === segment) edges++;
    segment = point.segment;
  }
  if (!edges) throw new Error("The route has no connected points.");
}

export function validateSessionTarget(target: RecordingSetup["target"]): void {
  if (!target || typeof target !== "object" || !strictKeys(target, ["kind", "value"]) ||
      (target.kind !== "distance" && target.kind !== "time") ||
      !positive(target.value, target.kind === "distance" ? 500_000 : 24 * 3600)) throw new Error("Choose a valid route distance or duration up to one day.");
}

function validateSetupFields(setup: SavedSessionSetup): void {
  if (!setup || typeof setup !== "object" || !strictKeys(setup, ["sport", "activity", "profileId", "effort", "workout", "target", "route"]) ||
      (setup.activity !== undefined && !["run", "ride", "swim", "strength", "walk", "hike", "other"].includes(setup.activity)) ||
      (setup.profileId !== undefined && (typeof setup.profileId !== "string" || !/^[a-z0-9-]{1,40}$/.test(setup.profileId))) ||
      !["run", "bike"].includes(setup.sport) || !["any", "easy", "z2", "z3"].includes(setup.effort)) throw new Error("Invalid session setup");
  if (setup.workout !== undefined) {
    const w = setup.workout;
    if (!w || typeof w !== "object" || !strictKeys(w, ["id", "title", "sport", "plannedDate", "durationSeconds", "distanceMeters", "targetWatts", "effort", "targetHeartRateBpm", "targetPaceSecondsPerKm", "goal", "labels"]) ||
        !bounded(w.id, 160) || !bounded(w.title, 120) || !isCalendarDate(w.plannedDate) ||
        (w.sport !== null && !["run", "bike"].includes(w.sport)) ||
        (w.durationSeconds !== null && !positive(w.durationSeconds, 48 * 3600)) ||
        (w.distanceMeters !== null && !positive(w.distanceMeters, 1_000_000)) ||
        (w.targetWatts !== null && w.targetWatts !== 0 && !positive(w.targetWatts, 5000)) ||
        (w.effort !== undefined && !["any", "easy", "z2", "z3"].includes(w.effort)) ||
        (w.targetHeartRateBpm !== undefined && !positive(w.targetHeartRateBpm, 300)) ||
        (w.targetPaceSecondsPerKm !== undefined && !positive(w.targetPaceSecondsPerKm, 3600)) ||
        (w.goal !== undefined && (typeof w.goal !== "string" || w.goal.length > 500)) ||
        (w.labels !== undefined && (!Array.isArray(w.labels) || w.labels.length > 20 || w.labels.some((label) => !bounded(label, 80))))) throw new Error("Invalid agenda workout");
  }
  if (setup.target !== undefined) validateSessionTarget(setup.target);
}

export function validateRecordingSetup(setup: RecordingSetup, mode: "indoor" | "outdoor"): void {
  validateSetupFields(setup);
  if (setup.route !== undefined) {
    if (mode === "indoor" || setup.route?.sport !== setup.sport) throw new Error("Choose an outdoor route for this sport.");
    validateSessionRoute(setup.route);
  }
}

export function validateSavedSessionSetup(setup: SavedSessionSetup): void {
  validateRecordingSetup(setup, "outdoor");
}

/** Reduce preview vertices while retaining the first and last point of each segment. */
export function compactRoutePoints(points: readonly RouteTrackPoint[]): readonly RouteTrackPoint[] {
  if (points.length <= routePointLimit) return points;
  const kept = new Set<number>();
  for (let index = 0; index < points.length; index++) {
    const segment = points[index]!.segment;
    if (points[index - 1]?.segment !== segment || points[index + 1]?.segment !== segment) kept.add(index);
  }
  if (kept.size > routePointLimit) throw new Error("This route has too many disconnected sections to reuse.");
  const stride = Math.ceil(points.length / Math.max(1, routePointLimit - kept.size));
  for (let index = 0; index < points.length && kept.size < routePointLimit; index += stride) kept.add(index);
  return [...kept].sort((a, b) => a - b).map((index) => points[index]!);
}
