import type { Database, JournalEntry, SessionIndex } from "../contracts";
import { serializeEntry } from "../domain";
import { migrateDatabase } from "./migrations";
async function insert(database: Database, entry: JournalEntry): Promise<void> {
  await database.execute(
    "INSERT OR REPLACE INTO entries(id,revision,local_date,started_at,kind,payload) VALUES(?,?,?,?,?,?)",
    [
      entry.id,
      entry.revision,
      entry.localDate,
      entry.startedAt,
      entry.kind,
      serializeEntry(entry),
    ],
  );
}
/** Maintains only the disposable, rebuildable SQL projection. */
export class SQLiteSessionIndex implements SessionIndex {
  constructor(private readonly database: Database) {}
  initialize(): Promise<void> {
    return migrateDatabase(this.database);
  }
  async matches(entries: readonly JournalEntry[]): Promise<boolean> {
    const rows = await this.database.query<{
      id: string;
      revision: number;
      local_date: string;
      started_at: string;
      kind: string;
    }>("SELECT id, revision, local_date, started_at, kind FROM entries");
    if (rows.length !== entries.length) return false;
    const byId = new Map(rows.map((row) => [row.id, row]));
    return entries.every((entry) => {
      const row = byId.get(entry.id);
      return (
        row?.revision === entry.revision &&
        row.local_date === entry.localDate &&
        row.started_at === entry.startedAt &&
        row.kind === entry.kind
      );
    });
  }
  async rebuild(entries: readonly JournalEntry[]): Promise<void> {
    await this.database.transaction(async (database) => {
      await database.execute("DELETE FROM entries");
      for (const entry of entries) await insert(database, entry);
    });
  }
  upsert(entry: JournalEntry): Promise<void> {
    return insert(this.database, entry);
  }
}
