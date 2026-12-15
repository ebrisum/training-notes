import type {
  PlanSnapshot,
  TrainingParameterInput,
  TrainingParameterVersion,
  WorkoutEditRef,
  WorkoutInput,
  WorkoutPrescription,
  WorkoutPreview,
  WorkoutRevision,
} from "../contracts/training";
import { isCalendarDate } from "./data";
import { calendarDate, sameCalendarTime, validateCalendarTime } from "./calendarExchange";

const MAX_BLOCKS = 8;
const MAX_DURATION_SECONDS = 24 * 60 * 60;

function fields(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected a training record");
  }
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).length !== keys.length ||
    !keys.every((key) => Object.prototype.hasOwnProperty.call(record, key))
  ) {
    throw new Error("Invalid training record fields");
  }
  return record;
}

export function validateTrainingId(id: unknown): asserts id is string {
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(id)) {
    throw new Error("Invalid training ID");
  }
}

export function validateTrainingRevision(
  value: unknown,
): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new Error("Invalid training revision");
  }
}

function validateLabel(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.length > 120) {
    throw new Error(
      "Training names and titles must contain 1 to 120 characters",
    );
  }
}

function validateWatts(value: unknown) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value <= 0 ||
    value > 5000
  ) {
    throw new Error("Power must be greater than zero and at most 5000 W");
  }
}

function validateDateAndZone(date: unknown, zone: unknown) {
  if (!isCalendarDate(date)) throw new Error("Invalid workout date");
  if (typeof zone !== "string" || !zone || zone.length > 100) {
    throw new Error("Invalid workout timezone");
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
  } catch {
    throw new Error("Invalid workout timezone");
  }
}

export function validateTrainingInstant(
  value: unknown,
): asserts value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString() !==
      (value.includes(".") ? value : value.replace("Z", ".000Z"))
  ) {
    throw new Error("Invalid training UTC instant");
  }
}

export function validateParameterInput(
  value: unknown,
): asserts value is TrainingParameterInput {
  const input = fields(value, ["name", "valueWatts"]);
  validateLabel(input.name);
  validateWatts(input.valueWatts);
}

function validateBlockList(
  value: unknown,
  validateBlock: (block: unknown) => Record<string, unknown>,
) {
  if (!Array.isArray(value) || !value.length || value.length > MAX_BLOCKS) {
    throw new Error("A workout needs one to eight blocks");
  }
  let total = 0;
  for (const item of value) {
    const { durationSeconds } = validateBlock(item);
    validateTrainingRevision(durationSeconds);
    total += durationSeconds;
    if (total > MAX_DURATION_SECONDS) {
      throw new Error("A workout cannot exceed 24 hours");
    }
  }
}

export function validateWorkoutInput(
  value: unknown,
): asserts value is WorkoutInput {
  const input = fields(value, ["title", "localDate", "timeZone", "blocks"]);
  validateLabel(input.title);
  validateDateAndZone(input.localDate, input.timeZone);
  validateBlockList(input.blocks, (item) => {
    const block = fields(item, ["durationSeconds", "target"]);
    if ((block.target as { kind?: unknown } | null)?.kind === "fixed") {
      validateWatts(fields(block.target, ["kind", "watts"]).watts);
    } else if ((block.target as { kind?: unknown } | null)?.kind === "pinned") {
      const target = fields(block.target, ["kind", "parameterId", "version"]);
      validateTrainingId(target.parameterId);
      validateTrainingRevision(target.version);
    } else {
      const target = fields(block.target, ["kind", "parameterId"]);
      if (target.kind !== "parameter")
        throw new Error("Invalid workout target");
      validateTrainingId(target.parameterId);
    }
    return block;
  });
}

export function validateWorkoutEdit(
  value: unknown,
): asserts value is WorkoutEditRef {
  const edit = fields(value, ["id", "expectedRevision"]);
  validateTrainingId(edit.id);
  validateTrainingRevision(edit.expectedRevision);
}

export function validatePrescription(
  value: unknown,
): asserts value is WorkoutPrescription {
  const prescription = fields(value, ["blocks"]);
  validateBlockList(prescription.blocks, (item) => {
    const block = fields(item, ["durationSeconds", "watts", "parameter"]);
    validateWatts(block.watts);
    if (block.parameter !== null) {
      const ref = fields(block.parameter, ["id", "version"]);
      validateTrainingId(ref.id);
      validateTrainingRevision(ref.version);
    }
    return block;
  });
}

export function validateWorkoutPreview(
  value: unknown,
): asserts value is WorkoutPreview {
  const preview = fields(value, [
    "planRevision",
    "input",
    "edit",
    "prescription",
  ]);
  if (preview.planRevision !== 0)
    validateTrainingRevision(preview.planRevision);
  validateWorkoutInput(preview.input);
  if (preview.edit !== null) validateWorkoutEdit(preview.edit);
  validatePrescription(preview.prescription);
}

export function latestParameter(
  snapshot: PlanSnapshot,
  id: string,
): TrainingParameterVersion | undefined {
  return snapshot.parameters.findLast((parameter) => parameter.id === id);
}

export function latestWorkout(
  snapshot: PlanSnapshot,
  id: string,
): WorkoutRevision | undefined {
  return snapshot.workouts.findLast((workout) => workout.id === id);
}

export function resolvePrescription(
  input: WorkoutInput,
  snapshot: PlanSnapshot,
): WorkoutPrescription {
  return {
    blocks: input.blocks.map(({ durationSeconds, target }) => {
      if (target.kind === "fixed") {
        return { durationSeconds, watts: target.watts, parameter: null };
      }
      const parameter =
        target.kind === "pinned"
          ? snapshot.parameters.find(
              (item) =>
                item.id === target.parameterId &&
                item.version === target.version,
            )
          : latestParameter(snapshot, target.parameterId);
      if (!parameter) throw new Error("Training parameter is unavailable");
      return {
        durationSeconds,
        watts: parameter.valueWatts,
        parameter: { id: parameter.id, version: parameter.version },
      };
    }),
  };
}

export function samePrescription(
  left: WorkoutPrescription,
  right: WorkoutPrescription,
): boolean {
  return (
    left.blocks.length === right.blocks.length &&
    left.blocks.every((block, index) => {
      const other = right.blocks[index]!;
      return (
        block.durationSeconds === other.durationSeconds &&
        block.watts === other.watts &&
        block.parameter?.id === other.parameter?.id &&
        block.parameter?.version === other.parameter?.version
      );
    })
  );
}

export function validatePlanSnapshot(
  value: unknown,
): asserts value is PlanSnapshot {
  const snapshot = fields(value, [
    "schemaVersion",
    "revision",
    "parameters",
    "workouts",
  ]);
  if (
    snapshot.schemaVersion !== 1 ||
    !Array.isArray(snapshot.parameters) ||
    !Array.isArray(snapshot.workouts)
  ) {
    throw new Error("Invalid training snapshot schema");
  }
  if (snapshot.revision !== 0) validateTrainingRevision(snapshot.revision);
  if (
    snapshot.revision !==
    snapshot.parameters.length + snapshot.workouts.length
  ) {
    throw new Error("Training snapshot revision does not match its history");
  }
  const latestVersions = new Map<string, number>();
  const wattsByRef = new Map<string, number>();
  for (const value of snapshot.parameters) {
    const parameter = fields(value, [
      "id",
      "version",
      "name",
      "valueWatts",
      "createdAt",
    ]);
    validateTrainingId(parameter.id);
    validateTrainingRevision(parameter.version);
    validateLabel(parameter.name);
    validateWatts(parameter.valueWatts);
    validateTrainingInstant(parameter.createdAt);
    if (parameter.version !== (latestVersions.get(parameter.id) ?? 0) + 1) {
      throw new Error("Invalid training parameter history");
    }
    latestVersions.set(parameter.id, parameter.version);
    wattsByRef.set(
      `${parameter.id}:${parameter.version}`,
      parameter.valueWatts as number,
    );
  }
  const latestById = new Map<string, WorkoutRevision>();
  for (const value of snapshot.workouts) {
    const completed =
      (value as { status?: unknown } | null)?.status === "completed";
    const hasCalendarTime = !!value && typeof value === "object" && Object.hasOwn(value, "calendarTime");
    const workout = fields(value, [
      "id",
      "revision",
      "title",
      "localDate",
      "timeZone",
      "prescription",
      "status",
      ...(completed ? ["execution"] : []),
      ...(hasCalendarTime ? ["calendarTime"] : []),
    ]);
    if (!completed && workout.status !== "scheduled")
      throw new Error("Invalid workout status");
    validateTrainingId(workout.id);
    validateTrainingRevision(workout.revision);
    validateLabel(workout.title);
    validateDateAndZone(workout.localDate, workout.timeZone);
    let calendarTime: WorkoutRevision["calendarTime"];
    if (hasCalendarTime) {
      validateCalendarTime(workout.calendarTime);
      calendarTime = workout.calendarTime;
      if (calendarDate(calendarTime) !== workout.localDate ||
          (calendarTime.kind === "timed" && calendarTime.timeZone !== workout.timeZone))
        throw new Error("Calendar timing does not match the scheduled workout date");
    }
    validatePrescription(workout.prescription);
    for (const block of workout.prescription.blocks) {
      if (
        block.parameter &&
        wattsByRef.get(`${block.parameter.id}:${block.parameter.version}`) !==
          block.watts
      ) {
        throw new Error(
          "Workout power differs from its pinned parameter version",
        );
      }
    }
    const previous = latestById.get(workout.id);
    if (
      previous?.status === "completed" ||
      workout.revision !== (previous?.revision ?? 0) + 1
    ) {
      throw new Error("Invalid workout revision history");
    }
    if (completed) {
      const hasTags = !!workout.execution && typeof workout.execution === "object" &&
        Object.hasOwn(workout.execution, "tags");
      const execution = fields(workout.execution, [
        "completedAt",
        "scheduledRevision",
        "prescription",
        ...(hasTags ? ["tags"] : []),
      ]);
      if (hasTags && (!Array.isArray(execution.tags) || execution.tags.length !== 1 || execution.tags[0] !== "off_day"))
        throw new Error("Invalid workout completion tags");
      validateTrainingInstant(execution.completedAt);
      validatePrescription(execution.prescription);
      if (
        !previous ||
        execution.scheduledRevision !== previous.revision ||
        workout.title !== previous.title ||
        workout.localDate !== previous.localDate ||
        workout.timeZone !== previous.timeZone ||
        (calendarTime ? !previous.calendarTime || !sameCalendarTime(calendarTime, previous.calendarTime) : !!previous.calendarTime) ||
        !samePrescription(workout.prescription, previous.prescription) ||
        !samePrescription(execution.prescription, previous.prescription)
      ) {
        throw new Error(
          "Completed workout does not match its scheduled prescription",
        );
      }
    }
    latestById.set(workout.id, value as WorkoutRevision);
  }
}

export function parsePlanSnapshot(value: unknown): PlanSnapshot {
  validatePlanSnapshot(value);
  return value;
}

export function emptyPlanSnapshot(): PlanSnapshot {
  return { schemaVersion: 1, revision: 0, parameters: [], workouts: [] };
}
