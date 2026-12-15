import type { Clock, IdGenerator, SessionRepository, SourceAdapter, TrainingSession } from "../contracts";
import type { CalendarExchangePort } from "../contracts/calendarExchange";
import type { RouteEffort, RouteRoutingPort, RouteSport, SessionAgendaItem, SessionField, SessionLayoutContext,
  SessionRecommendationInput, SessionRecommendations, SessionRoute, SessionStudioPort, SessionStudioView } from "../contracts/sessionStudio";
import type { TrainingPort } from "../contracts/training";
import { localDateAt, utf8ByteLength } from "../domain";
import { buildSessionMapRoute } from "../domain/sessionMap";
import { compactRoutePoints, defaultLiveFields, defaultReviewFields, validateCoordinate, validateSessionFields,
  validateSessionRoute, validateSessionTarget } from "../domain/sessionSetup";
import { estimateRouteTarget, generateLoopWaypoints, rankRouteCandidates } from "../domain/sessionRecommendations";

const maxSavedRoutes = 80;

export interface SessionStudioSnapshot {
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly routes: readonly SessionRoute[];
  readonly liveFields: readonly SessionField[];
  readonly reviewFields: readonly SessionField[];
}

interface SessionStudioStore {
  load(): Promise<SessionStudioSnapshot>;
  save(state: SessionStudioSnapshot, expectedRevision: number): Promise<void>;
}


export function emptySessionStudio(): SessionStudioSnapshot {
  return { schemaVersion: 1, revision: 0, routes: [], liveFields: defaultLiveFields, reviewFields: defaultReviewFields };
}

export function parseSessionStudio(input: unknown): SessionStudioSnapshot {
  const state = input as SessionStudioSnapshot;
  if (!state || state.schemaVersion !== 1 || !Number.isSafeInteger(state.revision) || state.revision < 0 ||
      !Array.isArray(state.routes) || state.routes.length > maxSavedRoutes || new Set(state.routes.map((item) => item?.id)).size !== state.routes.length)
    throw new Error("Invalid session studio storage");
  for (const route of state.routes) validateSessionRoute(route);
  validateSessionFields(state.liveFields);
  validateSessionFields(state.reviewFields);
  return state;
}

function sportFromTitle(title: string): RouteSport | null {
  if (/\b(bike|cycling|cycle|ride|fiets|fietsen|mtb|gravel)\b/i.test(title)) return "bike";
  if (/\b(run|running|jog|hardlopen|lopen|loop)\b/i.test(title)) return "run";
  return null;
}

function distanceFromTitle(title: string): number | null {
  const match = title.match(/\b([0-9]+(?:[.,][0-9]+)?)\s*km\b/i);
  const value = match?.[1] ? Number(match[1].replace(",", ".")) * 1000 : 0;
  return value > 0 && value <= 500_000 ? value : null;
}

function effortOf(entry: TrainingSession, preferred: RouteEffort): RouteEffort | undefined {
  if (entry.schemaVersion === 3 && entry.studio?.effort && entry.studio.effort !== "any") return entry.studio.effort;
  const tags = new Set(entry.tags.map((tag) => tag.trim().toLowerCase().replace(/[\s_-]+/g, "")));
  if (preferred === "z2" && (tags.has("z2") || tags.has("zone2"))) return "z2";
  if (preferred === "z3" && (tags.has("z3") || tags.has("zone3"))) return "z3";
  if (preferred === "easy" && (tags.has("easy") || tags.has("easyrun") || tags.has("easyride"))) return "easy";
}

function readRoutePoints(entry: TrainingSession, parser: SourceAdapter) {
  const content = entry.schemaVersion === 1 ? null : entry.source.originalGpx;
  if (!content) throw new Error("This session has no saved GPS route.");
  const parsed = parser.parse({ name: "session-route.gpx", content, byteLength: utf8ByteLength(content) });
  const result = buildSessionMapRoute(parsed.observations);
  if (!result.distanceMeters) throw new Error("The session needs connected GPS points before it can be saved as a route.");
  let segment = -1;
  const points = compactRoutePoints(result.points.map((point) => {
    if (point.gapBefore) segment++;
    return { latitude: point.latitude, longitude: point.longitude, segment };
  }));
  return { points, distanceMeters: result.distanceMeters };
}

export class SessionStudioService implements SessionStudioPort {
  private pending: Promise<unknown> = Promise.resolve();
  private routing = false;

  constructor(private readonly store: SessionStudioStore, private readonly journal: Pick<SessionRepository, "list" | "getById">,
    private readonly training: Pick<TrainingPort, "getPlan">, private readonly calendar: Pick<CalendarExchangePort, "getState">,
    private readonly gpx: SourceAdapter, private readonly router: RouteRoutingPort, private readonly ids: IdGenerator,
    private readonly clock: Clock, private readonly timeZone: string, private readonly readOnly = false) {}

  async getSetup(): Promise<SessionStudioView> {
    const [state, agenda] = await Promise.all([this.store.load(), this.today()]);
    return { agenda, routes: state.routes, liveFields: state.liveFields, reviewFields: state.reviewFields,
      onlineAvailable: !this.readOnly && this.router.available };
  }

  async recommend(input: SessionRecommendationInput): Promise<SessionRecommendations> {
    if (this.readOnly) throw new Error("Development examples are read-only.");
    if (!["run", "bike"].includes(input.sport) || !["any", "easy", "z2", "z3"].includes(input.effort)) throw new Error("Choose a sport and effort.");
    validateSessionTarget(input.target);
    if (input.manualRate !== undefined && (!Number.isFinite(input.manualRate) || input.manualRate <= 0)) throw new Error("Enter a positive pace or speed.");
    const state = await this.store.load();
    const history = input.target.kind === "time" && input.manualRate === undefined ? await this.history(input.sport, input.effort) : [];
    const estimate = estimateRouteTarget({ sport: input.sport, effort: input.effort,
      durationSeconds: input.target.kind === "time" ? input.target.value : 0,
      ...(input.target.kind === "distance" ? { explicitDistanceMeters: input.target.value } : {}),
      ...(input.manualRate === undefined ? {} : { manualRate: input.manualRate }), history: history.length >= 2 ? history : [] });
    if (!estimate) return { targetMeters: null, basis: "needs-rate", sampleCount: history.length, routes: [] };
    const targetMeters = estimate.distanceMeters;
    const saved = state.routes.filter((route) => route.sport === input.sport).slice()
      .sort((a, b) => Math.abs(a.distanceMeters - targetMeters) - Math.abs(b.distanceMeters - targetMeters)).slice(0, 5);
    const result: SessionRecommendations = { targetMeters, basis: estimate.source, sampleCount: estimate.sampleCount, routes: saved };
    if (!input.online) return result;
    if (!this.router.available) return { ...result, onlineIssue: "Online routing is unavailable on this device." };
    if (this.routing) throw new Error("A route request is already running.");
    this.routing = true;
    try {
      const start = await this.router.startCoordinate();
      validateCoordinate(start);
      const routed = [];
      for (const variant of generateLoopWaypoints(start, targetMeters, { variants: 2 })) {
        const choice = await this.router.route(variant.id, variant.waypoints, input.sport);
        if (choice) routed.push(choice);
      }
      let ranked = rankRouteCandidates(routed, { start, targetMeters });
      const best = ranked[0];
      if (best && Math.abs(best.distanceErrorMeters) > Math.max(150, targetMeters * 0.12)) {
        const scale = Math.max(0.5, Math.min(1.8, (targetMeters / best.distanceMeters) ** 0.85));
        const refined = generateLoopWaypoints(start, Math.min(500_000, targetMeters * scale), { variants: 2 })
          .find((variant) => variant.id === best.id);
        if (refined) {
          const choice = await this.router.route(`${refined.id}-refined`, refined.waypoints, input.sport).catch(() => null);
          if (choice) ranked = rankRouteCandidates([...routed, choice], { start, targetMeters });
        }
      }
      const options = ranked.filter((item) => Math.abs(item.distanceErrorMeters) <= Math.max(800, targetMeters * 0.25))
        .filter((item, index, usable) => !usable.slice(0, index).some((prior) => prior.id.split("-refined")[0] === item.id.split("-refined")[0]))
        .map((item, index): SessionRoute => ({ id: this.ids.next(), name: `Loop ${index + 1}`, sport: input.sport,
        origin: "online", provider: item.provider, distanceMeters: item.distanceMeters,
        points: compactRoutePoints(item.coordinates.map(({ latitude, longitude }) => ({ latitude, longitude, segment: 0 }))) }));
      return options.length ? { ...result, routes: [...options, ...saved] } : { ...result, onlineIssue: "No connected loop near the chosen target was returned." };
    } catch {
      return { ...result, onlineIssue: "Online routing couldn’t get a start location or complete a route. Saved routes remain available." };
    } finally {
      this.routing = false;
    }
  }

  async saveRoute(sessionId: string, name?: string, source: "recorded" | "planned" = "recorded"): Promise<SessionRoute> {
    return this.change(async () => {
      const state = await this.store.load();
      const entry = await this.journal.getById(sessionId);
      if (entry?.kind !== "session" || entry.provenance === "synthetic" || (entry.sport !== "run" && entry.sport !== "bike"))
        throw new Error("Choose a recorded or imported run or ride with GPS.");
      const planned = source === "planned" && entry.schemaVersion === 3 ? entry.studio?.route : undefined;
      if (source === "planned" && !planned) throw new Error("This session has no selected planned route.");
      const existing = state.routes.find((route) => planned ? route.id === planned.id : route.sourceSessionId === sessionId);
      if (existing) return existing;
      if (state.routes.length >= maxSavedRoutes) throw new Error("Your saved routes have reached their local limit.");
      const route: SessionRoute = planned ? { ...planned, name: (name?.trim() || planned.name).slice(0, 120) }
        : { ...readRoutePoints(entry, this.gpx), id: this.ids.next(), name: (name?.trim() || entry.title).slice(0, 120),
          sport: entry.sport, origin: entry.provenance === "imported" ? "imported" : "recorded", sourceSessionId: sessionId };
      validateSessionRoute(route);
      await this.store.save({ ...state, revision: state.revision + 1, routes: [route, ...state.routes] }, state.revision);
      return route;
    });
  }

  async setFields(context: SessionLayoutContext, fields: readonly SessionField[]): Promise<void> {
    validateSessionFields(fields);
    const copy = [...fields];
    if (context !== "live" && context !== "review") throw new Error("Unknown session layout");
    await this.change(async () => {
      const state = await this.store.load();
      await this.store.save({ ...state, revision: state.revision + 1,
        ...(context === "live" ? { liveFields: copy } : { reviewFields: copy }) }, state.revision);
    });
  }

  private change<T>(work: () => Promise<T>): Promise<T> {
    if (this.readOnly) return Promise.reject(new Error("Development examples are read-only."));
    const result = this.pending.then(work);
    this.pending = result.catch(() => undefined);
    return result;
  }

  private async today(): Promise<readonly SessionAgendaItem[]> {
    const day = localDateAt(this.clock.now(), this.timeZone);
    const [plan, calendar] = await Promise.all([this.training.getPlan(), this.calendar.getState()]);
    const heads = new Map(plan.workouts.map((workout) => [workout.id, workout]));
    return calendar.items.filter((item) => item.date === day).map((item) => {
      const workout = heads.get(item.id);
      const metadata = item.metadata;
      const timedSeconds = item.time.kind === "timed" ? (Date.parse(item.time.end) - Date.parse(item.time.start)) / 1000 : null;
      const titleDuration = Number(item.title.match(/\b(\d+)\s*min(?:utes?|s)?\b/i)?.[1]) * 60;
      const durationSeconds = workout ? workout.prescription.blocks.reduce((sum, block) => sum + block.durationSeconds, 0)
        : metadata?.durationSeconds ?? (titleDuration > 0 ? titleDuration : timedSeconds);
      const sport = metadata?.sport;
      return { id: item.id, title: item.title.slice(0, 120), plannedDate: item.date, sport: workout ? "bike" : sport ? (sport === "run" || sport === "bike" ? sport : null) : sportFromTitle(item.title),
        durationSeconds: durationSeconds && durationSeconds > 0 && durationSeconds <= 48 * 3600 ? durationSeconds : null,
        distanceMeters: metadata?.distanceMeters ?? distanceFromTitle(item.title),
        targetWatts: workout?.prescription.blocks[0]?.watts ?? metadata?.powerWatts ?? null,
        ...(metadata?.effort === undefined ? {} : { effort: metadata.effort }),
        ...(metadata?.heartRateBpm === undefined ? {} : { targetHeartRateBpm: metadata.heartRateBpm }),
        ...(metadata?.paceSecondsPerKm === undefined ? {} : { targetPaceSecondsPerKm: metadata.paceSecondsPerKm }),
        ...(metadata?.goal === undefined ? {} : { goal: metadata.goal }),
        ...(metadata?.labels === undefined ? {} : { labels: metadata.labels }) };
    });
  }

  private async history(sport: RouteSport, effort: RouteEffort) {
    const now = Date.parse(this.clock.now());
    const cutoff = now - 120 * 86_400_000;
    return (await this.journal.list()).filter((entry): entry is TrainingSession => {
      if (entry.kind !== "session" || entry.provenance === "synthetic" || entry.sport !== sport || entry.provenance === "imported") return false;
      if (Date.parse(entry.startedAt) < cutoff || Date.parse(entry.startedAt) > now || (entry.distanceMeters ?? 0) <= 0 || (entry.distanceMeters ?? 0) > 500_000 ||
          entry.durationSeconds <= 0 || entry.durationSeconds > 86400) return false;
      if (entry.tags.some((tag) => ["sick", "fatigued", "off_day"].includes(tag.toLowerCase()))) return false;
      return effort === "any" || effortOf(entry, effort) === effort;
    }).sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)).slice(0, 30)
      .map((entry) => ({ sport, effort: effortOf(entry, effort), durationSeconds: entry.durationSeconds, distanceMeters: entry.distanceMeters }));
  }
}
