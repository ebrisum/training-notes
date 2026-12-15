import assert from "node:assert/strict";
import test from "node:test";
import { TrainingService } from "../src/application/TrainingService";
import { RevisionConflictError } from "../src/contracts";
import type {
  PlanSnapshot,
  PlanSnapshotStore,
  WorkoutInput,
} from "../src/contracts/training";
import {
  emptyPlanSnapshot,
  latestWorkout,
  parsePlanSnapshot,
} from "../src/domain/training";

class MemoryPlans implements PlanSnapshotStore {
  snapshot: PlanSnapshot | null = null;

  async load() {
    return this.snapshot;
  }

  async commit(expectedRevision: number, snapshot: PlanSnapshot) {
    if ((this.snapshot?.revision ?? 0) !== expectedRevision) {
      throw new RevisionConflictError();
    }
    this.snapshot = snapshot;
  }
}

function fixture() {
  const store = new MemoryPlans();
  let instant = "2026-12-02T23:30:00Z";
  let sequence = 0;
  const clock = { now: () => instant };
  const ids = { next: () => `training-${++sequence}` };
  return {
    store,
    service: new TrainingService(store, clock, ids),
    reopen: () => new TrainingService(store, clock, ids),
    setNow(value: string) {
      instant = value;
    },
  };
}

function workout(parameterId: string, date = "2026-12-03"): WorkoutInput {
  return {
    title: "Synthetic indoor cycling",
    localDate: date,
    timeZone: "Europe/Amsterdam",
    blocks: [
      { durationSeconds: 300, target: { kind: "fixed", watts: 120 } },
      { durationSeconds: 900, target: { kind: "parameter", parameterId } },
    ],
  };
}

test("workout metadata revisions can preserve their historical target link", async () => {
  const { service } = fixture();
  const parameter = await service.createParameter({
    name: "Synthetic target",
    valueWatts: 200,
  });
  const original = await service.saveWorkout(
    await service.previewWorkout(workout(parameter.id)),
  );
  await service.reviseParameter(parameter.id, 1, {
    name: parameter.name,
    valueWatts: 205,
  });
  const revised = await service.saveWorkout(
    await service.previewWorkout(
      {
        ...workout(parameter.id),
        title: "Synthetic renamed ride",
        blocks: [
          {
            durationSeconds: 900,
            target: { kind: "pinned", parameterId: parameter.id, version: 1 },
          },
        ],
      },
      { id: original.id, expectedRevision: original.revision },
    ),
  );
  assert.deepEqual(revised.prescription.blocks[0], {
    durationSeconds: 900,
    watts: 200,
    parameter: { id: parameter.id, version: 1 },
  });
});

test("scheduled and completed prescriptions retain pinned watts through parameter changes", async () => {
  const { service, reopen } = fixture();
  assert.deepEqual(await service.getPlan(), emptyPlanSnapshot());
  const parameter = await service.createParameter({
    name: "Tempo",
    valueWatts: 200,
  });
  const preview = await service.previewWorkout(workout(parameter.id));
  const original = await service.saveWorkout(preview);
  const revised = await service.reviseParameter(parameter.id, 1, {
    name: "Tempo",
    valueWatts: 205,
  });
  assert.equal(revised.version, 2);
  const restarted = reopen();
  assert.deepEqual(
    latestWorkout(await restarted.getPlan(), original.id)?.prescription
      .blocks[1],
    {
      durationSeconds: 900,
      watts: 200,
      parameter: { id: parameter.id, version: 1 },
    },
  );
  const newer = await restarted.saveWorkout(
    await restarted.previewWorkout(workout(parameter.id)),
  );
  assert.equal(newer.prescription.blocks[1]?.watts, 205);
  const completed = await restarted.completeWorkout(original.id, 1);
  assert.equal(completed.status, "completed");
  if (completed.status !== "completed")
    throw new Error("Expected a completion");
  assert.deepEqual(completed.execution.prescription, original.prescription);
  assert.equal(completed.execution.scheduledRevision, 1);
  await assert.rejects(
    restarted.previewWorkout(workout(parameter.id), {
      id: original.id,
      expectedRevision: completed.revision,
    }),
    /completed/i,
  );
  const snapshot = await restarted.getPlan();
  assert.equal(
    snapshot.workouts.filter((entry) => entry.id === original.id).length,
    2,
  );
  assert.deepEqual(
    snapshot.parameters.map((entry) => entry.valueWatts),
    [200, 205],
  );
});

test("explicit rescheduling preserves the previous prescription and prevents stale writes", async () => {
  const { service } = fixture();
  const parameter = await service.createParameter({
    name: "Tempo",
    valueWatts: 200,
  });
  const original = await service.saveWorkout(
    await service.previewWorkout(workout(parameter.id)),
  );
  const stale = await service.previewWorkout(
    workout(parameter.id, "2026-12-05"),
    { id: original.id, expectedRevision: 1 },
  );
  await service.reviseParameter(parameter.id, 1, {
    name: "Tempo",
    valueWatts: 205,
  });
  await assert.rejects(service.saveWorkout(stale), RevisionConflictError);
  assert.equal((await service.getPlan()).workouts.length, 1);
  const nextPreview = await service.previewWorkout(
    workout(parameter.id, "2026-12-05"),
    { id: original.id, expectedRevision: 1 },
  );
  const rescheduled = await service.saveWorkout(nextPreview);
  assert.equal(rescheduled.id, original.id);
  assert.equal(rescheduled.revision, 2);
  assert.equal(rescheduled.prescription.blocks[1]?.watts, 205);
  assert.deepEqual((await service.getPlan()).workouts[0], original);
  await assert.rejects(
    service.completeWorkout(original.id, 1),
    RevisionConflictError,
  );
  await assert.rejects(service.completeWorkout(original.id, 2), /future/i);
});

test("concurrent saves against one preview cannot create duplicate calendar entries", async () => {
  const { service, reopen } = fixture();
  const parameter = await service.createParameter({
    name: "Tempo",
    valueWatts: 200,
  });
  const preview = await service.previewWorkout(workout(parameter.id));
  const results = await Promise.allSettled([
    service.saveWorkout(preview),
    reopen().saveWorkout(preview),
  ]);
  assert.equal(
    results.filter((result) => result.status === "fulfilled").length,
    1,
  );
  const rejected = results.find((result) => result.status === "rejected");
  assert.ok(rejected?.reason instanceof RevisionConflictError);
  assert.equal((await reopen().getPlan()).workouts.length, 1);
});

test("workout preview and date validation reject unsafe or stale inputs before commit", async () => {
  const { service, setNow } = fixture();
  await assert.rejects(
    service.createParameter({
      name: "Invalid",
      valueWatts: Number.POSITIVE_INFINITY,
    }),
    /power/i,
  );
  const parameter = await service.createParameter({
    name: "Tempo",
    valueWatts: 200,
  });
  const input = workout(parameter.id);
  await assert.rejects(
    service.previewWorkout({
      ...input,
      blocks: Array.from({ length: 9 }, () => input.blocks[0]!),
    }),
    /eight/i,
  );
  await assert.rejects(
    service.previewWorkout({
      ...input,
      blocks: [
        { durationSeconds: 86401, target: { kind: "fixed", watts: 100 } },
      ],
    }),
    /24 hours/i,
  );
  await assert.rejects(
    service.previewWorkout({ ...input, timeZone: "Mars/Base" }),
    /timezone/i,
  );
  await assert.rejects(
    service.previewWorkout(workout("future-parameter")),
    /unavailable/i,
  );
  const preview = await service.previewWorkout(input);
  await assert.rejects(
    service.saveWorkout({
      ...preview,
      prescription: {
        blocks: preview.prescription.blocks.map((block) => ({
          ...block,
          watts: 250,
        })),
      },
    }),
    RevisionConflictError,
  );
  setNow("2026-12-03T23:30:00Z");
  await assert.rejects(service.saveWorkout(preview), /future/i);
  assert.deepEqual((await service.getPlan()).workouts, []);
});

test("restored snapshot rejects altered frozen power, completion and revision history", async () => {
  const { service } = fixture();
  const parameter = await service.createParameter({
    name: "Tempo",
    valueWatts: 200,
  });
  const saved = await service.saveWorkout(
    await service.previewWorkout(workout(parameter.id)),
  );
  const completed = await service.completeWorkout(saved.id, 1);
  if (completed.status !== "completed")
    throw new Error("Expected a completion");
  const plan = await service.getPlan();
  assert.deepEqual(parsePlanSnapshot(JSON.parse(JSON.stringify(plan))), plan);
  assert.throws(
    () => parsePlanSnapshot({ ...plan, revision: 999 }),
    /history/i,
  );
  assert.throws(
    () =>
      parsePlanSnapshot({
        ...plan,
        parameters: [{ ...parameter, valueWatts: 205 }],
      }),
    /pinned/i,
  );
  assert.throws(
    () =>
      parsePlanSnapshot({
        ...plan,
        workouts: [
          saved,
          {
            ...completed,
            execution: { ...completed.execution, scheduledRevision: 50 },
          },
        ],
      }),
    /scheduled prescription/i,
  );
});

test("port results do not expose an in-memory store's committed object to mutation", async () => {
  const { service } = fixture();
  const parameter = await service.createParameter({
    name: "Tempo",
    valueWatts: 200,
  });
  Object.assign(parameter, { valueWatts: 300 });
  const read = await service.getPlan();
  Object.assign(read.parameters[0]!, { valueWatts: 350 });
  assert.equal((await service.getPlan()).parameters[0]?.valueWatts, 200);
});
