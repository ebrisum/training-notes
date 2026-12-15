/** One pass from saved data to everything the summary, the data screen and the session folder show. */
import type { JournalEntry } from "../contracts";
import type { SensorPacket } from "../contracts/sessionData";
import type { SessionMapRoute } from "./sessionMap";
import { buildSessionStreams, pauseIntervals, activeToElapsedSeconds, sessionWindow, streamGaps, type SessionStreams, type StreamGap } from "./sessionStreams";
import { lapRows, sessionMoments, type LapRow, type Moment } from "./sessionSummary";

export interface SessionAnalysis {
  readonly streams: SessionStreams | null;
  readonly gaps: readonly StreamGap[];
  readonly laps: readonly LapRow[];
  readonly moments: readonly Moment[];
  readonly devices: readonly string[];
  readonly pauses: readonly (readonly [number, number])[];
  /** Lap edges in elapsed seconds, 0 … end. */
  readonly lapEdges: readonly number[];
}

export function analyzeSession(entry: JournalEntry, route: SessionMapRoute, packets: readonly SensorPacket[]): SessionAnalysis {
  const { startMs, endMs } = sessionWindow(entry);
  const timeline = entry.kind === "session" && entry.schemaVersion === 3 ? entry.timeline : undefined;
  const streams = packets.length || route.points.length ? buildSessionStreams({ startMs, endMs, packets, route, timeline }) : null;
  const pauses = pauseIntervals(timeline, endMs);
  const lapEdges = [0, ...(timeline?.laps ?? []).map((lap) => activeToElapsedSeconds(lap, startMs, pauses)), Math.max(0, (endMs - startMs) / 1000)];
  const devices = [...new Set(packets.map((packet) => packet.deviceName).filter(Boolean))];
  if (route.points.length) devices.push("phone GPS");
  return {
    streams, gaps: streams ? streamGaps(streams) : [], laps: lapRows(entry, streams),
    moments: sessionMoments(streams, entry.kind === "session" ? entry.sport : "other"), devices, pauses, lapEdges,
  };
}
