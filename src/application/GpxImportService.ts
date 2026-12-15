import { CommittedWriteError, RevisionConflictError } from "../contracts";
import type {
  Clock,
  ContentHasher,
  IdGenerator,
  ImportedTrainingSession,
  ImportCommitResult,
  ImportFile,
  ImportPort,
  ImportPreview,
  SessionRepository,
  SourceAdapter,
  Sport,
} from "../contracts";
import { distanceWithinSegments, localDateAt, validateEntry } from "../domain";
interface Draft {
  readonly preview: ImportPreview;
  readonly entry: ImportedTrainingSession;
  readonly expiresAt: number;
}
/** Owns one explicit preview and a serialized, deduplicated local commit. */
export class GpxImportService implements ImportPort {
  private draft: Draft | undefined;
  private queue: Promise<void> = Promise.resolve();
  private previewSequence = 0;
  constructor(
    private readonly repository: SessionRepository,
    private readonly adapter: SourceAdapter,
    private readonly hasher: ContentHasher,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}
  async preview(
    file: ImportFile,
    context: { sport: Sport; timeZone: string },
  ): Promise<ImportPreview> {
    const sequence = ++this.previewSequence;
    this.draft = undefined;
    const parsed = this.adapter.parse(file);
    const sha256 = await this.hasher.sha256(file.content);
    const activitySha256 = await this.hasher.sha256(
      JSON.stringify(
        parsed.observations.map((point) => [
          point.instant,
          point.latitudeDegrees,
          point.longitudeDegrees,
          point.segment,
        ]),
      ),
    );
    const startedAt = parsed.observations[0]!.instant;
    const entry: ImportedTrainingSession = {
      schemaVersion: 2,
      id: `import-${activitySha256}`,
      kind: "session",
      title: parsed.name,
      startedAt,
      localDate: localDateAt(startedAt, context.timeZone),
      timeZone: context.timeZone,
      provenance: "imported",
      durationBasis: "elapsed",
      revision: 1,
      notes: "",
      tags: [],
      sport: context.sport,
      durationSeconds:
        (Date.parse(
          parsed.observations[parsed.observations.length - 1]!.instant,
        ) -
          Date.parse(startedAt)) /
        1000,
      distanceMeters: distanceWithinSegments(parsed.observations),
      averagePowerWatts: null,
      averageHeartRateBpm: null,
      source: {
        name: file.name,
        sha256,
        activitySha256,
        adapterVersion: "gpx-1",
        byteLength: file.byteLength,
        originalGpx: file.content,
      },
    };
    validateEntry(entry);
    const prior = await this.repository.getById(entry.id);
    if (
      prior &&
      (prior.schemaVersion !== 2 ||
        prior.source.activitySha256 !== activitySha256)
    )
      throw new Error(
        "Imported activity identity conflicts with an existing record",
      );
    const preview: ImportPreview = {
      draftId: this.ids.next(),
      entry: prior ?? entry,
      source: {
        name: file.name,
        sha256,
        adapterVersion: "gpx-1",
        byteLength: file.byteLength,
      },
      warnings: [
        ...(prior
          ? [
              "Already imported. The existing activity, notes, timezone and original source will be retained.",
            ]
          : []),
        "Duration is elapsed time, including gaps between segments.",
        "Distance is calculated from track coordinates within each segment; gaps are not bridged.",
        "Heart rate, power and GPX extension channels are not processed; original source is preserved.",
      ],
      pointCount: parsed.observations.length,
      segmentCount: parsed.segmentCount,
      duplicateEntryId: prior?.id ?? null,
    };
    if (sequence !== this.previewSequence)
      throw new Error("Import preview was superseded");
    const now = Date.parse(this.clock.now());
    if (!Number.isFinite(now)) throw new Error("Invalid application clock");
    this.draft = {
      preview,
      entry: JSON.parse(JSON.stringify(entry)) as ImportedTrainingSession,
      expiresAt: now + 10 * 60 * 1000,
    };
    // Do not expose mutable references to the internally pinned commit snapshot.
    return JSON.parse(JSON.stringify(preview)) as ImportPreview;
  }
  commit(draftId: string): Promise<ImportCommitResult> {
    const operation = this.queue.then(async () => {
      const draft = this.draft;
      if (!draft || draft.preview.draftId !== draftId)
        throw new Error(
          "Import preview is missing or cancelled; preview the file again",
        );
      const now = Date.parse(this.clock.now());
      if (!Number.isFinite(now) || now >= draft.expiresAt) {
        this.draft = undefined;
        throw new Error("Import preview expired; preview the file again");
      }
      const existing = await this.repository.getById(draft.entry.id);
      if (existing) {
        if (
          existing.schemaVersion !== 2 ||
          existing.source.activitySha256 !== draft.entry.source.activitySha256
        )
          throw new Error("Imported activity identity conflict");
        return { status: "duplicate", entry: existing } as const;
      }
      try {
        await this.repository.save(draft.entry, 0);
      } catch (error) {
        if (error instanceof RevisionConflictError) {
          const competing = await this.repository.getById(draft.entry.id);
          if (
            competing?.schemaVersion === 2 &&
            competing.source.activitySha256 ===
              draft.entry.source.activitySha256
          )
            return { status: "duplicate", entry: competing } as const;
        }
        if (!(error instanceof CommittedWriteError)) throw error;
        try {
          const recovered = await this.repository.getById(draft.entry.id);
          if (recovered?.schemaVersion === 2 && recovered.revision === 1)
            return { status: "imported", entry: recovered } as const;
        } catch {
          /* Preserve the commit-aware error. */
        }
        throw error;
      }
      return { status: "imported", entry: draft.entry } as const;
    });
    this.queue = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }
  cancel(draftId: string): void {
    if (this.draft?.preview.draftId === draftId) {
      this.draft = undefined;
      this.previewSequence++;
    }
  }
}
