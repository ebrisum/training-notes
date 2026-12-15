import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { FileStore } from "../src/contracts";
import { MetricService } from "../src/application/MetricService";
import { TrainingService } from "../src/application/TrainingService";
import {
  builtInMetricDefinitions,
  parseMetricCatalogSnapshot,
} from "../src/domain/metrics";
import { emptyPlanSnapshot, parsePlanSnapshot } from "../src/domain/training";
import { FileRevisionStore } from "../src/infrastructure/FileRevisionStore";

interface Snapshot {
  revision: number;
  value: string;
}

function parse(value: unknown): Snapshot {
  const candidate = value as Partial<Snapshot> | null;
  if (
    !candidate ||
    !Number.isSafeInteger(candidate.revision) ||
    typeof candidate.value !== "string"
  ) {
    throw new Error("Invalid snapshot");
  }
  return { revision: candidate.revision!, value: candidate.value };
}

test("immutable configuration revisions survive reconstruction and reject competing saves", async () => {
  const records = new Map<string, string>();
  const files: FileStore = {
    async list() {
      return [...records.keys()];
    },
    async read(name) {
      return records.get(name)!;
    },
    async writeAtomic(name, content) {
      assert.equal(records.has(name), false);
      records.set(name, content);
    },
  };
  const open = () =>
    new FileRevisionStore(files, () => ({ revision: 0, value: "" }), parse);
  const store = open();
  const first = { revision: 1, value: "first" };
  const pending = store.save(first, 0);
  first.value = "mutated by caller";
  await pending;
  const results = await Promise.allSettled([
    store.save({ revision: 2, value: "second" }, 1),
    store.save({ revision: 2, value: "stale" }, 1),
  ]);
  assert.deepEqual(
    results.map((result) => result.status),
    ["fulfilled", "rejected"],
  );
  assert.deepEqual(await open().load(), { revision: 2, value: "second" });
  assert.deepEqual(JSON.parse(records.get("config.r1.json")!), {
    revision: 1,
    value: "first",
  });
  records.set("config.r3.json", '{"revision":2,"value":"mismatch"}');
  await assert.rejects(open().load(), /does not match/);
});

test("local metrics and completed workout prescriptions reopen from separate configuration files", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "training-wave2-"));
  context.after(() => rm(root, { recursive: true, force: true }));

  function disk(name: "metrics" | "training"): FileStore {
    const directory = join(root, name);
    return {
      async list() {
        await mkdir(directory, { recursive: true });
        return readdir(directory);
      },
      read: (file) => readFile(join(directory, file), "utf8"),
      async writeAtomic(file, content) {
        const path = join(directory, file);
        await writeFile(path + ".tmp", content, { flag: "wx" });
        await rename(path + ".tmp", path);
      },
    };
  }
  let next = 0;
  const clock = { now: () => "2026-12-03T08:00:00.000Z" };
  function open() {
    const metricStore = new FileRevisionStore(
      disk("metrics"),
      () => ({ revision: 0, definitions: builtInMetricDefinitions() }),
      parseMetricCatalogSnapshot,
    );
    const planStore = new FileRevisionStore(
      disk("training"),
      emptyPlanSnapshot,
      parsePlanSnapshot,
    );
    return {
      metrics: new MetricService(
        {
          async query() {
            return {
              entries: [],
              inputRevision: "empty",
              truncated: false,
              coverage: "unknown",
            };
          },
        },
        metricStore,
        clock,
      ),
      training: new TrainingService(
        {
          load: () => planStore.load(),
          commit: (revision, snapshot) => planStore.save(snapshot, revision),
        },
        clock,
        { next: () => `test-${++next}` },
      ),
    };
  }

  const first = open();
  const ref = { id: "custom.count", version: 1 };
  await first.metrics.install(0, [
    {
      schemaVersion: 1,
      ref,
      label: "Synthetic session count",
      origin: "manual",
      unit: "count",
      expression: {
        kind: "reference",
        ref: { id: "native.count-sessions", version: 1 },
      },
    },
  ]);
  const power = await first.training.createParameter({
    name: "Test power",
    valueWatts: 200,
  });
  const preview = await first.training.previewWorkout({
    title: "Synthetic training",
    localDate: "2026-12-03",
    timeZone: "UTC",
    blocks: [
      {
        durationSeconds: 3600,
        target: { kind: "parameter", parameterId: power.id },
      },
    ],
  });
  const workout = await first.training.saveWorkout(preview);
  await first.training.reviseParameter(power.id, 1, {
    name: power.name,
    valueWatts: 205,
  });
  await first.training.completeWorkout(workout.id, workout.revision);

  const reopened = open();
  const result = await reopened.metrics.evaluate(ref, {
    fromLocalDate: "2026-12-03",
    toLocalDateExclusive: "2026-12-04",
  });
  assert.equal(result.status, "ready");
  if (result.status === "ready") assert.equal(result.value, 0);
  const plan = await reopened.training.getPlan();
  const completed = plan.workouts.at(-1);
  assert.equal(completed?.status, "completed");
  if (completed?.status === "completed") {
    assert.equal(completed.execution.prescription.blocks[0]?.watts, 200);
  }
  assert.equal(plan.parameters.at(-1)?.valueWatts, 205);
});
