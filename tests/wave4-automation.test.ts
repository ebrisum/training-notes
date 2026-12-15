import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AutomationService, emptyAutomationSnapshot } from "../src/application/AutomationService";
import { TrainingService } from "../src/application/TrainingService";
import type { AutomationRule, AutomationSnapshot, AutomationStore } from "../src/contracts/automation";
import type { ThresholdRulePort } from "../src/contracts/thresholdRule";
import { RevisionConflictError, type FileStore, type TrainingSession } from "../src/contracts";
import { parseAutomationSnapshot } from "../src/domain/automationSnapshot";
import { automationLimits } from "../src/domain/automationRule";
import { emptyPlanSnapshot, parsePlanSnapshot } from "../src/domain/training";
import { FileRevisionStore } from "../src/infrastructure/FileRevisionStore";

const now = "2026-12-07T08:00:00.000Z";
const clock = { now: () => now };

function disk(directory: string, writeMode: () => "normal" | "interrupt" | "lose-response" = () => "normal"): FileStore {
  return {
    async list() {
      await mkdir(directory, { recursive: true });
      return readdir(directory);
    },
    read: (file) => readFile(join(directory, file), "utf8"),
    async writeAtomic(file, content) {
      const path = join(directory, file);
      if (writeMode() === "interrupt") {
        await writeFile(path + ".interrupted", content, { flag: "wx" });
        throw new Error("Write interrupted before canonical rename");
      }
      await writeFile(path + ".tmp", content, { flag: "wx" });
      await rename(path + ".tmp", path);
      if (writeMode() === "lose-response") throw new Error("Lost response after canonical rename");
    },
  };
}

async function setup() {
  let state: AutomationSnapshot | null = null;
  let serial = 0;
  const ids = { next: () => `synthetic-${++serial}` };
  let failRead = false;
  let failWrite = false;
  const sessions = new Map<string, TrainingSession>();
  const read: ThresholdRulePort = {
    async evaluate(rule) {
      if (failRead) return { rule, status: "insufficient", reason: "metric-unavailable", inputRevision: null,
        evaluatedAt: null, eligibleSampleCount: 0, evaluatedSampleCount: 0 };
      return { rule, status: "match", reason: "threshold-met", value: 3, inputRevision: "synthetic-1",
        evaluatedAt: now, eligibleSampleCount: 3, evaluatedSampleCount: 3 };
    },
  };
  const store: AutomationStore = {
    async load() { return state === null ? null : parseAutomationSnapshot(JSON.parse(JSON.stringify(state))); },
    async save(next, expectedRevision) {
      if (failWrite) throw new Error("Synthetic write interrupted");
      if ((state?.revision ?? 0) !== expectedRevision) throw new RevisionConflictError();
      state = parseAutomationSnapshot(JSON.parse(JSON.stringify(next)));
    },
  };
  const open = () => new AutomationService(store, read, clock, ids, {
    getById: async (id) => sessions.get(id) ?? null,
  });
  const service = open();
  const training = new TrainingService(service.getPlanStore(), clock, ids);
  const parameter = await training.createParameter({ name: "Synthetic power", valueWatts: 200 });
  async function workout(date: string) {
    return training.saveWorkout(await training.previewWorkout({
      title: "Synthetic cycling", timeZone: "UTC", localDate: date,
      blocks: [{ durationSeconds: 600, target: { kind: "parameter", parameterId: parameter.id } }],
    }));
  }
  const future = await workout("2026-12-10");
  const today = await workout("2026-12-07");
  const rule: AutomationRule = {
    schemaVersion: 1, id: "synthetic-rule", version: 1, parameterId: parameter.id,
    minWatts: 100, maxWatts: 250, deltaWatts: 5, maxDeltaWatts: 10, cooldownMinutes: 45,
    maxEventAgeMinutes: 60, throughLocalDate: "2026-12-31",
    threshold: { ref: { id: "native.count-sessions", version: 1 },
      context: { fromLocalDate: "2026-12-01", toLocalDateExclusive: "2026-12-08" },
      operator: "gte", threshold: 2, unit: "count", minimumEligibleRows: 2 },
  };
  await service.registerRule(rule, (await service.getState()).revision);
  async function queueSession(tags: readonly string[] = [], sport: TrainingSession["sport"] = "bike",
    measured?: Pick<TrainingSession, "distanceMeters" | "averagePowerWatts" | "averageHeartRateBpm">) {
    const id = ids.next();
    const session: TrainingSession = {
      id, kind: "session", schemaVersion: 1, revision: 1, provenance: "manual", sport,
      startedAt: now, localDate: "2026-12-07", timeZone: "UTC", title: "Test workout",
      notes: "", tags, durationSeconds: 1800,
      distanceMeters: null, averagePowerWatts: null, averageHeartRateBpm: null,
      ...measured,
    };
    sessions.set(id, session);
    await Promise.all([service.queueSessionCompleted(id, 1), open().queueSessionCompleted(id, 1)]);
    return session;
  }
  return { service, training, open, future, today, rule, sessions, queueSession,
    failRead(value: boolean) { failRead = value; }, failWrite(value: boolean) { failWrite = value; } };
}

test("saved session events are idempotent and off-day tags suppress increases before reading a metric", async () => {
  const example = await setup();
  for (const tag of ["Sick", "fatigued", " Off-day "]) await example.queueSession([tag]);
  example.failRead(true);
  await example.open().evaluatePending();
  const result = await example.open().getState();
  assert.equal(result.events.length, 3);
  assert.equal(result.proposals.length, 0);
  assert.deepEqual(result.evaluations.map(({ outcome }) => outcome), Array(3).fill("wellness-suppressed"));
  assert.equal(result.plan.parameters.at(-1)?.valueWatts, 200);
});

test("a current-workout threshold uses the completed session reading and never substitutes a date-window average", async () => {
  const example = await setup();
  const threshold = { ...example.rule.threshold, ref: { id: "workout.avg-heart-rate", version: 1 },
    unit: "bpm" as const, operator: "lt" as const, threshold: 130, minimumEligibleRows: 1 };
  await example.service.registerRule({ ...example.rule, version: 2, threshold, cooldownMinutes: 0 }, (await example.service.getState()).revision);
  example.failRead(true);
  await example.queueSession([], "bike", { distanceMeters: null, averagePowerWatts: 200, averageHeartRateBpm: 135 });
  await example.queueSession();
  const recorded = await example.queueSession([], "bike", { distanceMeters: null, averagePowerWatts: 200, averageHeartRateBpm: 125 });
  await example.open().evaluatePending();
  const state = await example.open().getState();
  assert.deepEqual(state.evaluations.map(({ outcome }) => outcome).sort(), ["insufficient-evidence", "proposed", "threshold-not-met"]);
  const proposal = state.proposals[0]!;
  const event = state.events.find(({ id }) => id === proposal.eventId);
  assert.equal(event?.kind === "session-completed" ? event.sessionId : null, recorded.id);
  assert.equal(state.plan.parameters.at(-1)?.valueWatts, 200);
  await example.open().approve(proposal.id, state.revision);
  assert.equal((await example.open().getState()).plan.parameters.at(-1)?.valueWatts, 205);
});

test("off-day completion of planned workouts persists the tag and preserves the prescription", async () => {
  const example = await setup();
  const completed = await example.training.completeWorkout(example.today.id, 1, { offDay: true });
  assert.ok(completed.status === "completed");
  assert.deepEqual(completed.execution.tags, ["off_day"]);
  example.failRead(true);
  await example.open().evaluatePending();
  const result = await example.open().getState();
  assert.equal(result.evaluations[0]?.outcome, "wellness-suppressed");
  assert.equal(result.proposals.length, 0);
  assert.equal(result.plan.workouts.at(-1)?.prescription.blocks[0]?.watts, 200);
});

test("post-workout safety beats progressions and a more specific scope beats an unscoped rule", async () => {
  const safety = await setup();
  await safety.service.registerRule({ ...safety.rule, id: "z-downregulate", deltaWatts: -5 }, (await safety.service.getState()).revision);
  await safety.queueSession();
  await safety.open().evaluatePending();
  const result = await safety.open().getState();
  assert.deepEqual(result.proposals.map(({ rule }) => rule.id), ["z-downregulate"]);
  assert.equal(result.evaluations.at(-1)?.outcome, "competing-proposal");
  assert.equal(result.plan.parameters.at(-1)?.valueWatts, 200);

  const scoped = await setup();
  await scoped.service.registerRule({ ...scoped.rule, id: "z-bike", scope: { sport: "bike" } }, (await scoped.service.getState()).revision);
  await scoped.service.registerRule({ ...scoped.rule, id: "a-run", scope: { sport: "run" } }, (await scoped.service.getState()).revision);
  await scoped.queueSession();
  await scoped.open().evaluatePending();
  const state = await scoped.open().getState();
  assert.deepEqual(state.proposals.map(({ rule }) => rule.id), ["z-bike"]);
  assert.deepEqual(state.evaluations.map(({ outcome }) => outcome), ["scope-not-matched", "proposed", "competing-proposal"]);
});

test("keep and override independently resolve competing progression options with a reviewed, replayable write", async () => {
  const example = await setup();
  await example.service.registerRule({ ...example.rule, id: "z-alternative", deltaWatts: 7 }, (await example.service.getState()).revision);
  await example.queueSession();
  await example.open().evaluatePending();
  const choices = await example.open().getState();
  const [first, second] = choices.proposals;
  assert.ok(first && second);
  await example.open().keep(first.id, choices.revision, "keep-a");
  const kept = await example.open().getState();
  assert.deepEqual(kept.plan, choices.plan);
  assert.deepEqual(kept.proposals.map(({ status }) => status), ["declined", "pending"]);
  await assert.rejects(example.open().previewOverride(second.id, kept.revision, 220), /limits/);
  const preview = await example.open().previewOverride(second.id, kept.revision, 208);
  assert.equal(preview.change.workouts[0]?.after.blocks[0]?.watts, 208);
  assert.deepEqual(await example.open().getState(), kept);
  await assert.rejects(example.open().override({ ...preview, change: { ...preview.change, workouts: [] } }, "override-tampered"));
  example.failWrite(true);
  await assert.rejects(example.open().override(preview, "override-a"), /interrupted/);
  assert.deepEqual(await example.open().getState(), kept);
  example.failWrite(false);
  await Promise.all([example.open().override(preview, "override-a"), example.open().override(preview, "override-a")]);
  const applied = await example.open().getState();
  assert.equal(applied.proposals[1]?.status, "overridden");
  assert.equal(applied.proposals[1]?.change.parameter.afterWatts, 207);
  assert.equal(applied.audit.at(-1)?.change?.parameter.afterWatts, 208);
  assert.equal(applied.plan.parameters.at(-1)?.valueWatts, 208);
  const reversal = await example.open().previewRollback(second.id);
  await example.open().rollback(reversal, "undo-override");
  assert.equal((await example.open().getState()).plan.parameters.at(-1)?.valueWatts, 200);
});

test("an edited completion invalidates its pending proposal before a change can be accepted", async () => {
  const example = await setup();
  const saved = await example.queueSession();
  await example.service.evaluatePending();
  const reviewed = await example.service.getState();
  const proposal = reviewed.proposals[0]!;
  example.sessions.set(saved.id, { ...saved, revision: 2, tags: ["sick"] });
  await example.open().queueSessionCompleted(saved.id, 2);
  assert.equal((await example.open().getState()).events.length, 1);
  await assert.rejects(example.open().approve(proposal.id, reviewed.revision), /evidence changed/);
  const result = await example.open().getState();
  assert.equal(result.proposals[0]?.status, "stale");
  assert.deepEqual(result.plan, reviewed.plan);
});

test("a retry can refresh an unevaluated completion in place without creating a second workout event", async () => {
  const example = await setup();
  const saved = await example.queueSession();
  const first = (await example.open().getState()).events[0];
  example.sessions.set(saved.id, { ...saved, revision: 2, tags: ["sick"] });
  await example.open().queueSessionCompleted(saved.id, 2);
  await example.open().evaluatePending();
  const state = await example.open().getState();
  assert.deepEqual(state.events, [{ ...first, sessionRevision: 2 }]);
  assert.equal(state.proposals.length, 0);
  assert.equal(state.evaluations[0]?.outcome, "wellness-suppressed");
});

test("durable replay and reviewed approval then rollback preserve the full workout history", async () => {
  const example = await setup();
  assert.deepEqual(await Promise.all([
    example.service.queueManual(example.rule.id, "manual-a"),
    example.open().queueManual(example.rule.id, "manual-a"),
  ]), ["manual-a", "manual-a"]);
  await Promise.all([example.open().evaluatePending(), example.open().evaluatePending()]);
  const state = await example.open().getState();
  assert.equal(state.evaluations.length, 1);
  const proposal = state.proposals[0]!;
  assert.deepEqual(proposal.change.workouts.map((item) => item.id), [example.future.id]);
  assert.equal(state.plan.parameters.at(-1)?.valueWatts, 200);
  await Promise.all([
    example.open().approve(proposal.id, state.revision, "approve-a"),
    example.open().approve(proposal.id, state.revision, "approve-a"),
  ]);
  const approved = await example.open().getState();
  assert.equal(approved.plan.parameters.at(-1)?.valueWatts, 205);
  assert.equal(approved.plan.workouts.find((item) => item.id === example.future.id && item.revision === 1)?.prescription.blocks[0]?.watts, 200);
  assert.equal(approved.audit.at(-1)?.action, "approved");
  const reversal = await example.open().previewRollback(proposal.id);
  await example.open().rollback(reversal, "reverse-a");
  await example.open().rollback(reversal, "reverse-a");
  const rolledBack = await example.open().getState();
  assert.equal(rolledBack.plan.parameters.at(-1)?.valueWatts, 200);
  assert.deepEqual(rolledBack.audit.map((entry) => entry.action), ["approved", "rolled-back"]);
});

test("competition and cooldown record outcomes without mutating the plan", async () => {
  const example = await setup();
  const service = example.open();
  const competing = { ...example.rule, id: "another-rule" };
  await service.registerRule(competing, (await service.getState()).revision);
  await service.queueManual(competing.id, "second");
  await service.queueManual(example.rule.id, "first");
  await Promise.all([service.evaluatePending(), example.open().evaluatePending()]);
  const state = await service.getState();
  assert.equal(state.proposals[0]?.eventId, "first");
  assert.equal(state.evaluations.at(-1)?.outcome, "competing-proposal");
  assert.equal(state.evaluations.at(-1)?.competingProposalId, state.proposals[0]?.id);
  await service.decline(state.proposals[0]!.id, state.revision, "decline-a");
  await service.decline(state.proposals[0]!.id, state.revision, "decline-a");
  await service.queueManual(example.rule.id, "third");
  await service.evaluatePending();
  const next = await service.getState();
  assert.equal(next.evaluations.at(-1)?.outcome, "cooldown");
  assert.deepEqual(next.plan, state.plan);
});

test("completion and its replayable event commit together and failed evaluation remains queued", async () => {
  const example = await setup();
  example.failWrite(true);
  await assert.rejects(example.training.completeWorkout(example.today.id, 1), /interrupted/);
  assert.equal((await example.open().getState()).events.length, 0);
  example.failWrite(false);
  await example.training.completeWorkout(example.today.id, 1);
  const queued = await example.open().getState();
  assert.equal(queued.plan.workouts.at(-1)?.status, "completed");
  assert.equal(queued.events.at(-1)?.kind, "workout-completed");
  assert.equal(queued.events.at(-1)?.id, `completed-${queued.plan.revision}`);
  example.failRead(true);
  await assert.rejects(example.open().evaluatePending(), /could not be read/);
  assert.equal((await example.open().getState()).evaluations.length, 0);
  example.failRead(false);
  await example.open().evaluatePending();
  await example.open().evaluatePending();
  assert.equal((await example.open().getState()).evaluations.length, 1);
  assert.throws(() => parseAutomationSnapshot({ ...emptyAutomationSnapshot(), schemaVersion: 2 }), /schema/);
});

test("changed plans reject approval and invalid cross-links fail bundle validation", async () => {
  const { service, training, rule } = await setup();
  await service.queueManual(rule.id, "older-review");
  await service.evaluatePending();
  const reviewed = await service.getState();
  const proposal = reviewed.proposals[0]!;
  assert.throws(() => parseAutomationSnapshot({
    ...reviewed, evaluations: [{ ...reviewed.evaluations[0], proposalId: null }],
  }), /Invalid training ID/);
  assert.throws(() => parseAutomationSnapshot({
    ...reviewed, proposals: [{ ...proposal, status: "approved" }],
  }), /does not match its audit/);
  await training.createParameter({ name: "Unrelated synthetic parameter", valueWatts: 150 });
  const changed = await service.getState();
  assert.equal(changed.proposals[0]?.status, "stale");
  assert.equal(changed.audit.at(-1)?.action, "stale");
  await assert.rejects(service.approve(proposal.id, changed.revision, "stale"), /reviewed plan or evidence changed/);
  assert.deepEqual(await service.getState(), changed);
});

test("full adjustment history preserves queued work and never blocks normal training writes", async (context) => {
  const { service, rule, today } = await setup();
  await service.queueManual(rule.id, "review-before-limit");
  await service.evaluatePending();
  const baseline = await service.getState();
  const olderEvents = [...baseline.events, ...Array.from({ length: automationLimits.events - baseline.events.length },
    (_, index) => ({ id: `older-${index}`, kind: "manual" as const, createdAt: now,
      rules: [{ id: rule.id, version: rule.version }] }))];
  const root = await mkdtemp(join(tmpdir(), "training-wave4-full-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, `config.r${baseline.revision}.json`), JSON.stringify({ ...baseline, events: olderEvents }));
  let serial = 0;
  const ids = { next: () => `full-history-${++serial}` };
  const open = () => new AutomationService(
    new FileRevisionStore(disk(root), emptyAutomationSnapshot, parseAutomationSnapshot),
    { async evaluate() { throw new Error("Training writes must not read automation evidence"); } }, clock, ids,
  );
  const reopened = open();
  const training = new TrainingService(reopened.getPlanStore(), clock, ids);
  await assert.rejects(reopened.queueManual(rule.id, "over-limit"), /history is full/);
  assert.equal(await reopened.queueManual(rule.id, "review-before-limit"), "review-before-limit");
  await training.completeWorkout(today.id, today.revision);
  const state = await open().getState();
  assert.equal(state.plan.workouts.at(-1)?.status, "completed");
  assert.deepEqual(state.events, olderEvents);
  assert.deepEqual(state.evaluations, baseline.evaluations);
  assert.deepEqual(state.queueLimit, { reason: "events", lastSkippedAt: now, skippedCompletions: 1 });
  assert.equal(state.proposals[0]?.status, "stale");
  assert.equal(state.audit[0]?.action, "stale");
  await training.createParameter({ name: "Synthetic power after full history", valueWatts: 150 });
  assert.equal((await open().getState()).plan.parameters.at(-1)?.valueWatts, 150);
});

test("T16 committed file snapshots survive migration, interruption, and lost command acknowledgements", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "training-wave4-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  let writeMode: "normal" | "interrupt" | "lose-response" = "normal";
  const legacy = new FileRevisionStore(disk(join(root, "training"), () => writeMode), emptyPlanSnapshot, parsePlanSnapshot);
  let serial = 0;
  const ids = { next: () => `disk-synthetic-${++serial}` };
  const training = new TrainingService({
    load: () => legacy.load(),
    commit: (revision, snapshot) => legacy.save(snapshot, revision),
  }, clock, ids);
  const parameter = await training.createParameter({ name: "Synthetic cycling power", valueWatts: 200 });
  await training.saveWorkout(await training.previewWorkout({
    title: "Future synthetic cycling", timeZone: "UTC", localDate: "2026-12-10",
    blocks: [{ durationSeconds: 600, target: { kind: "parameter", parameterId: parameter.id } }],
  }));
  const legacyPlan = await legacy.load();
  let loseRead = false;
  function open() {
    const bundle = new FileRevisionStore(
      disk(join(root, "adjustments"), () => writeMode), async () => emptyAutomationSnapshot(await legacy.load()), parseAutomationSnapshot,
    );
    return new AutomationService(bundle, {
      async evaluate(rule) {
        if (loseRead) throw new Error("Synthetic read interrupted");
        return { rule, status: "match", reason: "threshold-met", value: 3, inputRevision: "disk-1",
          evaluatedAt: now, eligibleSampleCount: 3, evaluatedSampleCount: 3 };
      },
    }, clock, ids);
  }
  const example = await setup();
  await open().registerRule({ ...example.rule, parameterId: parameter.id }, 0, parameter.version);
  await open().queueManual(example.rule.id, "disk-check");
  assert.deepEqual((await open().getState()).plan, legacyPlan);
  loseRead = true;
  await assert.rejects(open().evaluatePending(), /read interrupted/);
  assert.equal((await open().getState()).evaluations.length, 0);
  loseRead = false;
  writeMode = "lose-response";
  await assert.rejects(open().evaluatePending(), /Lost response/);
  writeMode = "normal";
  await open().evaluatePending();
  const reviewed = await open().getState();
  assert.equal(reviewed.evaluations.length, 1);
  const proposal = reviewed.proposals[0]!;
  writeMode = "interrupt";
  await assert.rejects(open().approve(proposal.id, reviewed.revision, "disk-apply"), /interrupted/);
  assert.deepEqual(await open().getState(), reviewed);
  writeMode = "lose-response";
  await assert.rejects(open().approve(proposal.id, reviewed.revision, "disk-apply"), /Lost response/);
  writeMode = "normal";
  await open().approve(proposal.id, reviewed.revision, "disk-apply");
  const applied = await open().getState();
  assert.equal(applied.plan.revision, legacyPlan.revision + 2);
  assert.equal(applied.plan.parameters.at(-1)?.valueWatts, 205);
  assert.equal(applied.audit.length, 1);
  assert.deepEqual(await legacy.load(), legacyPlan);
});
