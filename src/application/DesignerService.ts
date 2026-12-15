import type { Clock, JournalEntry } from "../contracts";
import type { Capability, DesignerMode, DesignerPort, DesignerSnapshot, EngineSession } from "../contracts/designer";
import { deriveCapabilities, engineSessions, pruneExpired, sampleSessions } from "../domain/designer";

export interface DesignerStore {
  load(): Promise<DesignerSnapshot>;
  save(next: DesignerSnapshot, expectedRevision: number): Promise<void>;
}

export interface DesignerModeStore {
  load(): Promise<DesignerMode>;
  save(mode: DesignerMode): Promise<void>;
}

/**
 * Loads and saves the designer file; reads local sessions for on-device calculations.
 * In sample mode every read and write goes to a separate, labelled sample file and a generated
 * journal, so trying the designer or an AI connection never touches the athlete's own data.
 */
export class DesignerService implements DesignerPort {
  constructor(
    private readonly personal: DesignerStore,
    private readonly sample: DesignerStore,
    private readonly modes: DesignerModeStore,
    private readonly entries: { list(): Promise<readonly JournalEntry[]> },
    private readonly clock: Clock,
    private readonly today: () => string,
  ) {}

  mode(): Promise<DesignerMode> {
    return this.modes.load();
  }

  setMode(mode: DesignerMode): Promise<void> {
    return this.modes.save(mode);
  }

  private async store(): Promise<DesignerStore> {
    return (await this.modes.load()) === "sample" ? this.sample : this.personal;
  }

  async load(): Promise<DesignerSnapshot> {
    return pruneExpired(await (await this.store()).load(), this.clock.now());
  }

  async sessions(): Promise<readonly EngineSession[]> {
    if ((await this.modes.load()) === "sample") return sampleSessions(this.today());
    return engineSessions(await this.entries.list());
  }

  async capabilities(): Promise<readonly Capability[]> {
    const [snapshot, sessions] = await Promise.all([(await this.store()).load(), this.sessions()]);
    return deriveCapabilities(sessions, snapshot.metricSettings);
  }

  /** `next` carries the revision it was read at; saving returns the stored revision. */
  async save(next: DesignerSnapshot): Promise<DesignerSnapshot> {
    const saved = { ...next, revision: next.revision + 1 };
    await (await this.store()).save(saved, next.revision);
    return saved;
  }
}
