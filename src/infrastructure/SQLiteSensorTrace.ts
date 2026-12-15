import type { Database, FileStore } from "../contracts";
import type { RecordedTelemetry, SensorPacket } from "../contracts/sessionData";
import { sensorPacketLimit, summarizeSensorTrace, validateSensorPacket } from "../domain/sessionData";

export const recordingSensorSchema = `
  CREATE TABLE IF NOT EXISTS recording_sensor_packets (
    recording_id TEXT NOT NULL, ordinal INTEGER NOT NULL, payload TEXT, PRIMARY KEY (recording_id, ordinal)
  );
  CREATE TRIGGER IF NOT EXISTS remove_finished_sensor_packets AFTER DELETE ON active_recording
  BEGIN
    DELETE FROM recording_sensor_packets WHERE recording_id = json_extract(OLD.payload, '$.id');
  END;
`;

export class SQLiteSensorTrace {
  private pending: Promise<void> = Promise.resolve();
  private queued = 0;
  private lastLoss: number | undefined;
  private lossQueued = false;

  constructor(
    private readonly database: () => Promise<Database>,
    private readonly files: FileStore,
    private readonly schedule?: (work: () => Promise<void>) => Promise<void>,
  ) {}

  capture(packet: SensorPacket): void {
    validateSensorPacket(packet);
    if (this.queued >= 2000) {
      if (!this.lossQueued) {
        this.lossQueued = true;
        this.submit(() => this.persistLoss(packet.timestamp)).finally(() => { this.lossQueued = false; }).catch(() => undefined);
      }
      return;
    }
    this.queued++;
    const payload = JSON.stringify(packet);
    this.submit(async () => {
      try {
        await (await this.database()).execute(`WITH active AS (
        SELECT json_extract(payload, '$.id') AS session FROM active_recording
        WHERE slot = 1 AND json_extract(payload, '$.status') = 'recording'
          AND json_extract(payload, '$.activeSince') <= ?
      ), next AS (
        SELECT session, (SELECT COALESCE(MAX(ordinal), 0) + 1 FROM recording_sensor_packets WHERE recording_id = active.session) AS ordinal FROM active
      ) INSERT INTO recording_sensor_packets (recording_id, ordinal, payload)
        SELECT session, ordinal, CASE WHEN ordinal <= ? THEN ? ELSE NULL END FROM next WHERE ordinal <= ?`,
        [packet.timestamp, sensorPacketLimit, payload, sensorPacketLimit + 1]);
      } catch {
        await this.persistLoss(packet.timestamp);
      } finally {
        this.queued--;
      }
    });
  }

  private submit(work: () => Promise<void>): Promise<void> {
    this.pending = (this.schedule ? this.schedule(work) : this.pending.then(work)).catch(() => undefined);
    return this.pending;
  }

  private async persistLoss(timestamp: number): Promise<void> {
    try {
      await (await this.database()).execute(`INSERT OR IGNORE INTO recording_sensor_packets (recording_id, ordinal, payload)
        SELECT json_extract(payload, '$.id'), 0, NULL FROM active_recording
        WHERE slot = 1 AND json_extract(payload, '$.status') = 'recording'
          AND json_extract(payload, '$.activeSince') <= ?`, [timestamp]);
    } catch {
      this.lastLoss = Math.max(timestamp, this.lastLoss ?? 0);
    }
  }

  async finalize(recordingId: string, entryId: string, startedAt: number, cutoff: number): Promise<RecordedTelemetry | undefined> {
    await this.pending;
    const rows = await (await this.database()).query<{ payload: string | null }>(
      "SELECT payload FROM recording_sensor_packets WHERE recording_id = ? ORDER BY ordinal", [recordingId]);
    const packets: SensorPacket[] = [];
    for (const { payload } of rows) {
      if (payload === null) continue;
      const packet: unknown = JSON.parse(payload);
      validateSensorPacket(packet);
      packets.push(packet);
    }
    const lostDuringRecording = this.lastLoss !== undefined && this.lastLoss >= startedAt && this.lastLoss <= cutoff;
    const truncated = lostDuringRecording || rows.some(({ payload }) => payload === null);
    if (!packets.length && !truncated) return undefined;
    const summary = summarizeSensorTrace(entryId, packets, truncated);
    await this.files.writeAtomic(summary.file, JSON.stringify({ schemaVersion: 1, entryId, truncated, packets }) + "\n");
    return summary;
  }

  /** Puts a saved trace back under a reopened recording (Undo after Finish). */
  async restore(file: string, recordingId: string): Promise<void> {
    await this.pending;
    const saved: unknown = JSON.parse(await this.files.read(file));
    const packets = typeof saved === "object" && saved !== null && Array.isArray((saved as { packets?: unknown }).packets)
      ? (saved as { packets: unknown[] }).packets : [];
    const database = await this.database();
    await database.transaction(async (tx) => {
      await tx.execute("DELETE FROM recording_sensor_packets WHERE recording_id = ?", [recordingId]);
      let ordinal = 0;
      for (const packet of packets.slice(0, sensorPacketLimit)) {
        validateSensorPacket(packet);
        await tx.execute("INSERT INTO recording_sensor_packets (recording_id, ordinal, payload) VALUES (?, ?, ?)", [recordingId, ++ordinal, JSON.stringify(packet)]);
      }
    });
  }

  async release(recordingId: string): Promise<void> {
    await this.pending;
    await (await this.database()).execute("DELETE FROM recording_sensor_packets WHERE recording_id = ?", [recordingId]);
  }
}
