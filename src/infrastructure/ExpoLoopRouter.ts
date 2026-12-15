import * as Location from "expo-location";
import { Platform } from "react-native";
import type { RouteCoordinate, RouteRoutingPort, RouteSport, RoutedCandidate } from "../contracts/sessionStudio";
import { validateCoordinate } from "../domain/sessionSetup";

const base = "https://routing.openstreetmap.de";
const provider = "FOSSGIS / OpenStreetMap";
const delay = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

function timeLimit<T>(operation: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The device could not locate the route start in time.")), milliseconds);
  });
  return Promise.race([operation, timeout]).finally(() => clearTimeout(timer));
}

export class ExpoLoopRouter implements RouteRoutingPort {
  readonly available = Platform.OS === "android" || Platform.OS === "ios";
  private nextRequestTime = 0;
  private queue: Promise<unknown> = Promise.resolve();

  async startCoordinate(): Promise<RouteCoordinate> {
    if (!this.available || !(await Location.hasServicesEnabledAsync())) throw new Error("Location is unavailable.");
    if (!(await Location.requestForegroundPermissionsAsync()).granted) throw new Error("Location was denied.");
    const cached = await Location.getLastKnownPositionAsync({ maxAge: 20_000, requiredAccuracy: 75 });
    const position = cached ?? await timeLimit(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), 12_000);
    const { latitude, longitude, accuracy } = position.coords;
    if (accuracy !== null && accuracy > 100) throw new Error("The start location is not precise enough.");
    const start = { latitude, longitude };
    validateCoordinate(start);
    return start;
  }

  route(id: string, waypoints: readonly RouteCoordinate[], sport: RouteSport): Promise<RoutedCandidate | null> {
    const result = this.queue.then(() => this.fetchRoute(id, waypoints, sport));
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async fetchRoute(id: string, waypoints: readonly RouteCoordinate[], sport: RouteSport): Promise<RoutedCandidate | null> {
    if (!this.available || (sport !== "run" && sport !== "bike") || waypoints.length < 3 || waypoints.length > 8)
      throw new Error("Invalid online loop request.");
    for (const waypoint of waypoints) validateCoordinate(waypoint);
    const path = sport === "bike" ? "routed-bike" : "routed-foot";
    const coordinates = waypoints.map(({ latitude, longitude }) => `${longitude.toFixed(5)},${latitude.toFixed(5)}`).join(";");
    const wait = this.nextRequestTime - Date.now();
    if (wait > 0) await delay(wait);
    this.nextRequestTime = Date.now() + 1_100;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetch(`${base}/${path}/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=false&generate_hints=false`,
        { headers: { Accept: "application/json", "User-Agent": "TrainingNotes/0.1 (private native preview)" }, signal: controller.signal });
      if (!response.ok) return null;
      const text = await response.text();
      if (text.length > 1_200_000) return null;
      const payload = JSON.parse(text) as { code?: string; routes?: { distance?: number; geometry?: { coordinates?: unknown } }[] };
      const route = payload.routes?.[0];
      const points = route?.geometry?.coordinates;
      if (payload.code !== "Ok" || !route || typeof route.distance !== "number" || !Array.isArray(points) || points.length < 3 || points.length > 20_000) return null;
      const geometry: RouteCoordinate[] = [];
      for (const pair of points) {
        if (!Array.isArray(pair) || typeof pair[0] !== "number" || typeof pair[1] !== "number") return null;
        const point = { longitude: pair[0], latitude: pair[1] };
        validateCoordinate(point);
        geometry.push(point);
      }
      return { id, coordinates: geometry, distanceMeters: route.distance, provider };
    } finally {
      clearTimeout(timeout);
    }
  }
}
