import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import type {
  Database,
  FileStore,
  JournalEntry,
  SessionIndex,
  SqlValue,
} from "../src/contracts";
import { FileSessionRepository } from "../src/infrastructure/FileSessionRepository";
import type { SensorPacket } from "../src/contracts/sessionData";
import { recordingSensorSchema, SQLiteSensorTrace } from "../src/infrastructure/SQLiteSensorTrace";
import { SQLiteRecordingStore } from "../src/infrastructure/SQLiteRecordingStore";
import { SQLiteSessionIndex } from "../src/infrastructure/SQLiteSessionIndex";
import { migrateDatabase } from "../src/infrastructure/migrations";
import { JournalService } from "../src/application";

const entry: JournalEntry = {
  schemaVersion: 1,
  id: "note-1",
  kind: "note",
  title: "Sleep and plan",
  startedAt: "2026-12-03T08:00:00Z",
  localDate: "2026-12-03",
  timeZone: "Europe/Amsterdam",
  provenance: "synthetic",
  revision: 1,
  notes: "Short night.",
  tags: ["sleep"],
};
class MemoryFiles implements FileStore {
  readonly data = new Map<string, string>();
  lists = 0;
  reads = 0;
  writes = 0;
  failMarkdown = false;
  async list() {
    this.lists++;
    return [...this.data.keys()];
  }
  async read(name: string) {
    this.reads++;
    const value = this.data.get(name);
    if (value === undefined) throw new Error("missing");
    return value;
  }
  async writeAtomic(name: string, content: string) {
    this.writes++;
    if (this.failMarkdown && name.endsWith(".md"))
      throw new Error("disk unavailable");
    this.data.set(name, content);
  }
}
test("a populated healthy journal opens with one canonical scan and no projection writes", async () => {
  const db = new RealDatabase();
  const files = new MemoryFiles();
  try {
    const index = new SQLiteSessionIndex(db);
    const writer = new FileSessionRepository(files, index);
    for (let number = 1; number <= 24; number++) {
      const current = { ...entry, id: `note-${number}` };
      await writer.save(current);
      await writer.save({ ...current, revision: 2, notes: "Updated" }, 1);
    }
    let rebuilds = 0;
    const reader = new FileSessionRepository(files, {
      initialize: () => index.initialize(),
      matches: (entries) => index.matches(entries),
      rebuild: async (entries) => {
        rebuilds++;
        await index.rebuild(entries);
      },
      upsert: (current) => index.upsert(current),
    });
    const previous = {
      lists: files.lists,
      reads: files.reads,
      writes: files.writes,
    };
    await reader.initialize();
    const entries = await reader.list();
    assert.equal(entries.length, 24);
    assert.equal(
      entries.every(({ revision }) => revision === 2),
      true,
    );
    (entries[0]!.tags as string[]).push("caller-only");
    const found = await reader.getById(entries[0]!.id);
    assert.deepEqual(found?.tags, ["sleep"]);
    assert.equal((await reader.list()).length, 24);
    assert.deepEqual(
      {
        lists: files.lists - previous.lists,
        reads: files.reads - previous.reads,
        writes: files.writes - previous.writes,
        rebuilds,
      },
      { lists: 1, reads: 48, writes: 0, rebuilds: 0 },
    );
    files.data.delete("note-1.r2.md");
    await db.execute("DELETE FROM entries WHERE id=?", ["note-1"]);
    await new FileSessionRepository(files, index).initialize();
    assert.ok(files.data.has("note-1.r2.md"));
    assert.equal((await db.query("SELECT id FROM entries")).length, 24);
  } finally {
    db.native.close();
  }
});
class RealDatabase implements Database {
  readonly native = new DatabaseSync(":memory:");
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
test("real SQLite migrations are idempotent and future versions fail without mutation", async () => {
  const db = new RealDatabase();
  try {
    await migrateDatabase(db);
    await migrateDatabase(db);
    assert.equal(
      (await db.query<{ user_version: number }>("PRAGMA user_version"))[0]
        ?.user_version,
      1,
    );
    await db.execute("PRAGMA user_version=2");
    await assert.rejects(() => migrateDatabase(db), /newer app/);
    assert.equal(
      (await db.query<{ user_version: number }>("PRAGMA user_version"))[0]
        ?.user_version,
      2,
    );
  } finally {
    db.native.close();
  }
});
test("repository contract saves, reopens, searches and indexes offline using real SQLite", async () => {
  const db = new RealDatabase();
  const files = new MemoryFiles();
  try {
    const repository = new FileSessionRepository(
      files,
      new SQLiteSessionIndex(db),
    );
    await repository.initialize();
    await repository.save(entry);
    assert.deepEqual(await repository.getById(entry.id), entry);
    const updated = { ...entry, revision: 2, notes: "Rested well." };
    await repository.save(updated, 1);
    await assert.rejects(
      () => repository.save({ ...updated, revision: 3 }, 1),
      /Revision conflict/,
    );
    assert.equal(files.data.has("note-1.r1.json"), true);
    const reopened = new FileSessionRepository(
      files,
      new SQLiteSessionIndex(db),
    );
    await reopened.initialize();
    assert.deepEqual(await reopened.list(), [updated]);
    assert.equal((await new JournalService(reopened).list("rested")).length, 1);
    assert.equal(
      (await db.query<{ revision: number }>("SELECT revision FROM entries"))[0]
        ?.revision,
      2,
    );
  } finally {
    db.native.close();
  }
});
test("failed migration rolls back schema and version together", async () => {
  const db = new RealDatabase();
  const failing: Database = {
    query: db.query.bind(db),
    execute: db.execute.bind(db),
    transaction: async (work) =>
      db.transaction(async (transaction) => {
        await work({
          query: transaction.query.bind(transaction),
          transaction: transaction.transaction.bind(transaction),
          execute: async (sql, parameters) => {
            if (sql.startsWith("CREATE INDEX"))
              throw new Error("simulated migration failure");
            await transaction.execute(sql, parameters);
          },
        });
      }),
  };
  try {
    await assert.rejects(
      () => migrateDatabase(failing),
      /simulated migration failure/,
    );
    assert.equal(
      (await db.query<{ user_version: number }>("PRAGMA user_version"))[0]
        ?.user_version,
      0,
    );
    assert.equal(
      (
        await db.query(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='entries'",
        )
      ).length,
      0,
    );
  } finally {
    db.native.close();
  }
});
test("interrupted projection write retains canonical record and repairs on reload", async () => {
  const db = new RealDatabase();
  const files = new MemoryFiles();
  try {
    const repository = new FileSessionRepository(
      files,
      new SQLiteSessionIndex(db),
    );
    await repository.initialize();
    files.failMarkdown = true;
    await assert.rejects(
      () => repository.save(entry),
      /Canonical record saved/,
    );
    assert.equal(files.data.has("note-1.r1.json"), true);
    files.failMarkdown = false;
    assert.deepEqual(await repository.list(), [entry]);
    assert.equal(files.data.has("note-1.r1.md"), true);
  } finally {
    db.native.close();
  }
});
test("concurrent stale edits produce exactly one new revision", async () => {
  const db = new RealDatabase();
  const files = new MemoryFiles();
  try {
    const repository = new FileSessionRepository(
      files,
      new SQLiteSessionIndex(db),
    );
    await repository.save(entry);
    const results = await Promise.allSettled([
      repository.save({ ...entry, revision: 2, title: "A" }, 1),
      repository.save({ ...entry, revision: 2, title: "B" }, 1),
    ]);
    assert.equal(
      results.filter((result) => result.status === "fulfilled").length,
      1,
    );
  } finally {
    db.native.close();
  }
});
test("invalid canonical files preserve originals and fail loading", async () => {
  const files = new MemoryFiles();
  files.data.set("unknown.r1.json", '{"schemaVersion":99}');
  const index: SessionIndex = {
    initialize: async () => {},
    rebuild: async () => {},
    upsert: async () => {},
  };
  await assert.rejects(
    () => new FileSessionRepository(files, index).initialize(),
    /Unsupported entry/,
  );
  assert.equal(files.data.size, 1);
});
test("removing a journal entry preserves its revisions and survives a SQLite index rebuild", async () => {
  const db = new RealDatabase();
  const files = new MemoryFiles();
  const original = { ...entry, id: "my-note", provenance: "manual" as const };
  try {
    const index = new SQLiteSessionIndex(db);
    const writer = new FileSessionRepository(files, index);
    await writer.save(original, 0);
    await writer.save({ ...original, revision: 2, notes: "My measurements." }, 1);
    await assert.rejects(writer.setArchived(original.id, 1, true), /Revision conflict/);
    await writer.setArchived(original.id, 2, true);
    assert.deepEqual(await writer.list(), []);
    assert.equal(await writer.getById(original.id), null);
    assert.equal(files.data.has("my-note.r1.json"), true);
    await db.execute("DELETE FROM entries");
    const reader = new FileSessionRepository(files, index);
    assert.deepEqual(await reader.list(), []);
    assert.equal((await reader.listArchived())[0]?.notes, "My measurements.");
    await reader.setArchived(original.id, 2, false);
    const restored = new FileSessionRepository(files, index);
    assert.equal((await restored.getById(original.id))?.notes, "My measurements.");
    assert.deepEqual(await restored.listArchived(), []);
  } finally {
    db.native.close();
  }
});

test("only active Bluetooth packets are stored, with raw payload and per-source summaries", async () => {
  const db = new RealDatabase();
  const files = new MemoryFiles();
  try {
    db.native.exec(`CREATE TABLE active_recording (slot INTEGER PRIMARY KEY, payload TEXT NOT NULL); ${recordingSensorSchema}`);
    db.native.exec(recordingSensorSchema);
    const scheduler = new SQLiteRecordingStore(async () => db);
    const trace = new SQLiteSensorTrace(async () => db, files, (write) => scheduler.schedule(write));
    const packet = (timestamp: number, deviceId: string, powerWatts: number, cadenceRpm?: number): SensorPacket => ({
      timestamp, deviceId, deviceName: deviceId, service: "1818", characteristic: "2a63", base64: "AA==",
      readings: { powerWatts, ...(cadenceRpm === undefined ? {} : { cadenceRpm }) },
    });
    const setActive = (status: string) => db.execute("INSERT OR REPLACE INTO active_recording VALUES (1, ?)", [JSON.stringify({ id: "trace", status, activeSince: 10 })]);
    trace.capture(packet(9, "missing", 880));
    assert.equal(await trace.finalize("trace", "record-trace", 0, 9), undefined);
    await setActive("recording");
    trace.capture(packet(8, "early", 900));
    trace.capture(packet(11, "trainer", 100, 80));
    trace.capture(packet(12, "trainer", 200, 90));
    trace.capture(packet(13, "pedals", 400));
    // Queue the transition before those packets have drained. The pre-pause packets still belong to this session.
    await scheduler.schedule(() => setActive("paused"));
    trace.capture(packet(14, "paused", 500));
    const summary = await trace.finalize("trace", "record-trace", 10, 14);
    assert.deepEqual(summary, { file: "sensors-record-trace.r1.json", packetCount: 3, truncated: false,
      channels: ["powerWatts", "cadenceRpm"], means: { powerWatts: 150, cadenceRpm: 85 } });
    const original = JSON.parse(await files.read(summary!.file));
    assert.deepEqual(original.packets.map(({ deviceId, base64 }: SensorPacket) => [deviceId, base64]),
      [["trainer", "AA=="], ["trainer", "AA=="], ["pedals", "AA=="]]);
    await db.execute("INSERT INTO recording_sensor_packets VALUES (?, 0, NULL)", ["trace"]);
    assert.equal((await new SQLiteSensorTrace(async () => db, files).finalize("trace", "record-trace", 10, 14))?.truncated, true);
    await db.execute("DELETE FROM active_recording");
    assert.equal(await trace.finalize("trace", "record-trace", 10, 14), undefined);
    assert.equal(files.data.has(summary!.file), true);
  } finally {
    db.native.close();
  }
});
