import type { RecordingSetup } from "./sessionStudio";

export type RecordingMode = "outdoor" | "indoor";

export interface RecordingPoint {
  readonly timestamp: number;
  readonly latitude: number;
  readonly longitude: number;
  readonly accuracy: number | null;
}

export interface RecordingState {
  readonly id: string;
  readonly mode: RecordingMode;
  readonly status: "recording" | "paused" | "finishing";
  readonly startedAt: number;
  /** Original recording timezone; optional only for recovery of earlier drafts. */
  readonly timeZone?: string;
  readonly activeSince: number | null;
  readonly activeMs: number;
  readonly segment: number;
  readonly points: readonly (RecordingPoint & { readonly segment: number })[];
  /** Cumulative active milliseconds at each lap boundary. */
  readonly laps: readonly number[];
  readonly cutoff: number | null;
  /** Chosen at finish and frozen with the cutoff; absent in earlier drafts. */
  readonly offDay?: boolean;
  readonly setup?: RecordingSetup;
  /** Pause and resume are stored as events; paused time writes no samples. Absent in earlier drafts. */
  readonly events?: readonly RecordingEvent[];
}

export interface RecordingEvent {
  readonly kind: "pause" | "resume";
  readonly at: number;
  /** Active milliseconds at the moment of the event. */
  readonly activeMs: number;
}

export interface RecordingFinishOptions {
  readonly offDay?: boolean;
}

export interface RecordingPort {
  get(): Promise<RecordingState | null>;
  start(mode: RecordingMode, setup?: RecordingSetup): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  lap(): Promise<void>;
  finish(options?: RecordingFinishOptions): Promise<string>;
  /** Right after Finish only: removes the saved session and returns to the paused recording. */
  undoFinish?(entryId: string): Promise<void>;
}

/** Serializes native sample callbacks and application commands in one transaction. */
export interface RecordingStore {
  read(): Promise<RecordingState | null>;
  update(
    transform: (current: RecordingState | null) => RecordingState | null,
  ): Promise<RecordingState | null>;
}

export interface RecordingLocationPort {
  /** Permissions/settings checks before starting an active interval; no recording writes. */
  prepare?(): Promise<void>;
  /** False confirms the persisted outdoor recorder no longer has a native GPS task. */
  isRunning?(): Promise<boolean>;
  start(): Promise<void>;
  stop(): Promise<void>;
}

/** Must use state.id for durable idempotency; finishing state/cutoff never changes on retry. */
export type RecordingSink = (state: RecordingState) => Promise<string>;

export interface RecordingClock {
  now(): number;
  timeZone?(): string;
}

