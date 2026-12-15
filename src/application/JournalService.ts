import type {
  JournalEntry,
  JournalPort,
  SessionRepository,
} from "../contracts";
import { filterEntries, validateEntry } from "../domain";
/** Orchestrates journal requests against an injected persistence port. */
export class JournalService implements JournalPort {
  constructor(private readonly repository: SessionRepository) {}
  async list(query = ""): Promise<readonly JournalEntry[]> {
    return filterEntries(await this.repository.list(), query);
  }
  get(id: string): Promise<JournalEntry | null> {
    return this.repository.getById(id);
  }
  async save(entry: JournalEntry, expectedRevision?: number): Promise<void> {
    validateEntry(entry);
    await this.repository.save(entry, expectedRevision);
  }
}
