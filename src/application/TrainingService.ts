import { RevisionConflictError } from "../contracts";
import type { Clock, IdGenerator } from "../contracts";
import type {
  PlanSnapshot,
  PlanSnapshotStore,
  TrainingParameterInput,
  TrainingParameterVersion,
  TrainingPort,
  WorkoutEditRef,
  WorkoutInput,
  WorkoutPreview,
  WorkoutRevision,
} from "../contracts/training";
import { localDateAt } from "../domain";
import type { CalendarSchedule } from "../contracts/calendarExchange";
import { calendarDate, validateCalendarSchedule } from "../domain/calendarExchange";
import {
  emptyPlanSnapshot,
  latestParameter,
  latestWorkout,
  resolvePrescription,
  samePrescription,
  validateParameterInput,
  validatePlanSnapshot,
  validateTrainingId,
  validateTrainingInstant,
  validateTrainingRevision,
  validateWorkoutEdit,
  validateWorkoutInput,
  validateWorkoutPreview,
} from "../domain/training";

/** Coordinates parameter, schedule and execution revisions for one local plan. */
export class TrainingService implements TrainingPort {
  constructor(
    private readonly store: PlanSnapshotStore,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async getPlan(): Promise<PlanSnapshot> {
    const snapshot = await this.store.load();
    if (snapshot === null) return emptyPlanSnapshot();
    validatePlanSnapshot(snapshot);
    return JSON.parse(JSON.stringify(snapshot)) as PlanSnapshot;
  }

  async createParameter(
    input: TrainingParameterInput,
  ): Promise<TrainingParameterVersion> {
    validateParameterInput(input);
    const copy = { name: input.name.trim(), valueWatts: input.valueWatts };
    const snapshot = await this.getPlan();
    const id = this.ids.next();
    validateTrainingId(id);
    if (latestParameter(snapshot, id))
      throw new Error("Training parameter ID already exists");
    return this.saveParameter(snapshot, {
      ...copy,
      id,
      version: 1,
      createdAt: this.instant(),
    });
  }

  async reviseParameter(
    id: string,
    expectedVersion: number,
    input: TrainingParameterInput,
  ): Promise<TrainingParameterVersion> {
    validateTrainingId(id);
    validateTrainingRevision(expectedVersion);
    validateParameterInput(input);
    const copy = { name: input.name.trim(), valueWatts: input.valueWatts };
    const snapshot = await this.getPlan();
    if (latestParameter(snapshot, id)?.version !== expectedVersion) {
      throw new RevisionConflictError(
        "Training parameter changed; reload before saving",
      );
    }
    return this.saveParameter(snapshot, {
      ...copy,
      id,
      version: expectedVersion + 1,
      createdAt: this.instant(),
    });
  }

  async previewWorkout(
    input: WorkoutInput,
    edit?: WorkoutEditRef,
  ): Promise<WorkoutPreview> {
    validateWorkoutInput(input);
    if (edit !== undefined) validateWorkoutEdit(edit);
    const copy: WorkoutInput = {
      ...input,
      title: input.title.trim(),
      blocks: input.blocks.map((block) => ({
        ...block,
        target: { ...block.target },
      })),
    };
    const editCopy = edit ? { ...edit } : null;
    const snapshot = await this.getPlan();
    this.assertSchedulable(snapshot, copy, editCopy);
    return {
      planRevision: snapshot.revision,
      input: copy,
      edit: editCopy,
      prescription: resolvePrescription(copy, snapshot),
    };
  }

  async saveWorkout(preview: WorkoutPreview): Promise<WorkoutRevision> {
    validateWorkoutPreview(preview);
    const approved = JSON.parse(JSON.stringify(preview)) as WorkoutPreview;
    const snapshot = await this.getPlan();
    if (approved.planRevision !== snapshot.revision) {
      throw new RevisionConflictError(
        "Training plan changed; review the workout again",
      );
    }
    this.assertSchedulable(snapshot, approved.input, approved.edit);
    const prescription = resolvePrescription(approved.input, snapshot);
    if (!samePrescription(approved.prescription, prescription)) {
      throw new RevisionConflictError(
        "Workout target changed; review the workout again",
      );
    }
    const id = approved.edit ? approved.edit.id : this.ids.next();
    validateTrainingId(id);
    if (!approved.edit && latestWorkout(snapshot, id))
      throw new Error("Workout ID already exists");
    const previous = approved.edit ? latestWorkout(snapshot, id) : undefined;
    return this.saveWorkoutRevision(snapshot, {
      id,
      revision: approved.edit ? approved.edit.expectedRevision + 1 : 1,
      title: approved.input.title.trim(),
      localDate: approved.input.localDate,
      timeZone: approved.input.timeZone,
      status: "scheduled",
      prescription,
      ...(previous?.calendarTime && previous.localDate === approved.input.localDate && previous.timeZone === approved.input.timeZone
        ? { calendarTime: previous.calendarTime } : {}),
    });
  }

  async rescheduleFromCalendar(id: string, expectedRevision: number, schedule: CalendarSchedule): Promise<void> {
    validateCalendarSchedule(schedule);
    const snapshot = await this.getPlan();
    const current = this.requireScheduled(snapshot, { id, expectedRevision });
    const date = calendarDate(schedule.time);
    const timeZone = schedule.time.kind === "timed" ? schedule.time.timeZone : current.timeZone;
    const now = this.instant();
    if (date < localDateAt(now, timeZone) || current.localDate < localDateAt(now, current.timeZone))
      throw new Error("The calendar change would move a workout to or from a past date.");
    await this.saveWorkoutRevision(snapshot, {
      ...current, title: schedule.title, localDate: date, timeZone, revision: current.revision + 1,
      calendarTime: schedule.time,
    });
  }

  async completeWorkout(
    id: string,
    expectedRevision: number,
    options?: { readonly offDay: boolean },
  ): Promise<WorkoutRevision> {
    validateTrainingId(id);
    validateTrainingRevision(expectedRevision);
    const snapshot = await this.getPlan();
    const current = this.requireScheduled(snapshot, { id, expectedRevision });
    const completedAt = this.instant();
    if (current.localDate > localDateAt(completedAt, current.timeZone)) {
      throw new Error("A future workout cannot be completed yet");
    }
    return this.saveWorkoutRevision(snapshot, {
      ...current,
      revision: current.revision + 1,
      status: "completed",
      execution: {
        completedAt,
        scheduledRevision: current.revision,
        prescription: current.prescription,
        ...(options?.offDay ? { tags: ["off_day"] as const } : {}),
      },
    });
  }

  private instant(): string {
    const now = this.clock.now();
    validateTrainingInstant(now);
    return now;
  }

  private requireScheduled(snapshot: PlanSnapshot, edit: WorkoutEditRef) {
    const current = latestWorkout(snapshot, edit.id);
    if (!current || current.revision !== edit.expectedRevision) {
      throw new RevisionConflictError("Workout changed; reload before editing");
    }
    if (current.status !== "scheduled")
      throw new Error("Completed workouts cannot be edited");
    return current;
  }

  private assertSchedulable(
    snapshot: PlanSnapshot,
    input: WorkoutInput,
    edit: WorkoutEditRef | null,
  ) {
    const instant = this.instant();
    if (input.localDate < localDateAt(instant, input.timeZone)) {
      throw new Error("Schedule a workout for today or a future date");
    }
    if (edit) {
      const current = this.requireScheduled(snapshot, edit);
      if (current.localDate < localDateAt(instant, current.timeZone)) {
        throw new Error("Past workout prescriptions cannot be edited");
      }
    }
  }

  private async saveParameter(
    snapshot: PlanSnapshot,
    parameter: TrainingParameterVersion,
  ) {
    await this.persist({
      ...snapshot,
      revision: snapshot.revision + 1,
      parameters: [...snapshot.parameters, parameter],
    });
    return parameter;
  }

  private async saveWorkoutRevision(
    snapshot: PlanSnapshot,
    workout: WorkoutRevision,
  ) {
    await this.persist({
      ...snapshot,
      revision: snapshot.revision + 1,
      workouts: [...snapshot.workouts, workout],
    });
    return workout;
  }

  private async persist(snapshot: PlanSnapshot) {
    validatePlanSnapshot(snapshot);
    await this.store.commit(
      snapshot.revision - 1,
      JSON.parse(JSON.stringify(snapshot)) as PlanSnapshot,
    );
  }
}
