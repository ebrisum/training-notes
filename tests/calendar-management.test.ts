import assert from "node:assert/strict";
import { test } from "node:test";
import { CalendarExchangeService, emptyCalendarExchange, parseCalendarExchange } from "../src/application/CalendarExchangeService";
import type { CalendarExchangeSnapshot } from "../src/application/CalendarExchangeService";
import type { CalendarImportPreview, GoogleCalendarPort } from "../src/contracts/calendarExchange";
import { calendarExportFilename, validateCalendarMetadata } from "../src/domain/calendarExchange";
import { parseCalendarFile } from "../src/domain/calendarFiles";
import { calendarSessionForm, parseCalendarSessionForm } from "../src/features/calendar/calendarEditor";

const day = { kind: "day" as const, date: "2026-12-18" };
function setup(initial = emptyCalendarExchange()) {
  let state = initial, count = 0, shared = "", filename = "";
  const google: GoogleCalendarPort = { available: false, connect: async () => null, disconnect: async () => undefined,
    createCalendar: async () => { throw new Error("Unexpected network operation"); }, getEvents: async () => { throw new Error("Unexpected network operation"); },
    insert: async () => { throw new Error("Unexpected network operation"); }, update: async () => { throw new Error("Unexpected network operation"); }, remove: async () => { throw new Error("Unexpected network operation"); } };
  const make = () => new CalendarExchangeService({ load: async () => structuredClone(state), save: async (next, revision) => {
    assert.equal(revision, state.revision); state = parseCalendarExchange(structuredClone(next));
  } }, { getPlan: async () => ({ schemaVersion: 1, revision: 0, parameters: [], workouts: [] }), rescheduleFromCalendar: async () => { throw new Error("Unexpected training write"); } }, google,
  { pick: async () => null, shareIcs: async (text, name) => { shared = text; filename = name ?? ""; } }, { now: () => "2026-12-14T10:00:00.000Z" },
  { next: () => `synthetic-id-${++count}` }, { sha256: async () => "0".repeat(64) }, "UTC");
  return { service: make(), restart: make, snapshot: () => structuredClone(state), shared: () => ({ text: shared, filename }) };
}
const preview: CalendarImportPreview = { name: "Winter base", entries: [{ uid: "synthetic-winter-1", title: "Easy run", time: day,
  metadata: { sport: "run", effort: "easy", durationSeconds: 1800, labels: ["base"], goal: "Relaxed finish" } }] };

test("named imported plans can be renamed, hidden, restored and deleted across restart without changing sharing consent", async () => {
  const fixture = setup();
  await fixture.service.importFile(preview);
  let view = await fixture.service.getState();
  const plan = view.importPlans![0]!;
  assert.equal(plan.name, "Winter base");
  assert.equal(view.items[0]?.metadata?.sport, "run");
  await fixture.service.updateImportPlan(plan.id, "Spring base", false, view.revision!);
  view = await fixture.restart().getState();
  assert.equal(view.items.length, 0);
  assert.equal(view.editableItems?.length, 1);
  assert.equal(view.importPlans![0]?.name, "Spring base");
  assert.equal(view.sharing, false); assert.equal(view.sharingImports, false);
  await fixture.service.shareIcs("hidden-calendar");
  assert.equal(parseCalendarFile(fixture.shared().text, "ics", "UTC").length, 0);
  await fixture.service.updateImportPlan(plan.id, "Spring base", true, view.revision!);
  view = await fixture.service.getState();
  assert.equal(view.items.length, 1);
  await fixture.service.removeImportBatch(plan.id);
  assert.equal((await fixture.restart().getState()).editableItems?.length, 0);
});

test("custom and imported calendar edits preserve IDs, unknowns and metadata; stale edits fail before save", async () => {
  const fixture = setup();
  await fixture.service.saveSession({ title: "Long ride", time: day, metadata: { sport: "bike", effort: "z2", powerWatts: 180, durationSeconds: 7200, labels: ["goal"] } }, 0);
  let view = await fixture.service.getState();
  const item = view.items[0]!;
  assert.equal(item.source, "custom");
  assert.equal(item.metadata?.heartRateBpm, undefined);
  await assert.rejects(fixture.service.saveSession({ title: "Stale", time: day }, 0, item.id), /calendar changed/);
  await fixture.service.saveSession({ title: "Revised ride", time: day, metadata: { sport: "bike", powerWatts: 0 } }, view.revision!, item.id);
  view = await fixture.restart().getState();
  assert.equal(view.items[0]?.id, item.id);
  assert.equal(view.items[0]?.title, "Revised ride");
  assert.equal(view.items[0]?.metadata?.powerWatts, 0);
  await fixture.service.shareIcs("My cycling plan.ics");
  assert.equal(fixture.shared().filename, "My cycling plan.ics");
  assert.equal(parseCalendarFile(fixture.shared().text, "ics", "UTC")[0]?.metadata?.powerWatts, 0);
  await fixture.service.deleteSession(item.id, view.revision!);
  assert.equal((await fixture.service.getState()).items.length, 0);
  await assert.rejects(fixture.service.deleteSession(item.id, view.revision!), /calendar changed/);
});

test("legacy snapshot batches acquire editable visible plan defaults without destructive migration", async () => {
  const legacy: CalendarExchangeSnapshot = { ...emptyCalendarExchange(), imports: [{ id: "legacy-id", batch: "legacy-batch", uid: "legacy-uid", title: "Legacy run", time: day }] };
  const fixture = setup(parseCalendarExchange(JSON.parse(JSON.stringify(legacy))));
  const before = fixture.snapshot();
  const view = await fixture.service.getState();
  assert.equal(view.importPlans?.[0]?.visible, true);
  assert.equal(view.items[0]?.title, "Legacy run");
  assert.deepEqual(fixture.snapshot(), before);
  await fixture.service.updateImportPlan("legacy-batch", "My old plan", false, 0);
  assert.equal((await fixture.restart().getState()).items.length, 0);
});

test("editable preview markers validate units and calendar wall times without zero-filling blanks", () => {
  const form = calendarSessionForm({ title: "Tempo", time: day }, "Europe/Amsterdam");
  const edited = parseCalendarSessionForm({ ...form, sport: "run", effort: "z3", pace: "4:45", minutes: "30", kilometers: "6,3", heartRate: "155", labels: "race, goal" });
  assert.deepEqual(edited.metadata, { sport: "run", effort: "z3", paceSecondsPerKm: 285, durationSeconds: 1800, distanceMeters: 6300, heartRateBpm: 155, labels: ["race", "goal"] });
  assert.equal(edited.metadata?.powerWatts, undefined);
  assert.throws(() => parseCalendarSessionForm({ ...form, timed: true, start: "2026-03-29 02:30", end: "2026-03-29 04:00" }), /daylight-saving/);
  assert.throws(() => parseCalendarSessionForm({ ...form, labels: "same, same" }), /distinct labels/);
  assert.throws(() => parseCalendarSessionForm({ ...form, pace: "4:75" }), /Pace/);
  assert.throws(() => validateCalendarMetadata({ powerWatts: NaN }));
  assert.throws(() => validateCalendarMetadata({ script: "anything" }));
});

test("export filenames stay single safe cache filenames", () => {
  assert.equal(calendarExportFilename("My plan"), "My plan.ics");
  assert.equal(calendarExportFilename(), "training-notes.ics");
  for (const value of ["../private", "C:\\file", "/file", "a\nb", "..", "NUL", "bad/plan", "bad?"])
    assert.throws(() => calendarExportFilename(value));
});
