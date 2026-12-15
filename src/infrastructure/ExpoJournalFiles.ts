import { File, Paths } from "expo-file-system";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import type { FileStore, SessionRepository } from "../contracts";
import type { JournalFilesPort , SensorPacket } from "../contracts/sessionData";
import { serializeEntry } from "../domain";
import { validateSensorPacket } from "../domain/sessionData";

type Kind = "record" | "route" | "sensors";

export class ExpoJournalFiles implements JournalFilesPort {
  constructor(private readonly journal: Pick<SessionRepository, "getById">, private readonly sensors: FileStore) {}

  async preview(id: string, kind: Kind): Promise<string> {
    const { content } = await this.load(id, kind);
    return content.length > 4_000 ? `${content.slice(0, 4_000)}\n\nPreview truncated. Share to export the full file.` : content;
  }

  async share(id: string, kind: Kind): Promise<void> {
    if (!(await isAvailableAsync())) throw new Error("File sharing is unavailable on this device.");
    const { name, content } = await this.load(id, kind);
    const file = new File(Paths.cache, name);
    file.create({ overwrite: true });
    await file.write(content);
    await shareAsync(file.uri, { dialogTitle: name, mimeType: kind === "route" ? "application/gpx+xml" : "application/json" });
  }

  async sensorPackets(id: string): Promise<readonly SensorPacket[]> {
    const entry = await this.journal.getById(id);
    if (!entry || entry.schemaVersion !== 3 || !entry.telemetry) return [];
    const saved: unknown = JSON.parse(await this.sensors.read(entry.telemetry.file));
    const packets = typeof saved === "object" && saved !== null && Array.isArray((saved as { packets?: unknown }).packets)
      ? (saved as { packets: unknown[] }).packets : [];
    for (const packet of packets) validateSensorPacket(packet);
    return packets as SensorPacket[];
  }

  private async load(id: string, kind: Kind) {
    const entry = await this.journal.getById(id);
    if (!entry || entry.provenance === "synthetic") throw new Error("This personal record is unavailable.");
    if (kind === "record") return { name: `${entry.id}.r${entry.revision}.json`, content: serializeEntry(entry) };
    if (kind === "route" && entry.schemaVersion !== 1 && entry.source.originalGpx)
      return { name: `${entry.id}.gpx`, content: entry.source.originalGpx };
    if (kind === "sensors" && entry.schemaVersion === 3 && entry.telemetry)
      return { name: entry.telemetry.file, content: await this.sensors.read(entry.telemetry.file) };
    throw new Error("This file was not recorded for the session.");
  }
}
