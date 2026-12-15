import { CommittedWriteError, RevisionConflictError } from "../contracts";
import type {
  Clock,
  IdGenerator,
  JournalCommandPort,
  JournalEntry,
  JournalEditInput,
  NewEntryInput,
  RecordedTrainingSession,
  SessionRepository,
} from "../contracts";
import { localDateAt, validateEntry } from "../domain";
import { ACTIVITY_SPORTS, journalSport, routeSport } from "../domain/activityProfile";
/** Creates and revises personal entries; persistence owns atomic commit and conflicts. */
export class JournalCommandService implements JournalCommandPort {
  constructor(
    private readonly repository: SessionRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    private readonly sessionCompleted?: (id: string, revision: number) => Promise<void>,
  ) {}
  async create(input: NewEntryInput): Promise<JournalEntry> {
    if (
      !input ||
      typeof input !== "object" ||
      Object.keys(input).some(
        (key) =>
          ![
            "kind",
            "title",
            "notes",
            "tags",
            "startedAt",
            "timeZone",
            ...(input.kind === "session"
              ? [
                  "sport",
                  "durationSeconds",
                  "distanceMeters",
                  "averagePowerWatts",
                  "averageHeartRateBpm",
                ]
              : []),
          ].includes(key),
      )
    )
      throw new Error("Invalid new entry input");
    if (
      typeof input.title !== "string" || typeof input.notes !== "string" ||
      input.notes.length > 100_000 ||
      !Array.isArray(input.tags) ||
      input.tags.length > 20 ||
      !input.tags.every((tag) => typeof tag === "string" && tag.length <= 80)
    )
      throw new Error("Entry text exceeds supported limits");
    const startedAt = input.startedAt ?? this.clock.now();
    const entry = {
      ...input,
      id: this.ids.next(),
      schemaVersion: 1,
      revision: 1,
      provenance: "manual",
      startedAt,
      localDate: localDateAt(startedAt, input.timeZone),
      tags: [...input.tags],
    } as JournalEntry;
    validateEntry(entry);
    const saved = await this.persist(entry, 0);
    if (saved.kind === "session" && saved.provenance === "manual") {
      try {
        // Queue durable follow-up only. Evaluation runs from the normal rules flow.
        await this.sessionCompleted?.(saved.id, saved.revision);
      } catch {
        // The canonical session is already saved. Its detail view offers an
        // explicit retry rather than presenting a failed-save/duplicate action.
      }
    }
    return saved;
  }
  async updateNotes(
    id: string,
    expectedRevision: number,
    notes: string,
  ): Promise<JournalEntry> {
    if (typeof notes !== "string" || notes.length > 100_000)
      throw new Error("Notes exceed supported limits");
    const current = await this.repository.getById(id);
    if (!current) throw new Error("Entry no longer exists");
    if (current.revision !== expectedRevision)
      throw new RevisionConflictError(
        "Revision conflict; reload this entry before editing",
      );
    const entry = { ...current, revision: current.revision + 1, notes };
    validateEntry(entry);
    return this.persist(entry, expectedRevision);
  }

  async edit(id: string, expectedRevision: number, input: JournalEditInput): Promise<JournalEntry> {
    const current = await this.repository.getById(id);
    if (!current || current.revision !== expectedRevision || current.provenance === "synthetic") throw new RevisionConflictError("Reload this entry before editing.");
    if (typeof input.notes !== "string" || input.notes.length > 100_000 || !Array.isArray(input.tags) ||
        input.tags.length > 20 || !input.tags.every((tag) => typeof tag === "string" && tag.length <= 80)) throw new Error("Entry text exceeds supported limits");
    if (input.manual && (current.kind !== "session" || current.provenance !== "manual")) throw new Error("Captured measurements can only be changed on manual sessions.");
    const manual = input.manual;
    const measurements = manual ? {
      sport: manual.sport, durationSeconds: manual.durationSeconds, distanceMeters: manual.distanceMeters,
      averagePowerWatts: manual.averagePowerWatts, averageHeartRateBpm: manual.averageHeartRateBpm,
    } : undefined;
    if ((input.activity !== undefined || input.unlinkPlan) && current.schemaVersion !== 3)
      throw new Error("Only recorded sessions can change their activity or plan link.");
    let recordedChanges: Partial<RecordedTrainingSession> = {};
    if (current.schemaVersion === 3 && (input.activity !== undefined || input.unlinkPlan)) {
      if (input.activity !== undefined && !(ACTIVITY_SPORTS as readonly string[]).includes(input.activity)) throw new Error("Choose a known activity.");
      const base = current.studio ?? { sport: routeSport(input.activity ?? "ride"), effort: "any" as const };
      const { workout: _workout, ...withoutPlan } = base;
      void _workout;
      const studio = { ...(input.unlinkPlan ? withoutPlan : base), ...(input.activity !== undefined ? { activity: input.activity } : {}) };
      recordedChanges = { studio, ...(input.activity !== undefined ? { sport: journalSport(input.activity) } : {}) };
    }
    const entry = { ...current, ...measurements, ...recordedChanges, title: input.title.trim(), notes: input.notes,
      tags: [...input.tags], revision: current.revision + 1 };
    validateEntry(entry);
    return this.persist(entry, expectedRevision);
  }

  async setArchived(id: string, expectedRevision: number, archived: boolean): Promise<void> {
    if (!this.repository.setArchived) throw new Error("This journal does not support recoverable removal.");
    await this.repository.setArchived(id, expectedRevision, archived);
  }

  async listArchived(): Promise<readonly JournalEntry[]> {
    return this.repository.listArchived?.() ?? [];
  }
  private async persist(
    entry: JournalEntry,
    expectedRevision: number,
  ): Promise<JournalEntry> {
    try {
      await this.repository.save(entry, expectedRevision);
      return entry;
    } catch (error) {
      if (error instanceof CommittedWriteError) {
        try {
          const recovered = await this.repository.getById(entry.id);
          if (recovered?.revision === entry.revision) return recovered;
        } catch {
          /* Keep the commit-aware error rather than a secondary projection failure. */
        }
      }
      throw error;
    }
  }
}
