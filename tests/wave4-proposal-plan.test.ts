import assert from "node:assert/strict";
import test from "node:test";
import { RevisionConflictError } from "../src/contracts";
import type { PlanAdjustmentRequest } from "../src/contracts/proposalPlan";
import type {
  PlanSnapshot,
  TrainingParameterVersion,
  WorkoutRevision,
} from "../src/contracts/training";
import {
  applyReviewedPlanAdjustment,
  applyReviewedPlanRollback,
  previewPlanAdjustment,
  previewPlanRollback,
} from "../src/domain/proposalPlan";
import {
  latestParameter,
  latestWorkout,
  validatePlanSnapshot,
} from "../src/domain/training";

type Scheduled = Extract<WorkoutRevision, { status: "scheduled" }>;
const reviewedAt = "2026-12-03T23:30:00.000Z";
const appliedAt = "2026-12-04T07:00:00.000Z";
const reversedAt = "2026-12-04T08:00:00.000Z";
const request: PlanAdjustmentRequest = {
  parameterId: "tempo",
  deltaWatts: 5,
  maxDeltaWatts: 10,
  minWatts: 180,
  maxWatts: 230,
  throughLocalDate: "2026-12-07",
};

function scheduled(id: string, localDate: string): Scheduled {
  return {
    id,
    title: `Synthetic ${id}`,
    localDate,
    timeZone: "Europe/Amsterdam",
    revision: 1,
    status: "scheduled",
    prescription: {
      blocks: [
        { durationSeconds: 300, watts: 120, parameter: null },
        {
          durationSeconds: 600,
          watts: 200,
          parameter: { id: "tempo", version: 2 },
        },
        {
          durationSeconds: 400,
          watts: 190,
          parameter: { id: "tempo", version: 1 },
        },
        {
          durationSeconds: 200,
          watts: 260,
          parameter: { id: "different", version: 1 },
        },
        {
          durationSeconds: 600,
          watts: 200,
          parameter: { id: "tempo", version: 2 },
        },
      ],
    },
  };
}

function fixture(): PlanSnapshot {
  const createdAt = "2026-11-30T12:00:00.000Z";
  const parameters: readonly TrainingParameterVersion[] = [
    {
      id: "tempo",
      version: 1,
      name: "Synthetic tempo",
      valueWatts: 190,
      createdAt,
    },
    {
      id: "tempo",
      version: 2,
      name: "Synthetic tempo",
      valueWatts: 200,
      createdAt,
    },
    {
      id: "different",
      version: 1,
      name: "Synthetic interval",
      valueWatts: 260,
      createdAt,
    },
  ];
  const old = scheduled("finished", "2026-12-02");
  const workouts: readonly WorkoutRevision[] = [
    old,
    {
      ...old,
      revision: 2,
      status: "completed",
      execution: {
        completedAt: "2026-12-02T18:00:00.000Z",
        scheduledRevision: 1,
        prescription: old.prescription,
      },
    },
    scheduled("outside", "2026-12-08"),
    scheduled("later", "2026-12-07"),
    scheduled("earlier", "2026-12-05"),
    scheduled("today", "2026-12-04"),
  ];
  return {
    schemaVersion: 1,
    revision: parameters.length + workouts.length,
    parameters,
    workouts,
  };
}

test("T10 previews exactly the future head-linked blocks and leaves the plan unchanged until applied", () => {
  const plan = fixture();
  const unchanged = JSON.stringify(plan);
  const preview = previewPlanAdjustment(plan, request, reviewedAt);
  assert.equal(JSON.stringify(plan), unchanged);
  assert.deepEqual(preview.parameter, {
    id: "tempo",
    version: 2,
    beforeWatts: 200,
    afterWatts: 205,
  });
  assert.deepEqual(
    preview.workouts.map(({ id, revision, blockIndexes }) => ({
      id,
      revision,
      blockIndexes,
    })),
    [
      { id: "earlier", revision: 1, blockIndexes: [1, 4] },
      { id: "later", revision: 1, blockIndexes: [1, 4] },
    ],
  );
  assert.deepEqual(
    preview.workouts[0]?.after.blocks.map(({ watts }) => watts),
    [120, 205, 190, 260, 205],
  );

  const applied = applyReviewedPlanAdjustment(plan, preview, appliedAt);
  validatePlanSnapshot(applied);
  assert.equal(applied.revision, plan.revision + 3);
  assert.deepEqual(applied.parameters.slice(0, -1), plan.parameters);
  assert.deepEqual(applied.workouts.slice(0, -2), plan.workouts);
  assert.equal(latestParameter(applied, "tempo")?.valueWatts, 205);
  assert.deepEqual(
    latestWorkout(applied, "earlier")?.prescription,
    preview.workouts[0]?.after,
  );
  assert.deepEqual(
    latestWorkout(applied, "finished"),
    latestWorkout(plan, "finished"),
  );
  assert.deepEqual(
    latestWorkout(applied, "today"),
    latestWorkout(plan, "today"),
  );
  assert.equal(JSON.stringify(plan), unchanged);
});

test("rejects out-of-bounds, expired, reordered-scope, repeated and forged approvals", () => {
  const plan = fixture();
  const review = previewPlanAdjustment(plan, request, reviewedAt);
  assert.throws(
    () =>
      previewPlanAdjustment(plan, { ...request, deltaWatts: 11 }, reviewedAt),
    /limits/,
  );
  assert.throws(
    () =>
      previewPlanAdjustment(plan, { ...request, maxWatts: 202 }, reviewedAt),
    /bounds/,
  );
  assert.throws(
    () =>
      previewPlanAdjustment(
        plan,
        { ...request, throughLocalDate: "2026-12-04" },
        reviewedAt,
      ),
    /No eligible/,
  );
  assert.throws(
    () =>
      applyReviewedPlanAdjustment(
        plan,
        { ...review, workouts: review.workouts.slice(1) },
        appliedAt,
      ),
    RevisionConflictError,
  );
  assert.throws(
    () =>
      applyReviewedPlanAdjustment(
        plan,
        { ...review, workouts: [...review.workouts].reverse() },
        appliedAt,
      ),
    RevisionConflictError,
  );
  assert.throws(
    () => applyReviewedPlanAdjustment(plan, review, "2026-12-05T07:00:00.000Z"),
    RevisionConflictError,
  );
  const applied = applyReviewedPlanAdjustment(plan, review, appliedAt);
  assert.throws(
    () => applyReviewedPlanAdjustment(applied, review, appliedAt),
    RevisionConflictError,
  );
});

test("T10 rollback restores watts through new versions and retains applied prescriptions", () => {
  const plan = fixture();
  const preview = previewPlanAdjustment(plan, request, reviewedAt);
  const applied = applyReviewedPlanAdjustment(plan, preview, appliedAt);
  const rollback = previewPlanRollback(applied, preview, reversedAt);
  assert.deepEqual(rollback.parameter, {
    id: "tempo",
    version: 3,
    beforeWatts: 205,
    afterWatts: 200,
  });
  assert.deepEqual(rollback.workouts[0]?.blockIndexes, [1, 4]);
  assert.deepEqual(rollback.workouts[0]?.after.blocks[1]?.parameter, {
    id: "tempo",
    version: 4,
  });

  const next = applyReviewedPlanRollback(
    applied,
    structuredClone(rollback),
    reversedAt,
  );
  validatePlanSnapshot(next);
  assert.deepEqual(next.parameters.slice(0, -1), applied.parameters);
  assert.deepEqual(next.workouts.slice(0, -2), applied.workouts);
  assert.deepEqual(
    latestWorkout(next, "earlier")?.prescription.blocks.map(
      ({ watts }) => watts,
    ),
    [120, 200, 190, 260, 200],
  );
  assert.throws(
    () => applyReviewedPlanRollback(next, rollback, reversedAt),
    RevisionConflictError,
  );
});

test("rollback rejects a modified parameter, edited or completed workout, and a forged original preview", () => {
  const plan = fixture();
  const original = previewPlanAdjustment(plan, request, reviewedAt);
  const applied = applyReviewedPlanAdjustment(plan, original, appliedAt);
  const head = requireScheduled(applied, "earlier");
  const edited: WorkoutRevision = {
    ...head,
    title: "Later edit",
    revision: head.revision + 1,
  };
  const completed: WorkoutRevision = {
    ...head,
    status: "completed",
    revision: head.revision + 1,
    execution: {
      completedAt: reversedAt,
      scheduledRevision: head.revision,
      prescription: head.prescription,
    },
  };
  for (const later of [edited, completed]) {
    const changed = {
      ...applied,
      revision: applied.revision + 1,
      workouts: [...applied.workouts, later],
    };
    assert.throws(
      () => previewPlanRollback(changed, original, reversedAt),
      RevisionConflictError,
    );
  }
  const parameter = latestParameter(applied, "tempo")!;
  const changedParameter = {
    ...applied,
    revision: applied.revision + 1,
    parameters: [
      ...applied.parameters,
      { ...parameter, version: parameter.version + 1, valueWatts: 210 },
    ],
  };
  assert.throws(
    () => previewPlanRollback(changedParameter, original, reversedAt),
    RevisionConflictError,
  );
  assert.throws(
    () =>
      previewPlanRollback(
        applied,
        { ...original, workouts: original.workouts.slice(1) },
        reversedAt,
      ),
    RevisionConflictError,
  );
  assert.throws(
    () => previewPlanRollback(applied, original, "2026-12-05T07:00:00.000Z"),
    RevisionConflictError,
  );
});

function requireScheduled(plan: PlanSnapshot, id: string): Scheduled {
  const head = latestWorkout(plan, id);
  if (!head || head.status !== "scheduled")
    throw new Error("Missing scheduled fixture");
  return head;
}
