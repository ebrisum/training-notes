import type { Database } from "../contracts";
import type { RecordingState, RecordingStore } from "../contracts/recording";
import { parseRecordingState } from "../domain/recording";

/** Active recording storage is separate from the disposable Journal index. */
export class SQLiteRecordingStore implements RecordingStore {
  private pending: Promise<unknown> = Promise.resolve();

  constructor(private readonly database: () => Promise<Database>) {}

  async read(): Promise<RecordingState | null> {
    const db = await this.database();
    return this.readFrom(db);
  }

  update(
    transform: (current: RecordingState | null) => RecordingState | null,
  ): Promise<RecordingState | null> {
    return this.schedule(async () => {
      for (const delay of [25, 75, 150]) {
        try {
          return await this.commit(transform);
        } catch (failure) {
          if (
            !(failure instanceof Error) ||
            !/SQLITE_BUSY|database (?:table )?is locked/i.test(failure.message)
          )
            throw failure;
          await new Promise<void>((resolve) => setTimeout(resolve, delay));
        }
      }
      return this.commit(transform);
    });
  }

  schedule<T>(work: () => Promise<T>): Promise<T> {
    const operation = this.pending.then(work);
    this.pending = operation.catch(() => undefined);
    return operation;
  }

  private async commit(
    transform: (current: RecordingState | null) => RecordingState | null,
  ) {
    const db = await this.database();
    let result: RecordingState | null = null;
    await db.transaction(async (transaction) => {
      const current = await this.readFrom(transaction);
      const next = transform(current);
      result = next;
      if (next === current) return;
      if (next === null)
        await transaction.execute(
          "DELETE FROM active_recording WHERE slot = 1",
        );
      else
        await transaction.execute(
          "INSERT INTO active_recording(slot, payload) VALUES(1, ?) ON CONFLICT(slot) DO UPDATE SET payload = excluded.payload",
          [JSON.stringify(parseRecordingState(next))],
        );
    });
    return result;
  }

  private async readFrom(db: Database) {
    const rows = await db.query<{ payload: string }>(
      "SELECT payload FROM active_recording WHERE slot = 1",
    );
    return rows[0] ? parseRecordingState(JSON.parse(rows[0].payload)) : null;
  }
}
