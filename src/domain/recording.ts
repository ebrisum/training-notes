import type { RecordingEvent, RecordingFinishOptions, RecordingPoint, RecordingState } from "../contracts/recording";
import type { RecordingSetup } from "../contracts/sessionStudio";
import { validateRecordingSetup } from "./sessionSetup";

export const RECORDING_LIMITS = {
  durationMs: 48 * 60 * 60 * 1000,
  points: 12_000,
  batch: 1_000,
  laps: 1_000,
  accuracyMeters: 100,
  maxGapMs: 90_000,
  events: 4_000,
} as const;

function instant(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 8_640_000_000_000_000
  );
}

function point(value: unknown): value is RecordingPoint {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return (
    instant(item.timestamp) &&
    typeof item.latitude === "number" &&
    Number.isFinite(item.latitude) &&
    item.latitude >= -90 &&
    item.latitude <= 90 &&
    typeof item.longitude === "number" &&
    Number.isFinite(item.longitude) &&
    item.longitude >= -180 &&
    item.longitude <= 180 &&
    (item.accuracy === null ||
      (typeof item.accuracy === "number" &&
        Number.isFinite(item.accuracy) &&
        item.accuracy >= 0))
  );
}

export function parseRecordingState(value: unknown): RecordingState {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid recording state");
  const state = value as Record<string, unknown>;
  const keys = [
    "id",
    "mode",
    "status",
    "startedAt",
    "activeSince",
    "activeMs",
    "segment",
    "points",
    "laps",
    "cutoff",
  ];
  if (
    Object.keys(state).some((key) => ![...keys, "timeZone", "offDay", "setup", "events"].includes(key)) ||
    !keys.every((key) => Object.hasOwn(state, key)) ||
    typeof state.id !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(state.id) ||
    (state.mode !== "indoor" && state.mode !== "outdoor") ||
    !["recording", "paused", "finishing"].includes(state.status as string) ||
    !instant(state.startedAt) ||
    typeof state.activeMs !== "number" ||
    !Number.isSafeInteger(state.activeMs) ||
    state.activeMs < 0 ||
    state.activeMs > RECORDING_LIMITS.durationMs ||
    !Number.isSafeInteger(state.segment) ||
    (state.segment as number) < 0 ||
    (state.segment as number) > RECORDING_LIMITS.points ||
    !Array.isArray(state.points) ||
    state.points.length > RECORDING_LIMITS.points ||
    !Array.isArray(state.laps) ||
    state.laps.length > RECORDING_LIMITS.laps
  )
    throw new Error("Invalid recording state fields");
  if (Object.hasOwn(state, "timeZone")) {
    if (
      typeof state.timeZone !== "string" ||
      !state.timeZone ||
      state.timeZone.length > 100
    )
      throw new Error("Invalid recording timezone");
    try {
      new Intl.DateTimeFormat("en", { timeZone: state.timeZone }).format(0);
    } catch {
      throw new Error("Invalid recording timezone");
    }
  }
  if (Object.hasOwn(state, "offDay") && (typeof state.offDay !== "boolean" || state.status !== "finishing"))
    throw new Error("Invalid recording off-day finish flag");
  let setup: RecordingSetup | undefined;
  if (Object.hasOwn(state, "setup")) {
    validateRecordingSetup(state.setup as RecordingSetup, state.mode);
    setup = JSON.parse(JSON.stringify(state.setup)) as RecordingSetup;
  }
  if (
    state.status === "recording"
      ? !instant(state.activeSince) || state.activeSince < state.startedAt
      : state.activeSince !== null
  )
    throw new Error("Invalid recording active interval");
  if (
    state.status === "finishing"
      ? !instant(state.cutoff) || state.cutoff < state.startedAt
      : state.cutoff !== null
  )
    throw new Error("Invalid recording cutoff");
  if (
    (state.status === "recording" &&
      (state.activeMs as number) >
        (state.activeSince as number) - state.startedAt) ||
    (state.status === "finishing" &&
      (state.activeMs as number) > (state.cutoff as number) - state.startedAt)
  )
    throw new Error("Recording active duration exceeds elapsed time");
  let timestamp = -1;
  let segment = -1;
  const points = state.points.map((item: unknown) => {
    if (!point(item)) throw new Error("Invalid stored recording point");
    const tagged = item as RecordingPoint & { segment: unknown };
    if (
      Object.keys(item).length !== 5 ||
      !Number.isSafeInteger(tagged.segment) ||
      (tagged.segment as number) < 0 ||
      (tagged.segment as number) < segment ||
      (tagged.segment as number) > (state.segment as number) ||
      tagged.timestamp <= timestamp ||
      tagged.timestamp < (state.startedAt as number) ||
      tagged.timestamp - (state.startedAt as number) >
        RECORDING_LIMITS.durationMs ||
      (state.cutoff !== null && tagged.timestamp > (state.cutoff as number)) ||
      (tagged.accuracy !== null &&
        tagged.accuracy > RECORDING_LIMITS.accuracyMeters)
    )
      throw new Error("Invalid stored recording point order");
    timestamp = tagged.timestamp;
    segment = tagged.segment as number;
    return {
      timestamp,
      latitude: tagged.latitude,
      longitude: tagged.longitude,
      accuracy: tagged.accuracy,
      segment,
    };
  });
  if (state.mode === "indoor" && points.length)
    throw new Error("Indoor recording cannot contain GPS points");
  let lap = -1;
  const laps = state.laps.map((item: unknown) => {
    if (
      typeof item !== "number" ||
      !Number.isSafeInteger(item) ||
      item <= lap ||
      item < 0 ||
      item > RECORDING_LIMITS.durationMs ||
      (state.status !== "recording" && item > (state.activeMs as number))
    )
      throw new Error("Invalid recording lap");
    lap = item;
    return item;
  });
  let events: RecordingEvent[] | undefined;
  if (Object.hasOwn(state, "events")) {
    if (!Array.isArray(state.events) || state.events.length > RECORDING_LIMITS.events) throw new Error("Invalid recording events");
    let at = state.startedAt as number;
    events = state.events.map((item: unknown) => {
      const event = item as RecordingEvent;
      if (!event || typeof event !== "object" || Object.keys(event).length !== 3 || (event.kind !== "pause" && event.kind !== "resume") ||
          !instant(event.at) || event.at < at || !Number.isSafeInteger(event.activeMs) || event.activeMs < 0 || event.activeMs > RECORDING_LIMITS.durationMs ||
          (state.cutoff !== null && event.at > (state.cutoff as number)))
        throw new Error("Invalid recording event");
      at = event.at;
      return { kind: event.kind, at: event.at, activeMs: event.activeMs };
    });
  }
  return { ...state, points, laps, ...(setup ? { setup } : {}), ...(events ? { events } : {}) } as unknown as RecordingState;
}

/** Active duration excludes pause intervals, never derives time from a sample count. */
export function recordingActiveMs(state: RecordingState, now: number): number {
  if (!instant(now)) throw new Error("Invalid recording clock");
  if (state.activeSince !== null && now < state.activeSince)
    throw new Error("Recording clock moved backwards");
  return Math.min(
    RECORDING_LIMITS.durationMs,
    state.activeMs +
      (state.status === "recording" && state.activeSince !== null
        ? Math.max(0, now - state.activeSince)
        : 0),
  );
}

/** Freeze only admitted active evidence after interruption; never count an unknown outage. */
/** Appends a pause/resume event; bounded so a misbehaving clock cannot grow the draft without limit. */
export function withRecordingEvent(state: RecordingState, kind: RecordingEvent["kind"], at: number): RecordingState {
  const events = state.events ?? [];
  const last = events.at(-1)?.at ?? state.startedAt;
  if (events.length >= RECORDING_LIMITS.events || !instant(at)) return state;
  return { ...state, events: [...events, { kind, at: Math.max(at, last), activeMs: state.activeMs }] };
}

export function pauseInterruptedRecording(
  state: RecordingState,
): RecordingState {
  if (state.status !== "recording") return state;
  const lastSample = state.points.at(-1);
  const evidenceAt =
    lastSample?.segment === state.segment
      ? Math.max(state.activeSince!, lastSample.timestamp)
      : state.activeSince!;
  return withRecordingEvent({
    ...state,
    status: "paused",
    activeSince: null,
    activeMs: Math.max(
      state.laps.at(-1) ?? 0,
      recordingActiveMs(state, evidenceAt),
    ),
  }, "pause", evidenceAt);
}

/** A clock anomaly must never prevent stopping a recorder or invent active time. */
export function pauseRecordingAt(
  state: RecordingState,
  now: number,
): RecordingState {
  if (state.status !== "recording") return state;
  const last = state.points.at(-1)?.timestamp ?? state.startedAt;
  if (!instant(now) || now < state.activeSince! || now < last)
    return pauseInterruptedRecording(state);
  return withRecordingEvent({
    ...state,
    status: "paused",
    activeMs: Math.max(state.laps.at(-1) ?? 0, recordingActiveMs(state, now)),
    activeSince: null,
  }, "pause", now);
}

/** Freeze a replayable finish even if wall time moved behind durable active evidence. */
export function finishRecordingAt(
  state: RecordingState,
  now: number,
  options?: RecordingFinishOptions,
): RecordingState {
  if (options !== undefined && (!options || typeof options !== "object" || Array.isArray(options) ||
    Object.keys(options).some(key => key !== "offDay") ||
    (Object.hasOwn(options, "offDay") && typeof options.offDay !== "boolean")))
    throw new Error("Invalid recording finish options");
  if (state.status === "finishing") return state;
  const frozen = pauseInterruptedRecording(state);
  const minimum = Math.max(
    state.startedAt + frozen.activeMs,
    state.activeSince ?? state.startedAt,
    state.points.at(-1)?.timestamp ?? state.startedAt,
  );
  const validClock = instant(now) && now >= minimum;
  return parseRecordingState({
    ...state,
    status: "finishing",
    activeSince: null,
    activeMs: validClock
      ? pauseRecordingAt(state, now).activeMs
      : frozen.activeMs,
    cutoff: validClock ? now : minimum,
    ...(options?.offDay === undefined ? {} : { offDay: options.offDay }),
  });
}

/** Filter new samples without bridging a pause or accepting delayed earlier segments. */
export function appendRecordingPoints(
  state: RecordingState,
  batch: readonly RecordingPoint[],
  receivedAt: number,
): RecordingState {
  if (!Array.isArray(batch) || batch.length > RECORDING_LIMITS.batch)
    throw new Error("Recording location batch exceeds its limit");
  if (!instant(receivedAt)) throw new Error("Invalid recording sample clock");
  if (
    state.mode !== "outdoor" ||
    state.status !== "recording" ||
    state.activeSince === null
  )
    return state;
  const accepted: (RecordingPoint & { segment: number })[] = [];
  const remaining = Math.max(0, RECORDING_LIMITS.points - state.points.length);
  let last = state.points.at(-1)?.timestamp ?? -1;
  for (const sample of [...batch]
    .filter(point)
    .sort((a, b) => a.timestamp - b.timestamp)) {
    if (
      sample.timestamp < state.activeSince ||
      sample.timestamp > receivedAt ||
      sample.timestamp <= last ||
      sample.timestamp - state.startedAt > RECORDING_LIMITS.durationMs ||
      (sample.accuracy !== null &&
        sample.accuracy > RECORDING_LIMITS.accuracyMeters)
    )
      continue;
    if (accepted.length >= remaining) break;
    accepted.push({
      timestamp: sample.timestamp,
      latitude: sample.latitude,
      longitude: sample.longitude,
      accuracy: sample.accuracy,
      segment: state.segment,
    });
    last = sample.timestamp;
  }
  if (state.points.length + accepted.length >= RECORDING_LIMITS.points) {
    return {
      ...state,
      points: [...state.points, ...accepted],
      status: "paused",
      activeSince: null,
      activeMs: Math.max(
        state.laps.at(-1) ?? 0,
        recordingActiveMs(state, Math.max(state.activeSince, last)),
      ),
    };
  }
  return accepted.length
    ? { ...state, points: [...state.points, ...accepted] }
    : state;
}

/** Shared route/distance break policy: never connect pauses, outages or backwards time. */
export function recordingPointsContinuous(
  previous: RecordingPoint & { readonly segment: number },
  current: RecordingPoint & { readonly segment: number },
): boolean {
  return (
    previous.segment === current.segment &&
    current.timestamp > previous.timestamp &&
    current.timestamp - previous.timestamp <= RECORDING_LIMITS.maxGapMs
  );
}

/** GPS distance is an observation, absent indoors or before a usable within-segment pair. */
export function recordingDistanceMeters(state: RecordingState): number | null {
  if (state.mode === "indoor") return null;
  let total = 0;
  let pairs = 0;
  const radians = Math.PI / 180;
  for (let index = 1; index < state.points.length; index++) {
    const previous = state.points[index - 1]!;
    const current = state.points[index]!;
    if (!recordingPointsContinuous(previous, current)) continue;
    const lat = (current.latitude - previous.latitude) * radians;
    const lon = (current.longitude - previous.longitude) * radians;
    const a =
      Math.sin(lat / 2) ** 2 +
      Math.cos(previous.latitude * radians) *
        Math.cos(current.latitude * radians) *
        Math.sin(lon / 2) ** 2;
    total +=
      6_371_000 *
      2 *
      Math.atan2(Math.sqrt(Math.min(1, a)), Math.sqrt(Math.max(0, 1 - a)));
    pairs++;
  }
  return pairs ? total : null;
}

/** Undo after Finish: the frozen recording becomes paused again under a fresh id, ending with a pause event. */
export function reopenFinishedRecording(state: RecordingState, id: string): RecordingState {
  if (state.status !== "finishing" || state.cutoff === null) throw new Error("Only a finished recording can be reopened");
  const { offDay: _offDay, ...rest } = state;
  void _offDay;
  const paused: RecordingState = { ...rest, id, status: "paused", activeSince: null, cutoff: null };
  const last = paused.events?.at(-1);
  return parseRecordingState(last?.kind === "pause" ? paused : withRecordingEvent(paused, "pause", state.cutoff));
}
