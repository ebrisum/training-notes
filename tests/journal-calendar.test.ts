import test from "node:test";
import assert from "node:assert/strict";
import type { JournalEntry, RecordedTrainingSession } from "../src/contracts";
import type { CalendarItem } from "../src/contracts/calendarExchange";
import { JournalCommandService } from "../src/application/JournalCommandService";
import { validateEntry } from "../src/domain";
import { applyJournalFilter, durationShort, groupEntriesByWeek, hoursLabel, journalRow, KEPT_EMPTY_TAG, mostUsedSport, sessionMeta, weekRangeLabel, weekStart } from "../src/domain/journalView";
import { calendarItemSeconds, dayMarkers, isoWeek, moveCalendarTime, planDay, weekProgress } from "../src/domain/calendarView";

const at = (date: string, time = "09:00") => new Date(`${date}T${time}:00.000Z`).toISOString();
function recorded(date: string, overrides: Partial<RecordedTrainingSession> = {}): RecordedTrainingSession {
  const startedAt = at(date);
  const seconds = overrides.durationSeconds ?? 2538;
  return {
    schemaVersion: 3, provenance: "recorded", durationBasis: "active", kind: "session", id: `record-${date}-${Math.random().toString(36).slice(2, 7)}`,
    title: "Easy run", startedAt, endedAt: new Date(Date.parse(startedAt) + seconds * 1000).toISOString(), localDate: date, timeZone: "UTC",
    revision: 1, notes: "", tags: [], sport: "run", durationSeconds: seconds, elapsedDurationSeconds: seconds, distanceMeters: 8100,
    averagePowerWatts: null, averageHeartRateBpm: null,
    source: { adapterVersion: "gps-route-1", mode: "indoor", pointCount: 0, lapCount: 0, originalGpx: null },
    telemetry: { file: "x.r1.json", packetCount: 10, truncated: false, channels: ["heartRateBpm"], means: { heartRateBpm: 148 } },
    ...overrides,
  };
}
const note = (date: string, notes = "Short night. Moved threshold to Thursday."): JournalEntry =>
  ({ schemaVersion: 1, provenance: "manual", kind: "note", id: `note-${date}`, title: "Sleep and plan", startedAt: at(date, "21:00"), localDate: date, timeZone: "UTC", revision: 1, notes, tags: ["sleep", "plan"] });
const item = (id: string, date: string, title: string, extra: Partial<CalendarItem> = {}): CalendarItem =>
  ({ id, date, title, source: "custom", time: { kind: "day", date }, ...extra });

test("weeks run Monday to Sunday with plain titles and totals", () => {
  assert.equal(weekStart("2026-12-15"), "2026-12-14");
  assert.equal(weekStart("2026-12-20"), "2026-12-14");
  assert.equal(weekRangeLabel("2026-12-14"), "14–20 Dec");
  assert.equal(weekRangeLabel("2026-11-30"), "30 Nov – 6 Dec");
  const weeks = groupEntriesByWeek([recorded("2026-12-15", { durationSeconds: 2538 }), recorded("2026-12-14", { durationSeconds: 7200, sport: "bike" }), note("2026-12-15"), note("2026-12-13")], "2026-12-16");
  assert.deepEqual(weeks.map((w) => [w.title, w.totals]), [["This week · 14–20 Dec", "2 sessions · 2 h 42 · 1 note"], ["Last week · 7–13 Dec", "0 sessions · 1 note"]]);
  assert.equal(hoursLabel(42 * 60), "42 min");
  assert.equal(durationShort(2538), "42:18");
});

test("filters and the most used sport", () => {
  const entries = [recorded("2026-12-15"), recorded("2026-12-14", { sport: "bike" }), recorded("2026-12-13", { sport: "bike" }), note("2026-12-12")];
  assert.equal(mostUsedSport(entries), "bike");
  assert.equal(applyJournalFilter(entries, "notes", "").length, 1);
  assert.equal(applyJournalFilter(entries, "sessions", "").length, 3);
  assert.equal(applyJournalFilter(entries, "bike", "").length, 2);
  assert.equal(applyJournalFilter(entries, "all", "sleep").length, 1);
});

test("row kinds: normal, empty, plan mismatch, matches plan, note", () => {
  assert.deepEqual(journalRow(recorded("2026-12-15", { notes: "Legs heavy." })), { kind: "session", meta: "Running · 42:18 · 8.1 km · 148 bpm".replace(" · 148 bpm", ""), excerpt: "Legs heavy.", matches: null });
  assert.equal(sessionMeta(recorded("2026-12-15", { averageHeartRateBpm: 148 })), "Running · 42:18 · 8.1 km · 148 bpm");
  const empty = recorded("2026-12-15", { durationSeconds: 20, distanceMeters: null, telemetry: undefined });
  assert.deepEqual(journalRow(empty), { kind: "empty", meta: "0 min · no data recorded" });
  assert.equal(journalRow({ ...empty, tags: [KEPT_EMPTY_TAG] }).kind, "session");
  const swimPlan = { id: "p1", title: "Swim · Endurance 3 × 400", sport: null, plannedDate: "2026-12-14", durationSeconds: null, distanceMeters: 2400, targetWatts: null };
  const mismatch = journalRow(recorded("2026-12-14", { durationSeconds: 60, studio: { sport: "run", effort: "any", workout: swimPlan } as never }));
  assert.equal(mismatch.kind, "mismatch");
  if (mismatch.kind === "mismatch") {
    assert.equal(mismatch.meta, "Planned 2,400 m · recorded as a run, 1 min");
    assert.equal(mismatch.changeLabel, "Change to swim");
  }
  const ridePlan = { id: "p2", title: "Endurance", sport: "bike", plannedDate: "2026-12-14", durationSeconds: 7200, distanceMeters: null, targetWatts: 150 };
  const matches = journalRow(recorded("2026-12-14", { sport: "bike", studio: { sport: "bike", effort: "any", workout: ridePlan } as never }));
  assert.equal(matches.kind === "session" ? matches.matches : null, "Matches plan · Endurance 2 h");
  assert.equal(journalRow(note("2026-12-13")).kind, "note");
});

test("Change to swim and Unlink edit the recorded session and stay valid", async () => {
  const swimPlan = { id: "p1", title: "Swim 3 × 400", sport: null, plannedDate: "2026-12-14", durationSeconds: null, distanceMeters: 2400, targetWatts: null };
  const { telemetry: _t, ...base } = recorded("2026-12-14", { distanceMeters: null, studio: { sport: "run", effort: "any", workout: swimPlan } as never });
  void _t;
  const entry: RecordedTrainingSession = base;
  validateEntry(entry);
  const store = new Map<string, JournalEntry>([[entry.id, entry]]);
  const repository = { initialize: async () => undefined, list: async () => [...store.values()], getById: async (id: string) => store.get(id) ?? null,
    save: async (next: JournalEntry) => { validateEntry(next); store.set(next.id, next); } };
  const commands = new JournalCommandService(repository, { now: () => at("2026-12-15") }, { next: () => "id" });
  const swam = await commands.edit(entry.id, 1, { title: entry.title, notes: "", tags: [], activity: "swim" }) as RecordedTrainingSession;
  assert.equal(swam.sport, "swim");
  assert.equal(swam.studio?.activity, "swim");
  assert.equal(swam.studio?.workout?.id, "p1");
  const unlinked = await commands.edit(entry.id, 2, { title: entry.title, notes: "", tags: [], unlinkPlan: true }) as RecordedTrainingSession;
  assert.equal(unlinked.studio?.workout, undefined);
  assert.equal(unlinked.sport, "swim");
  await assert.rejects(commands.edit(entry.id, 3, { title: "x", notes: "", tags: [], activity: "dance" }), /known activity/);
});

test("calendar: a followed plan is done, others pair by day and sport", () => {
  const run = recorded("2026-12-15", { studio: { sport: "run", effort: "any", workout: { id: "a", title: "Easy run", sport: "run", plannedDate: "2026-12-15", durationSeconds: 2400, distanceMeters: null, targetWatts: null } } as never });
  const ride = recorded("2026-12-15", { sport: "bike", startedAt: at("2026-12-15", "17:00"), endedAt: at("2026-12-15", "18:00"), durationSeconds: 3600, elapsedDurationSeconds: 3600 });
  const items = [item("a", "2026-12-15", "AM · Easy run · 40 min"), item("b", "2026-12-15", "PM · Easy spin Z2 · 1:00", { metadata: { sport: "bike" } }), item("c", "2026-12-15", "Swim", { metadata: { sport: "swim" } })];
  const plan = planDay("2026-12-15", items, [run, ride, note("2026-12-15")]);
  assert.deepEqual(plan.done.map((d) => [d.item.id, d.entry.id]), [["a", run.id], ["b", ride.id]]);
  assert.deepEqual(plan.planned.map((i) => i.id), ["c"]);
  assert.equal(plan.other.length, 1);
  assert.deepEqual(dayMarkers("2026-12-15", items, [run, ride]), ["done", "done"]);
  assert.deepEqual(dayMarkers("2026-12-15", items, []), ["planned", "planned"]);
  const week = weekProgress("2026-12-16", items, [run, ride]);
  assert.deepEqual(week, { week: 51, doneCount: 2, plannedCount: 3, doneSeconds: 2538 + 3600, plannedSeconds: 2400 + 3600 });
});

test("planned length, ISO weeks and moving keeps the time of day", () => {
  assert.equal(calendarItemSeconds(item("x", "2026-12-15", "Long ride · 2 h")), 7200);
  assert.equal(calendarItemSeconds(item("x", "2026-12-15", "Tempo · 45 min")), 2700);
  assert.equal(calendarItemSeconds(item("x", "2026-12-15", "Mystery")), null);
  assert.equal(isoWeek("2026-12-15"), 51);
  assert.equal(isoWeek("2027-01-01"), 53);
  assert.deepEqual(moveCalendarTime({ kind: "day", date: "2026-12-15" }, "2026-12-15", "2026-12-18"), { kind: "day", date: "2026-12-18" });
  assert.deepEqual(moveCalendarTime({ kind: "timed", start: "2026-12-15T07:00:00.000Z", end: "2026-12-15T08:00:00.000Z", timeZone: "Europe/Amsterdam" }, "2026-12-15", "2026-12-17"),
    { kind: "timed", start: "2026-12-17T07:00:00.000Z", end: "2026-12-17T08:00:00.000Z", timeZone: "Europe/Amsterdam" });
});
