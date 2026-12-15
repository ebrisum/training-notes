/**
 * Per-second session streams (SPEC §6, §7): the last value within each second, a gap (null) when a
 * second had none. Paused time is never filled. Pure: built from saved packets, GPS points and events.
 */
import type { JournalEntry, RecordedTimeline } from "../contracts";
import type { SensorPacket } from "../contracts/sessionData";
import type { SessionMapRoute } from "./sessionMap";

export const STREAM_CHANNELS = ["heart_rate", "power", "cadence", "speed", "distance", "latitude", "longitude"] as const;
export type StreamChannel = typeof STREAM_CHANNELS[number];

export const STREAM_LABELS: Record<StreamChannel, { label: string; unit: string }> = {
  heart_rate: { label: "Heart rate", unit: "bpm" },
  power: { label: "Power", unit: "W" },
  cadence: { label: "Cadence", unit: "rpm" },
  speed: { label: "Speed", unit: "km/h" },
  distance: { label: "Distance", unit: "km" },
  latitude: { label: "Latitude", unit: "°" },
  longitude: { label: "Longitude", unit: "°" },
};

/** Two days of seconds: longer sessions are cut, never resampled coarser. */
export const STREAM_MAX_SECONDS = 172_800;

export interface SessionStreams {
  readonly startMs: number;
  readonly seconds: number;
  /** false for seconds inside a pause. */
  readonly active: readonly boolean[];
  readonly channels: Partial<Record<StreamChannel, readonly (number | null)[]>>;
}

export interface StreamGap { readonly channel: StreamChannel; readonly start: number; readonly seconds: number }

const SENSOR_KEYS: readonly [keyof SensorPacket["readings"], StreamChannel][] = [
  ["heartRateBpm", "heart_rate"], ["powerWatts", "power"], ["cadenceRpm", "cadence"], ["speedMetersPerSecond", "speed"],
];

/** Paused [from, to) intervals in epoch ms from pause/resume events; an open pause runs to the end. */
export function pauseIntervals(timeline: RecordedTimeline | undefined, endMs: number): [number, number][] {
  const out: [number, number][] = [];
  let pausedAt: number | null = null;
  for (const event of timeline?.events ?? []) {
    if (event.kind === "pause" && pausedAt === null) pausedAt = event.at;
    else if (event.kind === "resume" && pausedAt !== null) { out.push([pausedAt, event.at]); pausedAt = null; }
  }
  if (pausedAt !== null && pausedAt < endMs) out.push([pausedAt, endMs]);
  return out;
}

/** Elapsed seconds since start for a cumulative active-ms boundary (laps), skipping pauses. */
export function activeToElapsedSeconds(activeMs: number, startMs: number, pauses: readonly [number, number][]): number {
  let wall = startMs + activeMs;
  for (const [from, to] of pauses) if (from < wall) wall += to - from;
  return Math.max(0, (wall - startMs) / 1000);
}

export function buildSessionStreams(input: {
  startMs: number; endMs: number; packets: readonly SensorPacket[]; route?: SessionMapRoute | undefined; timeline?: RecordedTimeline | undefined;
}): SessionStreams {
  const { startMs, endMs } = input;
  const seconds = Math.max(0, Math.min(STREAM_MAX_SECONDS, Math.ceil((endMs - startMs) / 1000)));
  const active = new Array<boolean>(seconds).fill(true);
  for (const [from, to] of pauseIntervals(input.timeline, endMs)) {
    for (let s = Math.max(0, Math.floor((from - startMs) / 1000)); s < Math.min(seconds, Math.ceil((to - startMs) / 1000)); s++) active[s] = false;
  }
  const channels: Partial<Record<StreamChannel, (number | null)[]>> = {};
  const slot = (timestamp: number) => {
    const index = Math.floor((timestamp - startMs) / 1000);
    return index >= 0 && index < seconds && active[index] ? index : -1;
  };
  const put = (channel: StreamChannel, index: number, value: number) => {
    const series = channels[channel] ?? (channels[channel] = new Array<number | null>(seconds).fill(null));
    series[index] = value;
  };
  for (const packet of input.packets) {
    const index = slot(packet.timestamp);
    if (index < 0) continue;
    for (const [key, channel] of SENSOR_KEYS) {
      const value = packet.readings[key];
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) put(channel, index, channel === "speed" ? value * 3.6 : value);
    }
  }
  const points = input.route?.points ?? [];
  const sensorSpeed = !!channels.speed;
  for (const [i, point] of points.entries()) {
    const index = slot(point.timestamp);
    if (index < 0) continue;
    put("latitude", index, point.latitude);
    put("longitude", index, point.longitude);
    put("distance", index, point.distanceMeters / 1000);
    const previous = points[i - 1];
    const dt = previous ? (point.timestamp - previous.timestamp) / 1000 : 0;
    if (!sensorSpeed && previous && !point.gapBefore && dt > 0) put("speed", index, Math.max(0, point.distanceMeters - previous.distanceMeters) / dt * 3.6);
  }
  return { startMs, seconds, active, channels };
}

/** Gaps of at least `minimum` seconds inside active time, between a channel's first and last value. */
export function streamGaps(streams: SessionStreams, minimum = 2): StreamGap[] {
  const gaps: StreamGap[] = [];
  for (const channel of STREAM_CHANNELS) {
    const series = streams.channels[channel];
    if (!series || channel === "latitude" || channel === "longitude") continue;
    const first = series.findIndex((value) => value !== null);
    let last = series.length - 1;
    while (last >= 0 && series[last] === null) last--;
    let run = 0, runStart = 0;
    for (let s = first; s >= 0 && s <= last + 1; s++) {
      const missing = s <= last && series[s] === null && streams.active[s];
      if (missing) { if (!run) runStart = s; run++; }
      else { if (run >= minimum) gaps.push({ channel, start: runStart, seconds: run }); run = 0; }
    }
  }
  return gaps.sort((a, b) => a.start - b.start);
}

/** "2 short gaps: heart rate 4 s, power 2 s" · "No gaps". */
export function dataQualityLine(gaps: readonly StreamGap[]): string {
  if (!gaps.length) return "No gaps";
  const shown = gaps.slice(0, 3).map((gap) => `${STREAM_LABELS[gap.channel].label.toLowerCase()} ${gap.seconds} s`).join(", ");
  const short = gaps.every((gap) => gap.seconds < 60) ? "short " : "";
  return `${gaps.length} ${short}gap${gaps.length === 1 ? "" : "s"}: ${shown}${gaps.length > 3 ? ", …" : ""}`;
}

/** Channels with at least one value, in the fixed channel order. */
export function recordedChannels(streams: SessionStreams): StreamChannel[] {
  return STREAM_CHANNELS.filter((channel) => streams.channels[channel]?.some((value) => value !== null));
}

export function sessionWindow(entry: JournalEntry): { startMs: number; endMs: number } {
  const startMs = Date.parse(entry.startedAt);
  if (entry.kind === "session" && entry.schemaVersion === 3) return { startMs, endMs: Date.parse(entry.endedAt) };
  return { startMs, endMs: startMs + (entry.kind === "session" ? entry.durationSeconds * 1000 : 0) };
}

/** Mean of non-null values in [from, to); null when there are none. */
export function meanOf(series: readonly (number | null)[] | undefined, from = 0, to = series?.length ?? 0): number | null {
  if (!series) return null;
  let sum = 0, count = 0;
  for (let s = Math.max(0, from); s < Math.min(series.length, to); s++) { const v = series[s]; if (v !== null && v !== undefined) { sum += v; count++; } }
  return count ? sum / count : null;
}

export function maxOf(series: readonly (number | null)[] | undefined): number | null {
  let max: number | null = null;
  for (const v of series ?? []) if (v !== null && (max === null || v > max)) max = v;
  return max;
}

/** Downsample for a chart: bucket means, null when a bucket has no value (keeps gaps visible). */
export function downsample(series: readonly (number | null)[], buckets: number): (number | null)[] {
  if (series.length <= buckets) return [...series];
  const out: (number | null)[] = [];
  const size = series.length / buckets;
  for (let b = 0; b < buckets; b++) out.push(meanOf(series, Math.floor(b * size), Math.floor((b + 1) * size)));
  return out;
}
