import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { CalendarExchangeService, emptyCalendarExchange, parseCalendarExchange } from "../src/application/CalendarExchangeService";
import { TrainingService } from "../src/application/TrainingService";
import type { CalendarSchedule, GoogleCalendarPort, RemoteCalendarEvent } from "../src/contracts/calendarExchange";
import { GoogleCalendarAuthorizationError } from "../src/contracts/calendarExchange";
import { parsePlanSnapshot } from "../src/domain/training";

const clock = { now: () => "2026-12-14T10:00:00.000Z" };
const csv = "uid,title,date\r\nprivate-1,Private calendar appointment,2026-12-17";

async function setup() {
  let serial = 0;
  const ids = { next: () => `id-${++serial}` };
  let plan: Awaited<ReturnType<TrainingService["getPlan"]>> | null = null;
  const training = new TrainingService({ load: async () => plan, commit: async (_, value) => { plan = parsePlanSnapshot(value); } }, clock, ids);
  const saved = await training.saveWorkout(await training.previewWorkout({
    title: "Endurance", timeZone: "UTC", localDate: "2026-12-15", blocks: [{ durationSeconds: 3600, target: { kind: "fixed", watts: 185 } }],
  }));
  let state = emptyCalendarExchange();
  const events = new Map<string, RemoteCalendarEvent>();
  let offline = false;
  let unauthorised = false;
  let connects = 0;
  let calendars = 0;
  let writes = 0;
  const tag = () => `tag-${++serial}`;
  const google: GoogleCalendarPort = {
    available: true,
    async connect() { connects++; return { id: "account", label: "test@example.invalid" }; },
    async disconnect() {},
    async createCalendar() { calendars++; return "dedicated"; },
    async getEvents(account, calendar) {
      assert.equal(account, "account"); assert.equal(calendar, "dedicated");
      if (offline) throw new Error("Offline");
      if (unauthorised) throw new GoogleCalendarAuthorizationError("Reconnect");
      return [...events.values()];
    },
    async insert(_, calendar, id, schedule) {
      assert.equal(calendar, "dedicated"); assert.equal(events.has(id), false);
      writes++;
      const event = { id, etag: tag(), schedule };
      events.set(id, event);
      return event;
    },
    async update(_, calendar, id, etag, schedule) {
      assert.equal(calendar, "dedicated"); assert.equal(events.get(id)?.etag, etag);
      writes++;
      const event = { id, etag: tag(), schedule };
      events.set(id, event);
      return event;
    },
    async remove(_, calendar, id, etag) {
      assert.equal(calendar, "dedicated"); assert.equal(events.get(id)?.etag, etag);
      writes++;
      events.delete(id);
    },
  };
  let shared = "";
  const service = new CalendarExchangeService({ load: async () => state,
    async save(next, expected) { assert.equal(state.revision, expected); state = parseCalendarExchange(next); } },
  training, google, { pick: async () => ({ name: "schedule.csv", text: csv, format: "csv" }),
    async shareIcs(text) { shared = text; } }, clock, ids,
  { async sha256(content) { return createHash("sha256").update(content).digest("hex"); } }, "UTC");
  return { service, training, saved, events,
    change(id: string, schedule: CalendarSchedule | null) { events.set(id, { id, etag: tag(), schedule }); },
    stats() { return { connects, calendars, writes }; },
    getShared() { return shared; },
    offline(value: boolean) { offline = value; },
    unauthorised(value: boolean) { unauthorised = value; },
  };
}

function timed(start: string, end: string) {
  return { kind: "timed" as const, start, end, timeZone: "Europe/Amsterdam" };
}

test("reviews imports before saving and keeps them off Google unless separately enabled", async () => {
  const sample = await setup();
  const preview = await sample.service.previewImport();
  assert.ok(preview);
  assert.equal((await sample.service.getState()).items.length, 1);
  assert.deepEqual(await sample.service.importFile(preview), { imported: 1, duplicates: 0 });
  assert.deepEqual(await sample.service.importFile(preview), { imported: 0, duplicates: 1 });
  await sample.service.shareIcs();
  assert.ok(sample.getShared().includes("UID:private-1"));
  await sample.service.connectGoogle();
  assert.equal(sample.stats().writes, 0);
  await assert.rejects(sample.service.sync(), /Enable Google sharing/);
  await sample.service.setSharing(true);
  await sample.service.sync();
  assert.deepEqual([...sample.events.values()].map(({ schedule }) => schedule?.title), ["Endurance"]);
  await sample.service.setSharingImports(true);
  await sample.service.sync();
  assert.deepEqual([...sample.events.values()].map(({ schedule }) => schedule?.title), ["Endurance", "Private calendar appointment"]);
});

test("remote change moves a scheduled workout without changing its prescription and conflicts require explicit choice", async () => {
  const sample = await setup();
  await sample.service.connectGoogle();
  await sample.service.setSharing(true);
  await sample.service.sync();
  const eventId = [...sample.events.keys()][0]!;
  const moved = timed("2026-12-16T11:00:00.000Z", "2026-12-16T12:00:00.000Z");
  sample.change(eventId, { title: "Endurance", time: moved });
  await sample.service.sync();
  const movedPlan = (await sample.training.getPlan()).workouts.at(-1)!;
  assert.equal(movedPlan.localDate, "2026-12-16");
  assert.deepEqual(movedPlan.calendarTime, moved);
  assert.deepEqual(movedPlan.prescription, sample.saved.prescription);

  await sample.training.rescheduleFromCalendar(sample.saved.id, movedPlan.revision, { title: "Local edit", time: moved });
  const external = { title: "Google edit", time: timed("2026-12-17T11:00:00.000Z", "2026-12-17T12:00:00.000Z") };
  sample.change(eventId, external);
  await sample.service.sync();
  const review = (await sample.service.getState()).reviews[0]!;
  assert.equal(review.reason, "conflict");
  assert.equal((await sample.training.getPlan()).workouts.at(-1)?.title, "Local edit");
  assert.deepEqual(sample.events.get(eventId)?.schedule, external);
  sample.change(eventId, { ...external, title: "Changed again" });
  await assert.rejects(sample.service.resolveReview(review, "external"), /Google event changed/);
  await sample.service.sync();
  await sample.service.resolveReview((await sample.service.getState()).reviews[0]!, "external");
  assert.equal((await sample.training.getPlan()).workouts.at(-1)?.title, "Changed again");

  sample.change(eventId, null);
  await sample.service.sync();
  const deletion = (await sample.service.getState()).reviews[0]!;
  assert.equal(deletion.reason, "external-deletion");
  await sample.service.resolveReview(deletion, "external");
  await sample.service.sync();
  assert.equal((await sample.service.getState()).reviews.length, 0);
  assert.equal((await sample.training.getPlan()).workouts.at(-1)?.title, "Changed again");
  assert.equal(sample.events.size, 1);
});

test("import batch removal preserves a Google event with an independently edited version tag", async () => {
  const sample = await setup();
  await sample.service.importFile((await sample.service.previewImport())!);
  await sample.service.connectGoogle();
  await sample.service.setSharing(true);
  await sample.service.setSharingImports(true);
  await sample.service.sync();
  const imported = (await sample.service.getState()).items.find(({ source }) => source === "import")!;
  const external = [...sample.events.values()].find(({ schedule }) => schedule?.title === imported.title)!;
  sample.change(external.id, external.schedule);
  await sample.service.removeImportBatch(imported.importBatchId!);
  await sample.service.sync();
  assert.equal((await sample.service.getState()).items.some(({ id }) => id === imported.id), false);
  assert.ok(sample.events.has(external.id));
});

test("pausing import sharing clears import reviews and rejects actions using a stale review", async () => {
  const sample = await setup();
  await sample.service.importFile((await sample.service.previewImport())!);
  await sample.service.connectGoogle();
  await sample.service.setSharing(true);
  await sample.service.setSharingImports(true);
  await sample.service.sync();
  const imported = [...sample.events.values()].find(({ schedule }) => schedule?.title === "Private calendar appointment")!;
  sample.change(imported.id, { ...imported.schedule!, title: "Edited outside Training Notes" });
  await sample.service.sync();
  const stale = (await sample.service.getState()).reviews[0]!;
  assert.equal(stale.reason, "external-title");
  await sample.service.setSharingImports(false);
  assert.equal((await sample.service.getState()).reviews.length, 0);
  await assert.rejects(sample.service.resolveReview(stale, "external"), /review changed/);
  await assert.rejects(sample.service.resolveReview(stale, "local"), /review changed/);
  assert.equal(sample.stats().writes, 2);
  assert.ok((await sample.service.getState()).items.some(({ title }) => title === "Private calendar appointment"));
});

test("offline failures preserve connection; revoked authorization allows reconnect without creating another calendar", async () => {
  const sample = await setup();
  await sample.service.connectGoogle();
  await sample.service.setSharing(true);
  await sample.service.sync();
  sample.offline(true);
  await assert.rejects(sample.service.sync(), /Offline/);
  assert.equal((await sample.service.getState()).connectedAccount, "test@example.invalid");
  sample.offline(false);
  sample.unauthorised(true);
  await assert.rejects(sample.service.sync(), /Reconnect/);
  assert.equal((await sample.service.getState()).connectedAccount, null);
  assert.equal((await sample.service.getState()).sharing, false);
  sample.unauthorised(false);
  await sample.service.connectGoogle();
  await sample.service.setSharing(true);
  await sample.service.sync();
  assert.deepEqual(sample.stats(), { connects: 2, calendars: 1, writes: 1 });
});
