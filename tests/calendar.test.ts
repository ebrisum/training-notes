import assert from "node:assert/strict";
import test from "node:test";
import {
  calendarDaysWithCounts,
  calendarMonth,
  entriesOnDay,
  initialCalendarDate,
  moveMonth,
} from "../src/features/calendar/calendar";
import type { JournalEntry } from "../src/contracts";
test("calendar begins Monday and covers complete weeks", () => {
  const days = calendarMonth("2026-12-03");
  assert.equal(days[0]?.date, "2026-11-30");
  assert.equal(days.at(-1)?.date, "2027-01-03");
  assert.equal(days.length, 35);
  assert.equal(days.filter((day) => day.inMonth).length, 31);
});
test("calendar includes leap day and crosses year boundaries", () => {
  assert.equal(
    calendarMonth("2024-02-01").filter((day) => day.inMonth).length,
    29,
  );
  assert.equal(moveMonth("2026-12-03", 1), "2027-01-01");
  assert.equal(moveMonth("2026-01-03", -1), "2025-12-01");
});
test("calendar counts and selects records by preserved local date", () => {
  const entry: JournalEntry = {
    schemaVersion: 1,
    id: "note-1",
    kind: "note",
    title: "Late evening",
    startedAt: "2026-12-04T00:30:00.000Z",
    localDate: "2026-12-03",
    timeZone: "America/New_York",
    provenance: "synthetic",
    revision: 1,
    notes: "",
    tags: [],
  };
  const entries = [entry, { ...entry, id: "note-2" }];
  assert.equal(entriesOnDay(entries, "2026-12-03").length, 2);
  assert.equal(entriesOnDay(entries, "2026-12-04").length, 0);
  const days = calendarDaysWithCounts("2026-12-01", entries, true);
  assert.equal(days.length, 31);
  assert.equal(days.find((day) => day.date === "2026-12-03")?.count, 2);
  assert.equal(initialCalendarDate(entries, true, "2027-01-01"), "2026-12-03");
  assert.equal(initialCalendarDate(entries, false, "2027-01-01"), "2027-01-01");
  assert.equal(initialCalendarDate([], true, "2027-01-01"), "2027-01-01");
});
