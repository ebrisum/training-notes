import type { SavedSessionSetup } from "./sessionStudio";
import type { RecordedTelemetry } from "./sessionData";

export type Sport = "bike" | "run" | "swim" | "strength" | "other";
interface EntryBase {
  readonly id: string;
  readonly title: string;
  readonly startedAt: string;
  readonly localDate: string;
  readonly timeZone: string;
  readonly revision: number;
  readonly notes: string;
  readonly tags: readonly string[];
}
interface SessionFields extends EntryBase {
  readonly kind: "session";
  readonly sport: Sport;
  readonly durationSeconds: number;
  readonly distanceMeters: number | null;
  readonly averagePowerWatts: number | null;
  readonly averageHeartRateBpm: number | null;
}
export interface ManualTrainingSession extends SessionFields {
  readonly schemaVersion: 1;
  readonly provenance: "synthetic" | "manual";
}
export interface ImportedSource {
  readonly name: string;
  readonly sha256: string;
  readonly activitySha256: string;
  readonly adapterVersion: "gpx-1";
  readonly byteLength: number;
  readonly originalGpx: string;
}
export interface ImportedTrainingSession extends SessionFields {
  readonly schemaVersion: 2;
  readonly provenance: "imported";
  readonly durationBasis: "elapsed";
  readonly source: ImportedSource;
}
export interface RecordedTrainingSession extends SessionFields {
  readonly schemaVersion: 3;
  readonly provenance: "recorded";
  readonly durationBasis: "active";
  readonly endedAt: string;
  readonly elapsedDurationSeconds: number;
  readonly studio?: SavedSessionSetup;
  readonly telemetry?: RecordedTelemetry;
  /** Lap boundaries and pause/resume events, kept so the summary can rebuild laps and gaps. Absent in earlier records. */
  readonly timeline?: RecordedTimeline;
  readonly source: {
    readonly adapterVersion: "gps-route-1";
    readonly mode: "indoor" | "outdoor";
    readonly pointCount: number;
    readonly lapCount: number;
    readonly originalGpx: string | null;
  };
}
export interface RecordedTimeline {
  /** Cumulative active milliseconds at each lap boundary. */
  readonly laps: readonly number[];
  readonly events: readonly { readonly kind: "pause" | "resume"; readonly at: number; readonly activeMs: number }[];
}
export type TrainingSession =
  ManualTrainingSession | ImportedTrainingSession | RecordedTrainingSession;
export interface Note extends EntryBase {
  readonly schemaVersion: 1;
  readonly provenance: "synthetic" | "manual";
  readonly kind: "note";
}
interface NewEntryBase {
  readonly title: string;
  readonly notes: string;
  readonly tags: readonly string[];
  readonly startedAt?: string;
  readonly timeZone: string;
}
export type NewEntryInput =
  | (NewEntryBase & { readonly kind: "note" })
  | (NewEntryBase & {
      readonly kind: "session";
      readonly sport: Sport;
      readonly durationSeconds: number;
      readonly distanceMeters: number | null;
      readonly averagePowerWatts: number | null;
      readonly averageHeartRateBpm: number | null;
    });
export interface JournalCommandPort {
  create(input: NewEntryInput): Promise<JournalEntry>;
  updateNotes(
    id: string,
    expectedRevision: number,
    notes: string,
  ): Promise<JournalEntry>;
  edit?(id: string, expectedRevision: number, input: JournalEditInput): Promise<JournalEntry>;
  setArchived?(id: string, expectedRevision: number, archived: boolean): Promise<void>;
  listArchived?(): Promise<readonly JournalEntry[]>;
}
export interface JournalEditInput {
  readonly title: string;
  readonly notes: string;
  readonly tags: readonly string[];
  /** Recorded sessions only: change the recorded activity (walk, swim, ride …); the journal sport follows. */
  readonly activity?: string;
  /** Recorded sessions only: forget the plan the recording followed. */
  readonly unlinkPlan?: boolean;
  readonly manual?: {
    readonly sport: Sport;
    readonly durationSeconds: number;
    readonly distanceMeters: number | null;
    readonly averagePowerWatts: number | null;
    readonly averageHeartRateBpm: number | null;
  };
}
export interface Clock {
  now(): string;
}
export interface IdGenerator {
  next(): string;
}
export interface ContentHasher {
  sha256(content: string): Promise<string>;
}
export interface ImportFile {
  readonly name: string;
  readonly content: string;
  readonly byteLength: number;
}
export interface SourcePicker {
  pickGpx(): Promise<
    { status: "cancelled" } | { status: "picked"; file: ImportFile }
  >;
}
export interface Observation {
  readonly instant: string;
  readonly latitudeDegrees: number;
  readonly longitudeDegrees: number;
  readonly segment: number;
}
export interface ParsedSource {
  readonly name: string;
  readonly observations: readonly Observation[];
  readonly segmentCount: number;
}
export interface SourceAdapter {
  readonly capabilities: {
    readonly id: "gpx-1";
    readonly fields: readonly string[];
    readonly units: readonly string[];
    readonly permissions: readonly string[];
    readonly availability: "local-file";
  };
  parse(file: ImportFile): ParsedSource;
}
export interface ImportPreview {
  readonly draftId: string;
  readonly entry: TrainingSession;
  readonly source: {
    readonly name: string;
    readonly sha256: string;
    readonly adapterVersion: "gpx-1";
    readonly byteLength: number;
  };
  readonly warnings: readonly string[];
  readonly pointCount: number;
  readonly segmentCount: number;
  readonly duplicateEntryId: string | null;
}
export interface ImportCommitResult {
  readonly status: "imported" | "duplicate";
  readonly entry: TrainingSession;
}
export interface ImportPort {
  preview(
    file: ImportFile,
    context: { sport: Sport; timeZone: string },
  ): Promise<ImportPreview>;
  commit(draftId: string): Promise<ImportCommitResult>;
  cancel(draftId: string): void;
}
export interface DataQuery {
  readonly fromLocalDate: string;
  readonly toLocalDateExclusive: string;
  readonly sport?: Sport;
  readonly tags?: readonly string[];
  readonly limit: number;
}
export interface SessionSummary {
  readonly id: string;
  readonly revision: number;
  readonly sport: Sport;
  readonly localDate: string;
  readonly startedAt: string;
  readonly durationBasis: "reported" | "elapsed" | "active";
  readonly durationSeconds: number;
  readonly distanceMeters: number | null;
  readonly averagePowerWatts: number | null;
  readonly averageHeartRateBpm: number | null;
}
export interface DataQueryResult {
  readonly entries: readonly SessionSummary[];
  readonly inputRevision: string;
  readonly truncated: boolean;
  readonly coverage: "unknown";
}
export interface DataReader {
  query(query: DataQuery): Promise<DataQueryResult>;
}
export type JournalEntry = TrainingSession | Note;
export class CommittedWriteError extends Error {
  readonly code = "COMMITTED_PROJECTION_FAILED";
  constructor(
    readonly entryId: string,
    readonly revision: number,
    cause: unknown,
  ) {
    super(
      "Canonical record saved; reopen the journal to rebuild its local projections before retrying",
      { cause },
    );
    this.name = "CommittedWriteError";
  }
}
export class RevisionConflictError extends Error {
  constructor(message = "Revision conflict") {
    super(message);
    this.name = "RevisionConflictError";
  }
}
export interface SessionRepository {
  initialize(): Promise<void>;
  list(): Promise<readonly JournalEntry[]>;
  getById(id: string): Promise<JournalEntry | null>;
  save(entry: JournalEntry, expectedRevision?: number): Promise<void>;
  setArchived?(id: string, expectedRevision: number, archived: boolean): Promise<void>;
  listArchived?(): Promise<readonly JournalEntry[]>;
}
export interface JournalPort {
  list(query?: string): Promise<readonly JournalEntry[]>;
  get(id: string): Promise<JournalEntry | null>;
  save(entry: JournalEntry, expectedRevision?: number): Promise<void>;
}
export type SqlValue = string | number | null;
export interface Database {
  execute(sql: string, parameters?: readonly SqlValue[]): Promise<void>;
  query<T>(
    sql: string,
    parameters?: readonly SqlValue[],
  ): Promise<readonly T[]>;
  transaction(work: (database: Database) => Promise<void>): Promise<void>;
}
export interface FileStore {
  list(): Promise<readonly string[]>;
  read(name: string): Promise<string>;
  writeAtomic(name: string, content: string): Promise<void>;
}
export interface SessionIndex {
  initialize(): Promise<void>;
  matches?(entries: readonly JournalEntry[]): Promise<boolean>;
  rebuild(entries: readonly JournalEntry[]): Promise<void>;
  upsert(entry: JournalEntry): Promise<void>;
}

