import { RevisionConflictError } from "../contracts";
import type {
  PlanAdjustmentPreview,
  PlanAdjustmentRequest,
  PlanRollbackPreview,
  ReviewedParameterChange,
  ReviewedWorkoutChange,
} from "../contracts/proposalPlan";
import type {
  PlanSnapshot,
  WorkoutPrescription,
  WorkoutRevision,
} from "../contracts/training";
import { isCalendarDate, localDateAt } from "./data";
import {
  latestParameter,
  latestWorkout,
  validateParameterInput,
  validatePlanSnapshot,
  validateTrainingId,
  validateTrainingInstant,
  validateTrainingRevision,
} from "./training";

type ScheduledWorkout = Extract<WorkoutRevision, { status: "scheduled" }>;

function isFuture(
  workout: WorkoutRevision,
  nowUtc: string,
): workout is ScheduledWorkout {
  return (
    workout.status === "scheduled" &&
    workout.localDate > localDateAt(nowUtc, workout.timeZone)
  );
}

function readRequest(request: PlanAdjustmentRequest): PlanAdjustmentRequest {
  const keys = [
    "parameterId",
    "deltaWatts",
    "maxDeltaWatts",
    "minWatts",
    "maxWatts",
    "throughLocalDate",
  ];
  if (
    typeof request !== "object" ||
    request === null ||
    Object.keys(request).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(request, key))
  ) {
    throw new Error("Invalid plan adjustment request");
  }
  const {
    parameterId,
    deltaWatts,
    maxDeltaWatts,
    minWatts,
    maxWatts,
    throughLocalDate,
  } = request;
  validateTrainingId(parameterId);
  validateParameterInput({ name: "Minimum power", valueWatts: minWatts });
  validateParameterInput({ name: "Maximum power", valueWatts: maxWatts });
  validateParameterInput({
    name: "Maximum power change",
    valueWatts: maxDeltaWatts,
  });
  if (
    !Number.isFinite(deltaWatts) ||
    deltaWatts === 0 ||
    Math.abs(deltaWatts) > maxDeltaWatts ||
    minWatts > maxWatts
  ) {
    throw new Error("Plan adjustment exceeds the approved change limits");
  }
  if (!isCalendarDate(throughLocalDate))
    throw new Error("Invalid last workout date");
  return {
    parameterId,
    deltaWatts,
    maxDeltaWatts,
    minWatts,
    maxWatts,
    throughLocalDate,
  };
}

function copyPrescription(
  prescription: WorkoutPrescription,
): WorkoutPrescription {
  return {
    blocks: prescription.blocks.map(
      ({ durationSeconds, watts, parameter }) => ({
        durationSeconds,
        watts,
        parameter: parameter
          ? { id: parameter.id, version: parameter.version }
          : null,
      }),
    ),
  };
}

function reviewWorkout(
  workout: ScheduledWorkout,
  indexes: readonly number[],
  parameter: ReviewedParameterChange,
): ReviewedWorkoutChange {
  const before = copyPrescription(workout.prescription);
  const changed = new Set(indexes);
  return {
    id: workout.id,
    revision: workout.revision,
    title: workout.title,
    localDate: workout.localDate,
    timeZone: workout.timeZone,
    blockIndexes: [...indexes],
    before,
    after: {
      blocks: before.blocks.map((block, index) =>
        changed.has(index)
          ? {
              durationSeconds: block.durationSeconds,
              watts: parameter.afterWatts,
              parameter: { id: parameter.id, version: parameter.version + 1 },
            }
          : block,
      ),
    },
  };
}

function compareWorkouts(
  left: ReviewedWorkoutChange,
  right: ReviewedWorkoutChange,
) {
  if (left.localDate !== right.localDate)
    return left.localDate < right.localDate ? -1 : 1;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

export function previewPlanAdjustment(
  plan: PlanSnapshot,
  request: PlanAdjustmentRequest,
  nowUtc: string,
): PlanAdjustmentPreview {
  validatePlanSnapshot(plan);
  validateTrainingInstant(nowUtc);
  const reviewedRequest = readRequest(request);
  const current = latestParameter(plan, reviewedRequest.parameterId);
  if (!current) throw new Error("Training parameter is unavailable");
  const afterWatts = current.valueWatts + reviewedRequest.deltaWatts;
  if (
    afterWatts === current.valueWatts ||
    afterWatts < reviewedRequest.minWatts ||
    afterWatts > reviewedRequest.maxWatts
  )
    throw new Error("Adjusted power is outside the approved bounds");
  validateParameterInput({ name: current.name, valueWatts: afterWatts });
  const parameter = {
    id: current.id,
    version: current.version,
    beforeWatts: current.valueWatts,
    afterWatts,
  };
  const heads = new Map(plan.workouts.map((workout) => [workout.id, workout]));
  const workouts = [...heads.values()]
    .flatMap((workout) => {
      if (
        !isFuture(workout, nowUtc) ||
        workout.localDate > reviewedRequest.throughLocalDate
      )
        return [];
      const indexes = workout.prescription.blocks.flatMap((block, index) =>
        block.parameter?.id === current.id &&
        block.parameter.version === current.version
          ? [index]
          : [],
      );
      return indexes.length ? [reviewWorkout(workout, indexes, parameter)] : [];
    })
    .sort(compareWorkouts);
  if (!workouts.length)
    throw new Error("No eligible future workouts are in the adjustment window");
  return {
    kind: "adjustment",
    request: reviewedRequest,
    planRevision: plan.revision,
    reviewedAt: nowUtc,
    parameter,
    workouts,
  };
}

/** Match JSON-shaped records by value, independently of property insertion order. */
function sameReviewedValue(expected: unknown, supplied: unknown): boolean {
  if (expected === supplied) return true;
  if (
    typeof expected !== "object" ||
    expected === null ||
    typeof supplied !== "object" ||
    supplied === null
  ) {
    return false;
  }
  if (Array.isArray(expected)) {
    return (
      Array.isArray(supplied) &&
      expected.length === supplied.length &&
      expected.every((item, index) => sameReviewedValue(item, supplied[index]))
    );
  }
  if (Array.isArray(supplied)) return false;
  const left = expected as Record<string, unknown>;
  const right = supplied as Record<string, unknown>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) =>
        Object.hasOwn(right, key) && sameReviewedValue(left[key], right[key]),
    )
  );
}

function checkReviewTime(reviewedAt: string, nowUtc: string) {
  validateTrainingInstant(reviewedAt);
  validateTrainingInstant(nowUtc);
  if (Date.parse(nowUtc) < Date.parse(reviewedAt)) {
    throw new RevisionConflictError(
      "The plan review time is ahead of the current time",
    );
  }
}

function createNextPlan(
  plan: PlanSnapshot,
  review: PlanAdjustmentPreview | PlanRollbackPreview,
  nowUtc: string,
): PlanSnapshot {
  const previous = latestParameter(plan, review.parameter.id)!;
  const parameter = {
    ...previous,
    version: previous.version + 1,
    valueWatts: review.parameter.afterWatts,
    createdAt: nowUtc,
  };
  const workouts = review.workouts.map((change): ScheduledWorkout => ({
    ...latestWorkout(plan, change.id),
    id: change.id,
    revision: change.revision + 1,
    title: change.title,
    localDate: change.localDate,
    timeZone: change.timeZone,
    status: "scheduled",
    prescription: copyPrescription(change.after),
  }));
  const next: PlanSnapshot = {
    schemaVersion: 1,
    revision: plan.revision + 1 + workouts.length,
    parameters: [...plan.parameters, parameter],
    workouts: [...plan.workouts, ...workouts],
  };
  validatePlanSnapshot(next);
  return next;
}

export function applyReviewedPlanAdjustment(
  plan: PlanSnapshot,
  preview: PlanAdjustmentPreview,
  nowUtc: string,
): PlanSnapshot {
  checkReviewTime(preview.reviewedAt, nowUtc);
  if (preview.planRevision !== plan.revision) {
    throw new RevisionConflictError(
      "Training plan changed since the adjustment review",
    );
  }
  const reviewed = previewPlanAdjustment(
    plan,
    preview.request,
    preview.reviewedAt,
  );
  if (!sameReviewedValue(reviewed, preview)) {
    throw new RevisionConflictError(
      "The exact workout adjustment review changed",
    );
  }
  let current: PlanAdjustmentPreview;
  try {
    current = previewPlanAdjustment(plan, preview.request, nowUtc);
  } catch {
    throw new RevisionConflictError(
      "The reviewed workouts are no longer eligible",
    );
  }
  if (
    !sameReviewedValue({ ...current, reviewedAt: preview.reviewedAt }, reviewed)
  ) {
    throw new RevisionConflictError(
      "The exact workout adjustment scope changed",
    );
  }
  return createNextPlan(plan, current, nowUtc);
}

export function previewPlanRollback(
  plan: PlanSnapshot,
  appliedPreview: PlanAdjustmentPreview,
  nowUtc: string,
): PlanRollbackPreview {
  validatePlanSnapshot(plan);
  checkReviewTime(appliedPreview.reviewedAt, nowUtc);
  validateTrainingRevision(appliedPreview.planRevision);
  const { id, version } = appliedPreview.parameter;
  validateTrainingId(id);
  validateTrainingRevision(version);
  const appliedIndex = plan.parameters.findIndex(
    (parameter) => parameter.id === id && parameter.version === version + 1,
  );
  const applied = plan.parameters[appliedIndex];
  if (!applied || latestParameter(plan, id) !== applied) {
    throw new RevisionConflictError(
      "The applied training parameter was changed or is missing",
    );
  }
  const previousWorkoutCount = appliedPreview.planRevision - appliedIndex;
  if (previousWorkoutCount < 0 || previousWorkoutCount > plan.workouts.length) {
    throw new RevisionConflictError(
      "The original review does not match the plan history",
    );
  }
  const previous: PlanSnapshot = {
    schemaVersion: 1,
    revision: appliedPreview.planRevision,
    parameters: plan.parameters.slice(0, appliedIndex),
    workouts: plan.workouts.slice(0, previousWorkoutCount),
  };
  const approved = applyReviewedPlanAdjustment(
    previous,
    appliedPreview,
    applied.createdAt,
  );
  if (!sameReviewedValue(approved.parameters.at(-1), applied)) {
    throw new RevisionConflictError(
      "The applied parameter does not match the approved review",
    );
  }
  checkReviewTime(applied.createdAt, nowUtc);
  const parameter = {
    id,
    version: applied.version,
    beforeWatts: applied.valueWatts,
    afterWatts: appliedPreview.parameter.beforeWatts,
  };
  const workouts = approved.workouts
    .slice(previousWorkoutCount)
    .map((expected, index) => {
      const head = latestWorkout(plan, expected.id);
      if (
        !head ||
        !isFuture(head, nowUtc) ||
        !sameReviewedValue(expected, head) ||
        !sameReviewedValue(
          expected,
          plan.workouts[previousWorkoutCount + index],
        )
      ) {
        throw new RevisionConflictError(
          "An affected workout was completed, changed or is no longer in the future",
        );
      }
      return reviewWorkout(
        head,
        appliedPreview.workouts[index]!.blockIndexes,
        parameter,
      );
    });
  const original = previewPlanAdjustment(
    previous,
    appliedPreview.request,
    appliedPreview.reviewedAt,
  );
  return {
    kind: "rollback",
    original,
    planRevision: plan.revision,
    reviewedAt: nowUtc,
    parameter,
    workouts,
  };
}

export function applyReviewedPlanRollback(
  plan: PlanSnapshot,
  preview: PlanRollbackPreview,
  nowUtc: string,
): PlanSnapshot {
  checkReviewTime(preview.reviewedAt, nowUtc);
  if (preview.planRevision !== plan.revision) {
    throw new RevisionConflictError(
      "Training plan changed since the rollback review",
    );
  }
  const current = previewPlanRollback(plan, preview.original, nowUtc);
  if (
    !sameReviewedValue({ ...current, reviewedAt: preview.reviewedAt }, preview)
  ) {
    throw new RevisionConflictError("The exact workout rollback scope changed");
  }
  return createNextPlan(plan, current, nowUtc);
}
