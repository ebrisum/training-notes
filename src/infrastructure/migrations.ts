import type { Database } from "../contracts";
export const databaseVersion = 1;
/** Each migration and version advance commit in the same SQLite transaction. */
export async function migrateDatabase(database: Database): Promise<void> {
  await database.transaction(async (transaction) => {
    const rows = await transaction.query<{ user_version: number }>(
      "PRAGMA user_version",
    );
    const version = rows[0]?.user_version ?? 0;
    if (version > databaseVersion)
      throw new Error("Database was created by a newer app; no changes made");
    if (version < 1) {
      await transaction.execute(
        "CREATE TABLE IF NOT EXISTS entries (id TEXT PRIMARY KEY NOT NULL, revision INTEGER NOT NULL, local_date TEXT NOT NULL, started_at TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL)",
      );
      await transaction.execute(
        "CREATE INDEX IF NOT EXISTS entries_started_at ON entries(started_at DESC)",
      );
      await transaction.execute("PRAGMA user_version = 1");
    }
  });
}
