import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  Clock,
  ContentHasher,
  Database,
  FileStore,
  IdGenerator,
  ImportFile,
  JournalEntry,
  SqlValue,
} from "../src/contracts";
import {
  GpxImportService,
  JournalCommandService,
  LocalDataReader,
} from "../src/application";
import { FileSessionRepository } from "../src/infrastructure/FileSessionRepository";
import { SQLiteSessionIndex } from "../src/infrastructure/SQLiteSessionIndex";
import { GpxSourceAdapter } from "../src/infrastructure/GpxSourceAdapter";

const fixtureRoot = path.join(process.cwd(), "tests", "fixtures", "wave1");
async function fixture(name = "synthetic-segmented.gpx"): Promise<ImportFile> {
  const content = await readFile(path.join(fixtureRoot, name), "utf8");
  return { name, content, byteLength: Buffer.byteLength(content, "utf8") };
}
function source(content: string, name = "synthetic-generated.gpx"): ImportFile {
  return { name, content, byteLength: Buffer.byteLength(content, "utf8") };
}
const hash = (content: string) =>
  createHash("sha256").update(content, "utf8").digest("hex");
const hasher: ContentHasher = {
  async sha256(content) {
    return hash(content);
  },
};
class QAClock implements Clock {
  instant = "2026-12-03T08:00:00.000Z";
  now() {
    return this.instant;
  }
}
class QAIds implements IdGenerator {
  private sequence = 0;
  next() {
    return `synthetic-qa-${++this.sequence}`;
  }
}

/** Independent contract adapter: real temp disk, immutable revision writes, no Expo mocks. */
class DiskFiles implements FileStore {
  failNextExtension: string | null = null;
  constructor(readonly directory: string) {}
  private file(name: string) {
    if (!/^[A-Za-z0-9_-]+\.r[1-9][0-9]*\.(json|md|gpx)$/.test(name))
      throw new Error("Unsafe test adapter filename");
    return path.join(this.directory, name);
  }
  async list() {
    await mkdir(this.directory, { recursive: true });
    return (await readdir(this.directory)).filter(
      (name) => !name.endsWith(".tmp"),
    );
  }
  read(name: string) {
    return readFile(this.file(name), "utf8");
  }
  async writeAtomic(name: string, content: string) {
    await mkdir(this.directory, { recursive: true });
    if (this.failNextExtension && name.endsWith(this.failNextExtension)) {
      this.failNextExtension = null;
      throw new Error("Synthetic disk write failure");
    }
    const destination = this.file(name);
    try {
      const existing = await readFile(destination, "utf8");
      if (existing !== content) throw new Error("Immutable revision differs");
      return;
    } catch (error) {
      if (!(
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ))
        throw error;
    }
    const temporary = `${destination}.tmp`;
    await writeFile(temporary, content, "utf8");
    await rename(temporary, destination);
  }
}
class DiskDatabase implements Database {
  readonly native: DatabaseSync;
  constructor(file: string) {
    this.native = new DatabaseSync(file);
  }
  async execute(sql: string, parameters: readonly SqlValue[] = []) {
    this.native.prepare(sql).run(...parameters);
  }
  async query<T>(
    sql: string,
    parameters: readonly SqlValue[] = [],
  ): Promise<readonly T[]> {
    return this.native.prepare(sql).all(...parameters) as T[];
  }
  async transaction(work: (database: Database) => Promise<void>) {
    this.native.exec("BEGIN");
    try {
      await work(this);
      this.native.exec("COMMIT");
    } catch (error) {
      this.native.exec("ROLLBACK");
      throw error;
    }
  }
}
async function environment() {
  const prefix = path.join(tmpdir(), "training-notes-wave1-qa-");
  const root = await mkdtemp(prefix);
  const databasePath = path.join(root, "index.sqlite");
  const files = new DiskFiles(path.join(root, "entries"));
  let database = new DiskDatabase(databasePath);
  let repository = new FileSessionRepository(
    files,
    new SQLiteSessionIndex(database),
  );
  await repository.initialize();
  const clock = new QAClock();
  const ids = new QAIds();
  const importer = () =>
    new GpxImportService(
      repository,
      new GpxSourceAdapter(),
      hasher,
      clock,
      ids,
    );
  const commands = () => new JournalCommandService(repository, clock, ids);
  return {
    root,
    files,
    clock,
    importer,
    commands,
    get repository() {
      return repository;
    },
    get database() {
      return database;
    },
    async restart(deleteIndex = false) {
      database.native.close();
      if (deleteIndex) await rm(databasePath, { force: true });
      database = new DiskDatabase(databasePath);
      repository = new FileSessionRepository(
        files,
        new SQLiteSessionIndex(database),
      );
      await repository.initialize();
    },
    async close() {
      database.native.close();
      const resolved = path.resolve(root);
      assert.ok(
        resolved.startsWith(path.resolve(prefix)),
        "Cleanup stays in the explicitly generated QA temp directory",
      );
      await rm(resolved, { recursive: true, force: true });
    },
  };
}

const query = {
  fromLocalDate: "2026-12-03",
  toLocalDateExclusive: "2026-12-04",
  limit: 500,
} as const;

test("QA T01/T02/T03 software: import confirmation, real-disk restart and index deletion preserve source and missing values", async () => {
  const env = await environment();
  try {
    const file = await fixture();
    const importer = env.importer();
    const preview = await importer.preview(file, {
      sport: "bike",
      timeZone: "Europe/Amsterdam",
    });
    assert.equal(
      (await env.repository.list()).length,
      0,
      "Preview is not installation",
    );
    assert.equal(preview.pointCount, 4);
    assert.equal(preview.segmentCount, 2);
    assert.equal(
      preview.entry.localDate,
      "2026-12-03",
      "UTC midnight does not replace original local day",
    );
    assert.equal(preview.entry.averageHeartRateBpm, null);
    assert.equal(preview.entry.averagePowerWatts, null);
    assert.ok(
      preview.entry.distanceMeters !== null &&
        preview.entry.distanceMeters > 0 &&
        preview.entry.distanceMeters < 1000,
      "Distance excludes the long inter-segment jump",
    );
    const committed = await importer.commit(preview.draftId);
    assert.equal(committed.status, "imported");
    assert.equal(committed.entry.schemaVersion, 2);
    assert.equal(committed.entry.provenance, "imported");
    if (committed.entry.schemaVersion !== 2)
      throw new Error("Expected imported source record");
    assert.equal(committed.entry.source.originalGpx, file.content);
    assert.equal(committed.entry.source.sha256, hash(file.content));
    const rawPath = path.join(
      env.files.directory,
      `${committed.entry.id}.r1.gpx`,
    );
    assert.deepEqual(
      await readFile(rawPath),
      Buffer.from(file.content, "utf8"),
      "Original UTF-8 content survives the actual filesystem",
    );
    const edited = await env.commands().updateNotes(
      committed.entry.id,
      committed.entry.revision,
      "Synthetic private reflection",
    );
    const before = await new LocalDataReader(env.repository).query(query);
    await env.restart(true);
    const after = await new LocalDataReader(env.repository).query(query);
    assert.deepEqual(after, before);
    assert.equal(after.coverage, "unknown");
    assert.deepEqual(after.entries, [
      {
        id: committed.entry.id,
        revision: edited.revision,
        sport: "bike",
        localDate: "2026-12-03",
        startedAt: committed.entry.startedAt,
        durationBasis: "elapsed",
        durationSeconds: committed.entry.durationSeconds,
        distanceMeters: committed.entry.distanceMeters,
        averagePowerWatts: null,
        averageHeartRateBpm: null,
      },
    ]);
    assert.equal(
      (
        await env.database.query<{ total: number }>(
          "SELECT COUNT(*) AS total FROM entries",
        )
      )[0]?.total,
      1,
    );
    assert.deepEqual(
      await readFile(rawPath),
      Buffer.from(file.content, "utf8"),
    );
    const duplicateOwner = env.importer();
    const duplicate = await duplicateOwner.preview(
      await fixture("synthetic-segmented-lexical-copy.gpx"),
      { sport: "bike", timeZone: "Europe/Amsterdam" },
    );
    assert.equal(
      duplicate.duplicateEntryId,
      committed.entry.id,
      "Lexical changes do not duplicate the same activity",
    );
    assert.equal(
      (await duplicateOwner.commit(duplicate.draftId)).status,
      "duplicate",
    );
    assert.equal((await env.repository.list()).length, 1);
    assert.equal(
      hash(await readFile(rawPath, "utf8")),
      hash(file.content),
      "Duplicate import cannot replace the original source",
    );
  } finally {
    await env.close();
  }
});

test("QA commands/query: manual records, optimistic edits, local half-open ranges and full matching revision", async () => {
  const env = await environment();
  try {
    const commands = env.commands();
    const note = await commands.create({
      kind: "note",
      title: "Synthetic note",
      notes: "Original",
      tags: [],
      timeZone: "Europe/Amsterdam",
    });
    assert.equal(note.provenance, "manual");
    const first = await commands.create({
      kind: "session",
      title: "Synthetic older ride",
      notes: "",
      tags: ["endurance", "outdoor"],
      startedAt: "2026-12-02T23:30:00Z",
      timeZone: "Europe/Amsterdam",
      sport: "bike",
      durationSeconds: 1800,
      distanceMeters: null,
      averagePowerWatts: null,
      averageHeartRateBpm: null,
    });
    const newer = await commands.create({
      kind: "session",
      title: "Synthetic newer ride",
      notes: "",
      tags: ["endurance", "outdoor"],
      startedAt: "2026-12-03T10:00:00Z",
      timeZone: "Europe/Amsterdam",
      sport: "bike",
      durationSeconds: 1200,
      distanceMeters: 5000,
      averagePowerWatts: null,
      averageHeartRateBpm: null,
    });
    await commands.create({
      kind: "session",
      title: "Synthetic next local day",
      notes: "",
      tags: ["endurance", "outdoor"],
      startedAt: "2026-12-03T23:30:00Z",
      timeZone: "Europe/Amsterdam",
      sport: "bike",
      durationSeconds: 1200,
      distanceMeters: null,
      averagePowerWatts: null,
      averageHeartRateBpm: null,
    });
    await commands.create({
      kind: "session",
      title: "Synthetic run",
      notes: "",
      tags: ["endurance"],
      startedAt: "2026-12-03T09:00:00Z",
      timeZone: "Europe/Amsterdam",
      sport: "run",
      durationSeconds: 900,
      distanceMeters: 3000,
      averagePowerWatts: null,
      averageHeartRateBpm: null,
    });
    const reader = new LocalDataReader(env.repository);
    const filtered = {
      ...query,
      sport: "bike" as const,
      tags: ["endurance", "outdoor"],
      limit: 1,
    };
    const before = await reader.query(filtered);
    assert.equal(before.entries.length, 1);
    assert.equal(before.entries[0]?.id, newer.id);
    assert.equal(before.entries[0]?.durationBasis, "reported");
    assert.equal(before.truncated, true);
    const updatedNote = await commands.updateNotes(note.id, 1, "Revised");
    assert.equal(updatedNote.revision, 2);
    await assert.rejects(
      () => commands.updateNotes(note.id, 1, "Stale overwrite"),
      /revision|conflict/i,
    );
    await commands.updateNotes(first.id, 1, "Changed outside the first page");
    const after = await reader.query(filtered);
    assert.notEqual(
      after.inputRevision,
      before.inputRevision,
      "Revision includes all matching inputs, not only the first page",
    );
    assert.deepEqual(after.entries, before.entries);
    const all = await reader.query({ ...filtered, limit: 500 });
    assert.equal(all.entries.length, 2);
    assert.ok(
      all.entries.every(
        (entry) => entry.localDate === "2026-12-03" && entry.sport === "bike",
      ),
    );
    await assert.rejects(() => reader.query({ ...query, limit: 501 }));
    await assert.rejects(() =>
      reader.query({ ...query, fromLocalDate: "2026-02-30" }),
    );
    await env.restart(true);
    assert.equal((await env.repository.getById(note.id))?.notes, "Revised");
    assert.ok(
      (await readdir(env.files.directory)).includes(`${note.id}.r1.json`),
      "Earlier note revisions remain present",
    );
  } finally {
    await env.close();
  }
});

test("QA drafts: cancellation, expiry, replacement and concurrent confirmation never create duplicate records", async () => {
  const env = await environment();
  try {
    const importer = env.importer();
    const file = await fixture();
    const canceled = await importer.preview(file, {
      sport: "bike",
      timeZone: "UTC",
    });
    importer.cancel(canceled.draftId);
    await assert.rejects(() => importer.commit(canceled.draftId));
    const expired = await importer.preview(file, {
      sport: "bike",
      timeZone: "UTC",
    });
    env.clock.instant = "2026-12-03T08:11:00.000Z";
    await assert.rejects(
      () => importer.commit(expired.draftId),
      /expir|draft/i,
    );
    const replaced = await importer.preview(file, {
      sport: "bike",
      timeZone: "UTC",
    });
    const current = await importer.preview(file, {
      sport: "bike",
      timeZone: "UTC",
    });
    await assert.rejects(() => importer.commit(replaced.draftId));
    const attempts = await Promise.allSettled([
      importer.commit(current.draftId),
      importer.commit(current.draftId),
    ]);
    const successes = attempts.filter(
      (attempt) => attempt.status === "fulfilled",
    );
    assert.ok(successes.length >= 1);
    assert.ok(
      successes.every(
        (attempt) =>
          attempt.status === "fulfilled" &&
          attempt.value.entry.id === current.entry.id,
      ),
    );
    assert.equal((await env.repository.list()).length, 1);
  } finally {
    await env.close();
  }
});

test("QA failures: untrusted XML, unsafe metadata names and oversized structures cannot change active records", async () => {
  const env = await environment();
  try {
    const importer = env.importer();
    const file = await fixture();
    const valid = await importer.preview(file, {
      sport: "bike",
      timeZone: "UTC",
    });
    await importer.commit(valid.draftId);
    const before = await env.repository.list();
    const deeplyNested = `<gpx>${"<extension>".repeat(80)}${"</extension>".repeat(80)}</gpx>`;
    const manyPoints = `<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>${'<trkpt lat="52" lon="4"><time>2026-12-03T08:00:00Z</time></trkpt>'.repeat(20001)}</trkseg></trk></gpx>`;
    assert.ok(
      Buffer.byteLength(manyPoints, "utf8") < 2 * 1024 * 1024,
      "Point-limit fixture stays below the independent byte limit",
    );
    const invalidInputs: readonly [ImportFile, RegExp][] = [
      [await fixture("synthetic-external-entity.gpx"), /DTD|entit/i],
      [source("<gpx><trk></gpx>"), /malformed/i],
      [source(deeplyNested), /depth|limit/i],
      [source(manyPoints), /point|limit/i],
      [{ ...file, name: "synthetic\u0000.gpx" }, /filename/i],
      [{ ...file, byteLength: file.byteLength - 1 }, /UTF|byte|MiB/i],
      [
        source(file.content.replace('encoding="UTF-8"', 'encoding="UTF-16"')),
        /UTF-8/i,
      ],
    ];
    for (const [input, reason] of invalidInputs)
      await assert.rejects(
        () => importer.preview(input, { sport: "bike", timeZone: "UTC" }),
        reason,
      );
    for (const name of [
      "../../synthetic-outside.gpx",
      "C:\\synthetic-outside.gpx",
    ]) {
      const preview = await importer.preview(
        { ...file, name },
        { sport: "bike", timeZone: "UTC" },
      );
      assert.match(
        preview.entry.id,
        /^import-[a-f0-9]+$/,
        "Untrusted display filename does not choose canonical path",
      );
      importer.cancel(preview.draftId);
    }
    assert.deepEqual(await env.repository.list(), before);
    assert.ok(
      (await readdir(env.files.directory)).every((name) =>
        /^[A-Za-z0-9_-]+\.r\d+\.(json|md|gpx)$/.test(name),
      ),
    );
  } finally {
    await env.close();
  }
});

test("QA duplicate concurrency: independent import requests reconcile one canonical activity", async () => {
  const env = await environment();
  try {
    const first = env.importer();
    const second = env.importer();
    const [a, b] = await Promise.all([
      first.preview(await fixture(), { sport: "bike", timeZone: "UTC" }),
      second.preview(await fixture("synthetic-segmented-lexical-copy.gpx"), {
        sport: "bike",
        timeZone: "UTC",
      }),
    ]);
    const results = await Promise.all([
      first.commit(a.draftId),
      second.commit(b.draftId),
    ]);
    assert.deepEqual(results.map((result) => result.status).sort(), [
      "duplicate",
      "imported",
    ]);
    assert.equal(results[0]?.entry.id, results[1]?.entry.id);
    assert.equal((await env.repository.list()).length, 1);
  } finally {
    await env.close();
  }
});

test("QA interrupted writes: canonical failure does not install; original source projection recovers after commit", async () => {
  const env = await environment();
  try {
    const importer = env.importer();
    const file = await fixture();
    const preview = await importer.preview(file, {
      sport: "bike",
      timeZone: "UTC",
    });
    env.files.failNextExtension = ".json";
    await assert.rejects(
      () => importer.commit(preview.draftId),
      /Synthetic disk write failure/,
    );
    assert.equal((await env.repository.list()).length, 0);
    env.files.failNextExtension = ".gpx";
    const recoveredCommit = await importer.commit(preview.draftId);
    assert.equal(
      recoveredCommit.status,
      "imported",
      "A committed record may be recovered before the command returns",
    );
    await env.restart(true);
    const recovered = await env.repository.list();
    assert.equal(recovered.length, 1);
    const entry: JournalEntry = recovered[0]!;
    assert.equal(entry.schemaVersion, 2);
    if (entry.schemaVersion !== 2)
      throw new Error("Expected source-bearing record");
    assert.equal(entry.source.sha256, hash(file.content));
    assert.deepEqual(
      await readFile(path.join(env.files.directory, `${entry.id}.r1.gpx`)),
      Buffer.from(file.content, "utf8"),
    );
  } finally {
    await env.close();
  }
});
