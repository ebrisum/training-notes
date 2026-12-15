import type { Clock, JournalEntry } from "../contracts";
import type { Capability, DesignerPort, DesignerSnapshot, EngineSession } from "../contracts/designer";
import { deriveCapabilities, engineSessions, pruneExpired } from "../domain/designer";

export interface DesignerStore {
  load(): Promise<DesignerSnapshot>;
  save(next: DesignerSnapshot, expectedRevision: number): Promise<void>;
}

/** Loads and saves the designer file; reads local sessions for on-device calculations. */
export class DesignerService implements DesignerPort {
  constructor(
    private readonly store: DesignerStore,
    private readonly entries: { list(): Promise<readonly JournalEntry[]> },
    private readonly clock: Clock,
  ) {}

  async load(): Promise<DesignerSnapshot> {
    return pruneExpired(await this.store.load(), this.clock.now());
  }

  async sessions(): Promise<readonly EngineSession[]> {
    return engineSessions(await this.entries.list());
  }

  async capabilities(): Promise<readonly Capability[]> {
    const [snapshot, sessions] = await Promise.all([this.store.load(), this.sessions()]);
    return deriveCapabilities(sessions, snapshot.metricSettings);
  }

  /** `next` carries the revision it was read at; saving returns the stored revision. */
  async save(next: DesignerSnapshot): Promise<DesignerSnapshot> {
    const saved = { ...next, revision: next.revision + 1 };
    await this.store.save(saved, next.revision);
    return saved;
  }
}
