import type { CalendarTime } from "./calendarExchange";

export interface TrainingParameterInput {
  readonly name: string;
  readonly valueWatts: number;
}

export interface TrainingParameterVersion extends TrainingParameterInput {
  readonly id: string;
  readonly version: number;
  readonly createdAt: string;
}

export type WorkoutTarget =
  | { readonly kind: "fixed"; readonly watts: number }
  | { readonly kind: "parameter"; readonly parameterId: string }
  | {
      readonly kind: "pinned";
      readonly parameterId: string;
      readonly version: number;
    };

export interface WorkoutInput {
  readonly title: string;
  readonly localDate: string;
  readonly timeZone: string;
  readonly blocks: readonly {
    readonly durationSeconds: number;
    readonly target: WorkoutTarget;
  }[];
}

export interface WorkoutPrescription {
  readonly blocks: readonly {
    readonly durationSeconds: number;
    readonly watts: number;
    readonly parameter: {
      readonly id: string;
      readonly version: number;
    } | null;
  }[];
}

export interface WorkoutEditRef {
  readonly id: string;
  readonly expectedRevision: number;
}

export interface WorkoutPreview {
  readonly planRevision: number;
  readonly input: WorkoutInput;
  readonly edit: WorkoutEditRef | null;
  readonly prescription: WorkoutPrescription;
}

interface WorkoutRevisionFields {
  readonly id: string;
  readonly revision: number;
  readonly title: string;
  readonly localDate: string;
  readonly timeZone: string;
  readonly prescription: WorkoutPrescription;
  readonly calendarTime?: CalendarTime;
}

export type WorkoutRevision = WorkoutRevisionFields &
  (
    | { readonly status: "scheduled" }
    | {
        readonly status: "completed";
        readonly execution: {
          readonly completedAt: string;
          readonly scheduledRevision: number;
          readonly prescription: WorkoutPrescription;
          readonly tags?: readonly "off_day"[];
        };
      }
  );

export interface PlanSnapshot {
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly parameters: readonly TrainingParameterVersion[];
  readonly workouts: readonly WorkoutRevision[];
}

export interface PlanSnapshotStore {
  load(): Promise<PlanSnapshot | null>;
  /** Commit once iff the current revision equals expectedRevision. A missing store has revision 0. */
  commit(expectedRevision: number, snapshot: PlanSnapshot): Promise<void>;
}

export interface TrainingPort {
  getPlan(): Promise<PlanSnapshot>;
  createParameter(
    input: TrainingParameterInput,
  ): Promise<TrainingParameterVersion>;
  reviseParameter(
    id: string,
    expectedVersion: number,
    input: TrainingParameterInput,
  ): Promise<TrainingParameterVersion>;
  previewWorkout(
    input: WorkoutInput,
    edit?: WorkoutEditRef,
  ): Promise<WorkoutPreview>;
  saveWorkout(preview: WorkoutPreview): Promise<WorkoutRevision>;
  completeWorkout(
    id: string,
    expectedRevision: number,
    options?: { readonly offDay: boolean },
  ): Promise<WorkoutRevision>;
}

