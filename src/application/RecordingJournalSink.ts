import { journalSport, profileName } from "../domain/activityProfile";
import type { RecordedTrainingSession, SessionRepository } from "../contracts";
import type { RecordingState } from "../contracts/recording";
import type { RecordedTelemetry } from "../contracts/sessionData";
import { localDateAt } from "../domain";
import {
  recordingActiveMs,
  recordingDistanceMeters,
  recordingPointsContinuous,
} from "../domain/recording";

function routeGpx(points: RecordingState["points"]): string | null {
  if (!points.length) return null;
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Training Notes" xmlns="http://www.topografix.com/GPX/1/1"><trk>',
  ];
  let prior: RecordingState["points"][number] | undefined;
  for (const point of points) {
    if (!prior || !recordingPointsContinuous(prior, point)) {
      if (prior) xml.push("</trkseg>");
      xml.push("<trkseg>");
    }
    xml.push(
      `<trkpt lat="${point.latitude.toFixed(7)}" lon="${point.longitude.toFixed(7)}"><time>${new Date(point.timestamp).toISOString()}</time></trkpt>`,
    );
    prior = point;
  }
  xml.push("</trkseg></trk></gpx>");
  return xml.join("");
}

export class RecordingJournalSink {
  constructor(
    private readonly journal: SessionRepository,
    private readonly timeZone: string,
    private readonly sessionCompleted?: (id: string, revision: number) => Promise<void>,
    private readonly sensors?: {
      finalize(recordingId: string, entryId: string, startedAt: number, cutoff: number): Promise<RecordedTelemetry | undefined>;
      release(recordingId: string): Promise<void>;
    },
  ) {}

  async save(state: RecordingState): Promise<string> {
    if (state.status !== "finishing" || state.cutoff === null)
      throw new Error("The recording is not ready to save.");
    const id = `record-${state.id}`;
    const startedAt = new Date(state.startedAt).toISOString();
    const endedAt = new Date(state.cutoff).toISOString();
    const timeZone = state.timeZone ?? this.timeZone;
    const originalGpx = routeGpx(state.points);
    const studio = state.setup;
    const prior = await this.journal.getById(id);
    if (prior) {
      if (
        prior.schemaVersion === 3 &&
        prior.startedAt === startedAt &&
        prior.endedAt === endedAt &&
        prior.tags.includes("off_day") === (state.offDay === true) &&
        prior.source.mode === state.mode &&
        JSON.stringify(prior.studio) === JSON.stringify(studio) &&
        prior.source.originalGpx === originalGpx
      )
        return this.finishCommitted(state.id, prior);
      throw new Error("An existing Journal record has the same ID.");
    }
    const telemetry = await this.sensors?.finalize(state.id, id, state.startedAt, state.cutoff);
    const validMean = (value: number | undefined) => value !== undefined && value >= 0 ? value : null;
    const entry: RecordedTrainingSession = {
      schemaVersion: 3,
      provenance: "recorded",
      durationBasis: "active",
      kind: "session",
      id,
      startedAt,
      endedAt,
      localDate: localDateAt(startedAt, timeZone),
      timeZone,
      title: studio?.workout?.title ?? profileName({ sport: studio?.activity ?? (studio?.sport === "run" ? "run" : "ride"), environment: state.mode }),
      sport: studio?.activity ? journalSport(studio.activity) : studio?.sport ?? "bike",
      revision: 1,
      notes: "",
      tags: [...new Set([
        ...(state.offDay === true ? ["off_day"] : []),
        ...(studio && studio.effort !== "any" ? [studio.effort] : []),
        ...(studio?.workout?.labels ?? []).filter((label) => label.toLowerCase() !== "off_day"),
      ])].slice(0, 20),
      ...(studio ? { studio } : {}),
      durationSeconds: Math.floor(
        recordingActiveMs(state, state.cutoff) / 1000,
      ),
      elapsedDurationSeconds: Math.floor(
        (state.cutoff - state.startedAt) / 1000,
      ),
      distanceMeters: recordingDistanceMeters(state),
      averagePowerWatts: validMean(telemetry?.means.powerWatts),
      averageHeartRateBpm: validMean(telemetry?.means.heartRateBpm),
      ...(telemetry ? { telemetry } : {}),
      source: {
        adapterVersion: "gps-route-1",
        mode: state.mode,
        pointCount: state.points.length,
        lapCount: state.laps.length,
        originalGpx,
      },
    };
    await this.journal.save(entry, 0);
    return this.finishCommitted(state.id, entry);
  }

  private async finishCommitted(recordingId: string, entry: RecordedTrainingSession): Promise<string> {
    await this.sensors?.release(recordingId).catch(() => undefined);
    return this.notifyCompleted(entry);
  }

  private async notifyCompleted(entry: RecordedTrainingSession): Promise<string> {
    try {
      await this.sessionCompleted?.(entry.id, entry.revision);
    } catch {
      // Recording is already canonical. Its saved-session detail view can retry
      // the rule queue, including after an interrupted finishing-state cleanup.
    }
    return entry.id;
  }
}
