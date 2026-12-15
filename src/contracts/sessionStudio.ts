export type RouteSport = "run" | "bike";
export type RouteEffort = "any" | "easy" | "z2" | "z3";

export interface RouteCoordinate { readonly latitude: number; readonly longitude: number }
export interface RouteTrackPoint extends RouteCoordinate { readonly segment: number }

export interface RoutedCandidate {
  readonly id: string;
  readonly coordinates: readonly (RouteCoordinate & { readonly segment?: number; readonly gapBefore?: boolean })[];
  readonly distanceMeters: number;
  readonly provider: string;
}

export interface RouteRoutingPort {
  readonly available: boolean;
  startCoordinate(): Promise<RouteCoordinate>;
  route(id: string, waypoints: readonly RouteCoordinate[], sport: RouteSport): Promise<RoutedCandidate | null>;
}

export interface SessionRoute {
  readonly id: string;
  readonly name: string;
  readonly sport: RouteSport;
  readonly points: readonly RouteTrackPoint[];
  readonly distanceMeters: number;
  readonly origin: "recorded" | "imported" | "online";
  readonly provider?: string;
  readonly sourceSessionId?: string;
}

export type SessionTarget =
  | { readonly kind: "distance"; readonly value: number }
  | { readonly kind: "time"; readonly value: number };

export interface SessionAgendaItem {
  readonly id: string;
  readonly title: string;
  readonly sport: RouteSport | null;
  readonly plannedDate: string;
  readonly durationSeconds: number | null;
  readonly distanceMeters: number | null;
  readonly targetWatts: number | null;
  readonly effort?: RouteEffort;
  readonly targetHeartRateBpm?: number;
  readonly targetPaceSecondsPerKm?: number;
  readonly goal?: string;
  readonly labels?: readonly string[];
}

export type SessionField = "elapsed" | "distance" | "pace" | "speed" | "laps" | "power" | "heartRate" | "cadence";
export type SessionLayoutContext = "live" | "review";

export interface SessionStudioView {
  readonly agenda: readonly SessionAgendaItem[];
  readonly routes: readonly SessionRoute[];
  readonly liveFields: readonly SessionField[];
  readonly reviewFields: readonly SessionField[];
  readonly onlineAvailable: boolean;
}

export interface SessionRecommendationInput {
  readonly sport: RouteSport;
  readonly effort: RouteEffort;
  readonly target: SessionTarget;
  /** User-supplied seconds/km for running, or km/h for cycling. */
  readonly manualRate?: number;
  readonly online?: boolean;
}

export interface SessionRecommendations {
  readonly targetMeters: number | null;
  readonly basis: "distance" | "history" | "manual" | "needs-rate";
  readonly sampleCount: number;
  readonly routes: readonly SessionRoute[];
  readonly onlineIssue?: string;
}

export interface RecordingSetup {
  /** Route sport (run/bike); other activities use the closest one for routes. */
  readonly sport: RouteSport;
  /** Activity tile chosen at set up (run, ride, swim, strength, walk, hike, other). */
  readonly activity?: string;
  /** Activity profile whose pages and summary apply to this session. */
  readonly profileId?: string;
  readonly effort: RouteEffort;
  readonly workout?: SessionAgendaItem;
  readonly target?: SessionTarget;
  readonly route?: SessionRoute;
}

export type SavedSessionSetup = RecordingSetup;

export interface SessionStudioPort {
  getSetup(): Promise<SessionStudioView>;
  recommend(input: SessionRecommendationInput): Promise<SessionRecommendations>;
  saveRoute(sessionId: string, name?: string, source?: "recorded" | "planned"): Promise<SessionRoute>;
  setFields(context: SessionLayoutContext, fields: readonly SessionField[]): Promise<void>;
}
