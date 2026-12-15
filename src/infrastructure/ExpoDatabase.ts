import type { SQLiteDatabase } from "expo-sqlite";
import type { Database, SqlValue } from "../contracts";
/** Adapts Expo SQLite; queries always bind user values as parameters. */
export class ExpoDatabase implements Database {
  constructor(private readonly native: SQLiteDatabase) {}
  async execute(
    sql: string,
    parameters: readonly SqlValue[] = [],
  ): Promise<void> {
    await this.native.runAsync(sql, [...parameters]);
  }
  async query<T>(
    sql: string,
    parameters: readonly SqlValue[] = [],
  ): Promise<readonly T[]> {
    return this.native.getAllAsync<T>(sql, [...parameters]);
  }
  async transaction(
    work: (database: Database) => Promise<void>,
  ): Promise<void> {
    await this.native.withExclusiveTransactionAsync(async (transaction) => {
      await work(new ExpoDatabase(transaction));
    });
  }
}
