import type { RecordingState } from "../contracts/recording";
import type { SessionRoute } from "../contracts/sessionStudio";
import { buildSessionMapRoute } from "./sessionMap";
import type { SessionMapRoute } from "./sessionMap";

export function recordingToSessionMap(state: Pick<RecordingState, "points">): SessionMapRoute {
  return buildSessionMapRoute(state.points.map((point) => ({
    instant: new Date(point.timestamp).toISOString(), latitudeDegrees: point.latitude,
    longitudeDegrees: point.longitude, segment: point.segment,
  })));
}

export function sessionRouteToMap(route: SessionRoute): SessionMapRoute {
  // Build projection-ready geometry, then remove the internal ordering clock from the planned route.
  const shape = buildSessionMapRoute(route.points.map((point, index) => ({
    instant: new Date(index * 1000).toISOString(), latitudeDegrees: point.latitude,
    longitudeDegrees: point.longitude, segment: point.segment,
  })));
  return { ...shape, elapsedSeconds: 0, distanceMeters: route.distanceMeters,
    points: shape.points.map((point) => ({ ...point, timestamp: 0, elapsedSeconds: 0 })) };
}
