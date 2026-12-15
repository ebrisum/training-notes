import type {
  FileStore,
  JournalEntry,
  SessionIndex,
  SessionRepository,
} from "../contracts";
import { CommittedWriteError, RevisionConflictError } from "../contracts";
import {
  filterEntries,
  parseEntry,
  serializeEntry,
  serializeMarkdown,
  validateEntry,
} from "../domain";

function copyEntry(entry: JournalEntry): JournalEntry {
  const tags = [...entry.tags];
  if (entry.schemaVersion === 1) return { ...entry, tags };
  if (entry.schemaVersion === 2)
    return { ...entry, tags, source: { ...entry.source } };
  return { ...entry, tags, source: { ...entry.source },
    ...(entry.studio ? { studio: JSON.parse(JSON.stringify(entry.studio)) as NonNullable<typeof entry.studio> } : {}),
    ...(entry.telemetry ? { telemetry: { ...entry.telemetry, channels: [...entry.telemetry.channels], means: { ...entry.telemetry.means } } } : {}) };
}

/** Owns canonical immutable revision files and recovers their SQL projection. */
export class FileSessionRepository implements SessionRepository {
  private ready: Promise<Map<string, JournalEntry>> | undefined;
  private visibility = new Map<string, { revision: number; archived: boolean }>();
  private queue: Promise<void> = Promise.resolve();
  constructor(
    private readonly files: FileStore,
    private readonly index: SessionIndex,
  ) {}
  async initialize(): Promise<void> {
    await this.open();
  }
  private open(): Promise<Map<string, JournalEntry>> {
    this.ready ??= this.recover().catch((error) => {
      this.ready = undefined;
      throw error;
    });
    return this.ready;
  }
  private async readCanonical(
    names: readonly string[],
  ): Promise<Map<string, JournalEntry>> {
    const latest = new Map<string, JournalEntry>();
    const canonicalNames = names.filter((name) => name.endsWith(".json"));
    const readNext = async (start: number) => {
      for (let offset = start; offset < canonicalNames.length; offset += 4) {
        const name = canonicalNames[offset]!;
        const entry = parseEntry(await this.files.read(name));
        if (name !== `${entry.id}.r${entry.revision}.json`)
          throw new Error(`Canonical filename mismatch: ${name}`);
        const prior = latest.get(entry.id);
        if (!prior || entry.revision > prior.revision)
          latest.set(entry.id, entry);
      }
    };
    const readers = await Promise.allSettled([0, 1, 2, 3].map(readNext));
    for (const reader of readers) {
      if (reader.status === "rejected") throw reader.reason;
    }
    return latest;
  }
  private async recover(): Promise<Map<string, JournalEntry>> {
    await this.index.initialize();
    const names = await this.files.list();
    const latest = await this.readCanonical(names);
    const existing = new Set(names);
    this.visibility = new Map();
    const markers = /^([A-Za-z0-9_-]{1,100})\.r([1-9][0-9]*)\.visibility$/;
    for (const name of names) {
      if (!name.endsWith(".visibility")) continue;
      const match = markers.exec(name);
      if (!match || !latest.has(match[1]!) || !Number.isSafeInteger(Number(match[2]))) throw new Error("Invalid journal visibility marker");
      const id = match[1]!;
      const revision = Number(match[2]);
      if (revision <= (this.visibility.get(id)?.revision ?? 0)) continue;
      const content = await this.files.read(name);
      if (content !== "archived\n" && content !== "visible\n") throw new Error("Invalid journal visibility record");
      this.visibility.set(id, { revision, archived: content === "archived\n" });
    }
    const entries = this.visible(latest);
    // An interrupted write can leave a canonical revision without its projections.
    for (const entry of entries) {
      await this.writeSidecars(entry, existing);
    }
    if (!(await this.index.matches?.(entries)))
      await this.index.rebuild(entries);
    return latest;
  }
  private async writeSidecars(
    entry: JournalEntry,
    existing?: ReadonlySet<string>,
  ) {
    const base = `${entry.id}.r${entry.revision}`;
    if (!existing?.has(`${base}.md`))
      await this.files.writeAtomic(`${base}.md`, serializeMarkdown(entry));
    if (
      entry.schemaVersion !== 1 &&
      entry.source.originalGpx !== null &&
      !existing?.has(`${base}.gpx`)
    )
      await this.files.writeAtomic(`${base}.gpx`, entry.source.originalGpx);
  }
  async list(): Promise<readonly JournalEntry[]> {
    const latest = await this.afterWrites();
    return filterEntries(this.visible(latest).map(copyEntry), "");
  }
  async getById(id: string): Promise<JournalEntry | null> {
    const entry = (await this.afterWrites()).get(id);
    return entry && !this.visibility.get(id)?.archived ? copyEntry(entry) : null;
  }
  async listArchived(): Promise<readonly JournalEntry[]> {
    return filterEntries([...((await this.afterWrites()).values())].filter((entry) => this.visibility.get(entry.id)?.archived).map(copyEntry), "");
  }

  setArchived(id: string, expectedRevision: number, archived: boolean): Promise<void> {
    const operation = this.queue.then(async () => {
      const latest = await this.open();
      const entry = latest.get(id);
      if (!entry || entry.provenance === "synthetic" || entry.revision !== expectedRevision) throw new RevisionConflictError();
      const previous = this.visibility.get(id);
      if ((previous?.archived ?? false) === archived) return;
      const revision = (previous?.revision ?? 0) + 1;
      try {
        await this.files.writeAtomic(`${id}.r${revision}.visibility`, archived ? "archived\n" : "visible\n");
        this.visibility.set(id, { revision, archived });
        await this.index.rebuild(this.visible(latest));
      } catch (error) {
        this.ready = undefined;
        throw error;
      }
    });
    this.queue = operation.catch(() => undefined);
    return operation;
  }

  private visible(latest: ReadonlyMap<string, JournalEntry>): JournalEntry[] {
    return [...latest.values()].filter(({ id }) => !this.visibility.get(id)?.archived);
  }
  private async afterWrites() {
    await this.queue;
    return this.open();
  }
  save(input: JournalEntry, expectedRevision?: number): Promise<void> {
    const operation = this.queue.then(async () => {
      const latest = await this.open();
      validateEntry(input);
      const entry = copyEntry(input);
      const prior = latest.get(entry.id);
      if (this.visibility.get(entry.id)?.archived) throw new RevisionConflictError("Restore this entry before saving changes.");
      if (prior && expectedRevision !== prior.revision)
        throw new RevisionConflictError();
      if (!prior && expectedRevision !== undefined && expectedRevision !== 0)
        throw new RevisionConflictError();
      if (entry.revision !== (prior?.revision ?? 0) + 1)
        throw new Error("Revision must advance exactly once");
      try {
        await this.files.writeAtomic(
          `${entry.id}.r${entry.revision}.json`,
          serializeEntry(entry),
        );
      } catch (error) {
        this.ready = undefined;
        throw error;
      }
      try {
        await this.writeSidecars(entry);
        await this.index.upsert(entry);
        latest.set(entry.id, entry);
      } catch (error) {
        this.ready = undefined;
        throw new CommittedWriteError(entry.id, entry.revision, error);
      }
    });
    this.queue = operation.catch(() => undefined);
    return operation;
  }
}
