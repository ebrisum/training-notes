import type { Clock, JournalEntry, SessionRepository, SourceAdapter } from "../contracts";
import type { SensorPacket } from "../contracts/sessionData";
import type { ExportFormat, SavedMoment, SessionFileName, SessionFolderPort, SessionFolderStorage, SessionFolderView } from "../contracts/sessionFolder";
import { utf8ByteLength } from "../domain/data";
import { encodeFit } from "../domain/fitEncoder";
import { analyzeSession, type SessionAnalysis } from "../domain/sessionAnalysis";
import { EXPORT_FILES, SESSION_FILE_NAMES, SESSION_FILE_ROLES, notesMarkdown, parseFolderIndex, parseSavedMoments, sessionFolderName, sessionJson, streamsCsv } from "../domain/sessionFiles";
import { buildSessionMapRoute } from "../domain/sessionMap";

/**
 * Keeps one folder per session (SPEC §7). The original file is written once and never rewritten;
 * streams.csv and route.gpx are derived once; notes.md and session.json follow the latest revision.
 */
export class SessionFolderService implements SessionFolderPort {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly journal: Pick<SessionRepository, "getById">,
    private readonly packets: (entryId: string) => Promise<readonly SensorPacket[]>,
    private readonly gpx: Pick<SourceAdapter, "parse"> | undefined,
    private readonly storage: SessionFolderStorage,
    private readonly clock: Clock,
  ) {}

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async entry(entryId: string): Promise<JournalEntry> {
    const entry = await this.journal.getById(entryId);
    if (!entry || entry.kind !== "session" || entry.provenance === "synthetic") throw new Error("This session’s files are unavailable.");
    return entry;
  }

  private async folderFor(entry: JournalEntry, create: boolean): Promise<string | null> {
    const index = parseFolderIndex(await this.storage.read(null, "index.json"));
    const known = index.folders[entry.id];
    if (known || !create) return known ?? null;
    const taken = new Set([...Object.values(index.folders), ...(await this.storage.listFolders())]);
    const folder = sessionFolderName(entry.localDate, entry.title, taken);
    await this.storage.write(null, "index.json", JSON.stringify({ version: 1, folders: { ...index.folders, [entry.id]: folder } }, null, 2));
    return folder;
  }

  private async analysis(entry: JournalEntry): Promise<SessionAnalysis> {
    const gpx = entry.kind === "session" && entry.schemaVersion !== 1 ? entry.source.originalGpx : null;
    let route = buildSessionMapRoute([]);
    if (gpx && this.gpx) route = buildSessionMapRoute(this.gpx.parse({ name: "route.gpx", content: gpx, byteLength: utf8ByteLength(gpx) }).observations);
    return analyzeSession(entry, route, await this.packets(entry.id));
  }

  private fit(entry: JournalEntry, analysis: SessionAnalysis): Uint8Array | null {
    if (entry.kind !== "session" || !analysis.streams) return null;
    const recorded = entry.schemaVersion === 3 ? entry : null;
    return encodeFit({
      startMs: analysis.streams.startMs, endMs: analysis.streams.startMs + analysis.streams.seconds * 1000, activeSeconds: entry.durationSeconds,
      sport: recorded?.studio?.activity ?? entry.sport, distanceMeters: entry.distanceMeters, streams: analysis.streams,
      pauses: analysis.pauses, lapEdges: analysis.lapEdges,
    });
  }

  prepare(entryId: string): Promise<SessionFolderView> {
    return this.serialize(async () => {
      const entry = await this.entry(entryId);
      const folder = (await this.folderFor(entry, true))!;
      const present = new Set((await this.storage.list(folder)).map((file) => file.name));
      const analysis = await this.analysis(entry);
      const gpx = entry.kind === "session" && entry.schemaVersion !== 1 ? entry.source.originalGpx : null;
      if (entry.provenance === "recorded" && !present.has("original.fit")) {
        const fit = this.fit(entry, analysis);
        if (fit) await this.storage.write(folder, "original.fit", fit);
      }
      if (entry.provenance === "imported" && gpx && !present.has("original.gpx")) await this.storage.write(folder, "original.gpx", gpx);
      if (analysis.streams && !present.has("streams.csv")) await this.storage.write(folder, "streams.csv", streamsCsv(analysis.streams));
      const outdoor = !(entry.kind === "session" && entry.schemaVersion === 3 && entry.source.mode === "indoor");
      if (gpx && outdoor && !present.has("route.gpx")) await this.storage.write(folder, "route.gpx", gpx);
      await this.storage.write(folder, "notes.md", notesMarkdown(entry));
      const saved = parseSavedMoments(await this.storage.read(folder, "saved-moments.json"));
      const names = (await this.storage.list(folder)).map((file) => file.name).filter((name) => name !== "session.json");
      await this.storage.write(folder, "session.json", sessionJson({ entry, folder, streams: analysis.streams, gaps: analysis.gaps, laps: analysis.laps,
        moments: analysis.moments, saved, devices: analysis.devices, files: [...names, "session.json"].sort(), generatedAt: this.clock.now() }));
      const files = (await this.storage.list(folder))
        .filter((file): file is { name: SessionFileName; bytes: number | null } => (SESSION_FILE_NAMES as readonly string[]).includes(file.name))
        .sort((a, b) => SESSION_FILE_NAMES.indexOf(a.name) - SESSION_FILE_NAMES.indexOf(b.name))
        .map((file) => ({ ...file, role: SESSION_FILE_ROLES[file.name] }));
      return { folder, files };
    });
  }

  async savedMoments(entryId: string): Promise<readonly SavedMoment[]> {
    const folder = await this.folderFor(await this.entry(entryId), false);
    return folder ? parseSavedMoments(await this.storage.read(folder, "saved-moments.json")) : [];
  }

  saveMoment(entryId: string, start: number, end: number, label: string): Promise<SavedMoment> {
    return this.serialize(async () => {
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || start < 0) throw new Error("Choose a range on the chart first.");
      const folder = (await this.folderFor(await this.entry(entryId), true))!;
      const saved = parseSavedMoments(await this.storage.read(folder, "saved-moments.json"));
      if (saved.length >= 500) throw new Error("This session already has the maximum number of saved moments.");
      const moment: SavedMoment = { id: `m${saved.length + 1}-${Math.round(start)}`, start: Math.round(start), end: Math.round(end), label: label.trim().slice(0, 120) || "Moment", savedAt: this.clock.now() };
      await this.storage.write(folder, "saved-moments.json", JSON.stringify([...saved, moment], null, 2) + "\n");
      return moment;
    });
  }

  async exportFile(entryId: string, format: ExportFormat): Promise<void> {
    const view = await this.prepare(entryId);
    const has = (name: SessionFileName) => view.files.some((file) => file.name === name);
    const mime = EXPORT_FILES[format].mime;
    if (format === "fit") {
      if (has("original.fit")) return this.storage.share(view.folder, "original.fit", mime);
      const entry = await this.entry(entryId);
      const fit = this.fit(entry, await this.analysis(entry));
      if (!fit) throw new Error("This session has no per-second data to write as FIT.");
      return this.storage.shareGenerated(`${view.folder}.fit`, fit, mime);
    }
    const name: SessionFileName | null = format === "csv" ? (has("streams.csv") ? "streams.csv" : null)
      : format === "gpx" ? (has("route.gpx") ? "route.gpx" : has("original.gpx") ? "original.gpx" : null) : "session.json";
    if (!name) throw new Error(format === "csv" ? "Nothing was recorded per second for this session." : "This session has no route.");
    return this.storage.share(view.folder, name, mime);
  }

  async saveToFiles(entryId: string): Promise<"saved" | "cancelled"> {
    if (!this.storage.saveToFiles) throw new Error("Saving to Files is unavailable on this device.");
    const view = await this.prepare(entryId);
    return this.storage.saveToFiles(view.folder);
  }

  forget(entryId: string): Promise<void> {
    return this.serialize(async () => {
      const index = parseFolderIndex(await this.storage.read(null, "index.json"));
      const folder = index.folders[entryId];
      if (!folder) return;
      await this.storage.removeFolder(folder);
      const { [entryId]: _removed, ...rest } = index.folders;
      void _removed;
      await this.storage.write(null, "index.json", JSON.stringify({ version: 1, folders: rest }, null, 2));
    });
  }
}
