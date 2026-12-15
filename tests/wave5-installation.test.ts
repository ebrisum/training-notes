import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  AutomationService,
  emptyAutomationSnapshot,
} from "../src/application/AutomationService";
import { DashboardService } from "../src/application/DashboardService";
import { MetricService } from "../src/application/MetricService";
import { RecipeCollectionService } from "../src/application/RecipeCollectionService";
import { RecipeService } from "../src/application/RecipeService";
import { ThresholdRuleService } from "../src/application/ThresholdRuleService";
import { TrainingService } from "../src/application/TrainingService";
import { RevisionConflictError } from "../src/contracts";
import type { DataReader, FileStore, SessionSummary } from "../src/contracts";
import type {
  MetricCatalogSnapshot,
  MetricContext,
} from "../src/contracts/metrics";
import { parseAutomationSnapshot } from "../src/domain/automationSnapshot";
import {
  addDashboardModule,
  emptyDashboardSnapshot,
} from "../src/domain/dashboard";
import { builtInMetricDefinitions } from "../src/domain/metrics";
import { parseRecipe } from "../src/domain/recipe";
import {
  emptyRecipeCollection,
  parseRecipeCollection,
} from "../src/domain/recipeInstallation";
import { FileRevisionStore } from "../src/infrastructure/FileRevisionStore";
import { IncludedRecipeSource } from "../src/infrastructure/IncludedRecipeSource";

const now = "2026-12-07T10:00:00.000Z";
const scope: MetricContext = {
  fromLocalDate: "2026-12-01",
  toLocalDateExclusive: "2026-12-08",
  sport: "bike",
  tags: ["private-window"],
};
const scalar = { id: "native.mean-paired-power-heart-rate", version: 1 };
const summary: SessionSummary = {
  id: "private-activity-id",
  revision: 1,
  startedAt: now,
  localDate: "2026-12-07",
  sport: "bike",
  durationBasis: "reported",
  durationSeconds: 2400,
  distanceMeters: 12000,
  averagePowerWatts: 200,
  averageHeartRateBpm: 100,
};

function diskFiles(root: string): FileStore {
  return {
    list: () => readdir(root),
    read: (name) => readFile(join(root, name), "utf8"),
    writeAtomic: async (name, value) => {
      const path = join(root, name);
      await writeFile(path + ".tmp", value);
      await rename(path + ".tmp", path);
    },
  };
}

test("reviewed dashboard recipes persist across restart, retain exact output, and require separate rule consent", async () => {
  const root = await mkdtemp(join(tmpdir(), "training-recipes-"));
  try {
    let token = 0;
    let reads = 0;
    const ids = { next: () => `test-id-${++token}` };
    const clock = { now: () => now };
    const reader: DataReader = {
      query: async () => {
        reads++;
        return {
          entries: [summary],
          inputRevision: "private-row-revision",
          truncated: false,
          coverage: "unknown",
        };
      },
    };
    const original = {
      ...emptyDashboardSnapshot(),
      context: scope,
      placements: addDashboardModule(
        addDashboardModule([], "power"),
        "power-heart-rate",
      ),
    };
    const dashboard = new DashboardService({
      load: async () => original,
      save: async () => {
        throw new Error("Personal dashboard changed unexpectedly");
      },
    });
    const metricsFor = (snapshot: MetricCatalogSnapshot) =>
      new MetricService(
        reader,
        {
          load: async () => snapshot,
          save: async () => {
            throw new Error("Personal metric catalog changed unexpectedly");
          },
        },
        clock,
      );
    const personal = metricsFor({
      revision: 0,
      definitions: builtInMetricDefinitions(),
    });
    let automationData = emptyAutomationSnapshot();
    const thresholdRules: ThresholdRuleService = new ThresholdRuleService({
      evaluate: (ref, context) => current.evaluate(ref, context),
    });
    const automation = new AutomationService(
      {
        load: async () => automationData,
        save: async (next, expected) => {
          assert.equal(automationData.revision, expected);
          automationData = parseAutomationSnapshot(next);
        },
      },
      thresholdRules,
      clock,
      ids,
    );
    const training = new TrainingService(automation.getPlanStore(), clock, ids);
    const make = () =>
      new RecipeService(
        new FileRevisionStore(
          diskFiles(root),
          emptyRecipeCollection,
          parseRecipeCollection,
        ),
        {
          sha256: async (content) =>
            createHash("sha256").update(content).digest("hex"),
        },
        ids,
        dashboard,
        personal,
        metricsFor,
        training,
        automation,
      );
    let current = make();
    const param = await training.createParameter({
      name: "Private FTP",
      valueWatts: 230,
    });
    for (const id of ["optional-rule", "required-rule"]) {
      await automation.registerRule(
        {
          schemaVersion: 1,
          id,
          version: 1,
          threshold: {
            ref: scalar,
            context: scope,
            operator: "gte",
            threshold: 1.8,
            unit: "W/bpm",
            minimumEligibleRows: 1,
          },
          parameterId: param.id,
          deltaWatts: 5,
          maxDeltaWatts: 5,
          minWatts: 100,
          maxWatts: 400,
          throughLocalDate: "2026-12-31",
          cooldownMinutes: 60,
          maxEventAgeMinutes: 60,
        },
        (await automation.getState()).revision,
      );
    }
    const content = await current.exportDashboard(
      "Private race plan",
      false,
      [
        { id: "optional-rule", required: false },
        { id: "required-rule", required: true },
      ],
      {
        label: "Private scheduled workout",
        durationMinutes: 45,
        minWatts: 150,
        maxWatts: 350,
      },
    );
    assert.doesNotMatch(
      content,
      /private|2026|230|optional-rule|required-rule/i,
    );
    const exported = parseRecipe(content);
    assert.equal(exported.definitions.length, 3);
    assert.deepEqual(
      exported.rules.map(({ required }) => required),
      [false, true],
    );
    assert.equal(exported.workouts?.[0]?.durationMinutes, 45);
    const preview = await current.preview(content);
    const changed = await current.preview(
      JSON.stringify({ ...exported, version: 2 }),
    );
    const installed = await current.install(preview);
    assert.equal(reads, 0);
    assert.deepEqual(installed.mappings, []);
    assert.deepEqual(await current.activatedRules(installed.digest), []);
    assert.equal((await training.getPlan()).workouts.length, 0);
    await assert.rejects(current.install(changed), RevisionConflictError);
    current = make();
    assert.deepEqual(await current.install(preview), installed);
    const workspace = await current.getWorkspace(installed.digest);
    assert.equal((await workspace.dashboard.load()).context, null);
    assert.equal((await current.list()).activeDigest, installed.digest);
    const namespaced = workspace.modules.find(
      ({ id }) => id === "power-heart-rate",
    )!.metricRef;
    assert.match(namespaced.id, /^recipe\.[a-f0-9]{64}\.m/);
    const native = await personal.evaluate(scalar, scope);
    const imported = await current.evaluate(namespaced, scope);
    assert.equal(native.status, "ready");
    assert.equal(imported.status, "ready");
    assert.equal(
      imported.status === "ready" && imported.value,
      native.status === "ready" && native.value,
    );
    const template = installed.recipe.rules[0]!;
    const mapping = {
      slotId: template.slotId,
      parameterId: param.id,
      parameterVersion: param.version,
    };
    await assert.rejects(
      current.install(await current.preview(content), [mapping]),
      RevisionConflictError,
    );
    const workout = installed.recipe.workouts![0]!;
    const workoutPreview = await current.previewWorkout(
      installed.digest,
      workout.id,
      { ...mapping, slotId: workout.slotId },
      "2026-12-10",
      "Europe/Amsterdam",
    );
    assert.equal(
      workoutPreview.prescription.blocks[0]?.watts,
      param.valueWatts,
    );
    assert.equal(workoutPreview.prescription.blocks[0]?.durationSeconds, 2700);
    assert.equal((await training.getPlan()).workouts.length, 0);
    const review = await current.previewActivation(
      installed.digest,
      template.id,
      mapping,
      { context: scope, throughLocalDate: "2026-12-31" },
    );
    assert.deepEqual(await current.activatedRules(installed.digest), []);
    await current.activate(review);
    await current.activate(review);
    assert.deepEqual(await current.activatedRules(installed.digest), [
      template.id,
    ]);
    const newer = await current.install(
      await current.preview(JSON.stringify({ ...exported, version: 2 })),
    );
    assert.deepEqual(await current.activatedRules(newer.digest), []);
    await current.select(newer.digest, (await current.list()).revision);
    await current.select(installed.digest, (await current.list()).revision);
    assert.equal((await make().list()).activeDigest, installed.digest);
    assert.equal((await training.getPlan()).workouts.length, 0);
    assert.equal((await dashboard.load()).context?.tags?.[0], "private-window");

    const catalogue = new RecipeCollectionService(
      new IncludedRecipeSource(),
      {
        sha256: async (content) =>
          createHash("sha256").update(content).digest("hex"),
      },
      current,
    );
    const originalCollection = await current.list();
    const planBeforeIncludedInstall = await training.getPlan();
    const readsBeforeIncludedPreview = reads;
    const entry = (await catalogue.list())[0]!;
    const included = await catalogue.preview(
      entry.id,
      entry.version,
      entry.digest,
    );
    assert.deepEqual(await current.list(), originalCollection);
    assert.equal(reads, readsBeforeIncludedPreview);
    const includedInstall = await current.install(included);
    assert.equal(includedInstall.digest, entry.digest);
    assert.deepEqual(await current.activatedRules(includedInstall.digest), []);
    assert.deepEqual(await training.getPlan(), planBeforeIncludedInstall);
    assert.equal(
      (await make().list()).activeDigest,
      originalCollection.activeDigest,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
