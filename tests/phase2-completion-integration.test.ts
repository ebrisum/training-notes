import assert from "node:assert/strict";
import test from "node:test";
import { AutomationService, emptyAutomationSnapshot } from "../src/application/AutomationService";
import { JournalCommandService } from "../src/application/JournalCommandService";
import { RecordingJournalSink } from "../src/application/RecordingJournalSink";
import { TrainingService } from "../src/application/TrainingService";
import type { FileStore, JournalEntry, NewEntryInput, SessionIndex, SessionRepository } from "../src/contracts";
import type { AutomationRule } from "../src/contracts/automation";
import type { RecordingState } from "../src/contracts/recording";
import type { ThresholdRulePort } from "../src/contracts/thresholdRule";
import { parseAutomationSnapshot } from "../src/domain/automationSnapshot";
import { FileRevisionStore } from "../src/infrastructure/FileRevisionStore";
import { FileSessionRepository } from "../src/infrastructure/FileSessionRepository";

const now = "2026-12-14T10:00:00.000Z";
const clock = { now: () => now };
function files(): FileStore {
  const records = new Map<string, string>();
  return {
    async list() { return [...records.keys()]; },
    async read(name) { const value = records.get(name); if (value === undefined) throw new Error("Missing canonical fixture"); return value; },
    async writeAtomic(name, content) {
      if (records.has(name) && records.get(name) !== content) throw new Error("Immutable fixture revision conflict");
      records.set(name, content);
    },
  };
}
const index: SessionIndex = { async initialize() {}, async rebuild() {}, async upsert() {} };
const input = (tags: readonly string[] = []): NewEntryInput => ({
  kind: "session", title: "Synthetic completed ride", notes: "", tags, timeZone: "UTC",
  sport: "bike", durationSeconds: 1200, distanceMeters: null,
  averagePowerWatts: null, averageHeartRateBpm: null,
});
const finishing = (offDay = false): RecordingState => ({
  id: "synthetic-native-completion", mode: "indoor", status: "finishing", startedAt: Date.parse(now) - 60_000,
  timeZone: "UTC", activeSince: null, activeMs: 60_000, segment: 0, points: [], laps: [],
  cutoff: Date.parse(now), ...(offDay ? { offDay: true } : {}),
});

async function setup() {
  let sequence = 0;
  let reads = 0;
  const ids = { next: () => `synthetic-completion-${++sequence}` };
  const canonical = files();
  const repository = new FileSessionRepository(canonical, index);
  await repository.initialize();
  const ledgerFiles = files();
  const ledger = new FileRevisionStore(ledgerFiles, emptyAutomationSnapshot, parseAutomationSnapshot);
  const reader: ThresholdRulePort = {
    async evaluate(rule) {
      reads++;
      return { rule, status: "match", reason: "threshold-met", value: 3, inputRevision: "synthetic-captured-revision", evaluatedAt: now, eligibleSampleCount: 3, evaluatedSampleCount: 3 };
    },
  };
  const open = (journal = repository) => new AutomationService({ load: () => ledger.load(), save: (next, revision) => ledger.save(next, revision) }, reader, clock, ids, journal);
  const automation = open();
  const training = new TrainingService(automation.getPlanStore(), clock, ids);
  const parameter = await training.createParameter({ name: "Synthetic target", valueWatts: 200 });
  await training.saveWorkout(await training.previewWorkout({ title: "Synthetic future ride", localDate: "2026-12-16", timeZone: "UTC", blocks: [{ durationSeconds: 600, target: { kind: "parameter", parameterId: parameter.id } }] }));
  const rule: AutomationRule = {
    schemaVersion: 1, id: "synthetic-completion-rule", version: 1, parameterId: parameter.id,
    deltaWatts: 5, minWatts: 100, maxWatts: 250, maxDeltaWatts: 10,
    cooldownMinutes: 60, maxEventAgeMinutes: 60, throughLocalDate: "2026-12-31",
    threshold: { ref: { id: "native.count-sessions", version: 1 }, context: { fromLocalDate: "2026-12-01", toLocalDateExclusive: "2026-12-15" }, operator: "gte", threshold: 2, unit: "count", minimumEligibleRows: 2 },
    scope: { sport: "bike" },
  };
  await automation.registerRule(rule, (await automation.getState()).revision);
  return { repository, canonical, automation, open, ids, readCount: () => reads };
}

test("completion integration queues a saved manual session without evaluating or mutating training in its save path", async () => {
  const example = await setup();
  const before = await example.automation.getState();
  const commands = new JournalCommandService(example.repository, clock, example.ids, async (id, revision) => {
    assert.equal((await example.repository.getById(id))?.revision, revision, "Canonical data exists before follow-up");
    await example.automation.queueSessionCompleted(id, revision);
  });
  const session = await commands.create(input());
  await commands.create({ kind: "note", title: "Synthetic note", notes: "", tags: [], timeZone: "UTC" });
  const queued = await example.automation.getState();
  assert.equal(queued.events.length, 1);
  assert.equal(queued.events[0]?.kind, "session-completed");
  assert.equal(queued.evaluations.length, 0);
  assert.equal(queued.proposals.length, 0);
  assert.equal(example.readCount(), 0, "No analytical work executes before session saving returns");
  assert.deepEqual(queued.plan, before.plan);
  await example.automation.queueSessionCompleted(session.id, session.revision);
  assert.equal((await example.automation.getState()).events.length, 1, "Explicit retry is idempotent");
  const reopened = example.open(new FileSessionRepository(example.canonical, index));
  await reopened.evaluatePending();
  const evaluated = await reopened.getState();
  assert.equal(evaluated.proposals.length, 1);
  assert.equal(evaluated.proposals[0]?.status, "pending");
  assert.deepEqual(evaluated.plan, before.plan, "Evaluation proposes; it does not apply a target");
});

test("a failed completion queue cannot turn a saved session into a failed save; explicit saved-session retry recovers", async () => {
  const example = await setup();
  let callbacks = 0;
  const commands = new JournalCommandService(example.repository, clock, example.ids, async () => { callbacks++; throw new Error("Synthetic follow-up unavailable"); });
  const session = await commands.create(input());
  assert.equal(callbacks, 1);
  assert.equal((await example.repository.list()).length, 1);
  assert.equal((await example.automation.getState()).events.length, 0);
  await commands.updateNotes(session.id, 1, "Synthetic revision without another completion event");
  assert.equal(callbacks, 1, "Editing personal notes is not a second completion");
  const reopenedRepository = new FileSessionRepository(example.canonical, index);
  const reopened = example.open(reopenedRepository);
  await reopened.queueSessionCompleted(session.id, 2);
  await reopened.queueSessionCompleted(session.id, 2);
  assert.equal((await reopened.getState()).events.length, 1);
  assert.equal((await reopenedRepository.list()).length, 1, "Recovery never creates a duplicate session");
});

test("a failed canonical session save never queues a completion", async () => {
  const example = await setup();
  let callbacks = 0;
  const failing: SessionRepository = {
    initialize: () => example.repository.initialize(),
    list: () => example.repository.list(),
    getById: id => example.repository.getById(id),
    async save() { throw new Error("Synthetic canonical write rejected"); },
  };
  const commands = new JournalCommandService(failing, clock, example.ids, async () => { callbacks++; });
  await assert.rejects(() => commands.create(input()), /canonical write rejected/);
  assert.equal(callbacks, 0);
  assert.equal((await example.repository.list()).length, 0);
  assert.equal((await example.automation.getState()).events.length, 0);
});

test("recording completion preserves off-day tags before queueing and retries a canonical finish without duplicating it", async () => {
  const example = await setup();
  let calls = 0;
  const sink = new RecordingJournalSink(example.repository, "UTC", async (id, revision) => {
    const entry = await example.repository.getById(id);
    assert.deepEqual(entry?.tags, ["off_day"]);
    calls++;
    if (calls === 1) throw new Error("Synthetic queue interruption after recording commit");
    await example.automation.queueSessionCompleted(id, revision);
  });
  const state = finishing(true);
  const id = await sink.save(state);
  assert.equal((await example.repository.list()).length, 1);
  assert.equal((await example.automation.getState()).events.length, 0);
  assert.equal(await sink.save(state), id);
  assert.equal((await example.repository.list()).length, 1);
  assert.equal((await example.automation.getState()).events.length, 1);
  assert.equal(example.readCount(), 0);
  await example.automation.evaluatePending();
  const evaluated = await example.automation.getState();
  assert.equal(evaluated.proposals.length, 0, "Off-day recording cannot generate automatic progression");
  assert.equal(evaluated.evaluations[0]?.outcome, "wellness-suppressed");
  await assert.rejects(() => sink.save(finishing(false)), /same ID/);
});

test("completion retry excludes notes, synthetic examples and GPX by default", async () => {
  const example = await setup();
  const commands = new JournalCommandService(example.repository, clock, example.ids);
  const note = await commands.create({ kind: "note", title: "Synthetic note", notes: "", tags: [], timeZone: "UTC" });
  const normal = await commands.create(input());
  const synthetic = { ...normal, id: "synthetic-example-only", provenance: "synthetic" } as JournalEntry;
  await example.repository.save(synthetic, 0);
  const imported = {
    ...normal, id: `import-${"b".repeat(64)}`, schemaVersion: 2, provenance: "imported", durationBasis: "elapsed",
    source: { name: "synthetic.gpx", sha256: "a".repeat(64), activitySha256: "b".repeat(64), adapterVersion: "gpx-1", byteLength: 3, originalGpx: "gpx" },
  } as JournalEntry;
  await example.repository.save(imported, 0);
  await example.automation.queueSessionCompleted(note.id, note.revision);
  await example.automation.queueSessionCompleted(synthetic.id, synthetic.revision);
  await example.automation.queueSessionCompleted(imported.id, imported.revision);
  assert.equal((await example.automation.getState()).events.length, 0);
});
