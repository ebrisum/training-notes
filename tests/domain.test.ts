import test from "node:test";
import assert from "node:assert/strict";
import type { TrainingSession } from "../src/contracts";
import {
  filterEntries,
  formatEntryDay,
  formatEntrySummary,
  groupEntriesByMonth,
  parseEntry,
  querySessions,
  serializeEntry,
  validateEntry,
} from "../src/domain";

export const sample: TrainingSession = {
  schemaVersion: 1,
  id: "sample-run",
  kind: "session",
  title: "Morning easy run",
  startedAt: "2026-12-01T07:00:00Z",
  localDate: "2026-12-01",
  timeZone: "Europe/Amsterdam",
  provenance: "synthetic",
  revision: 1,
  notes: "Cold morning. Legs felt good.",
  tags: ["easy"],
  sport: "run",
  durationSeconds: 2880,
  distanceMeters: 8400,
  averagePowerWatts: null,
  averageHeartRateBpm: null,
};
test("journal and limited queries sort mixed timestamp precision by instant", () => {
  const earlier = { ...sample, id: "earlier" };
  const later = { ...sample, id: "later", startedAt: "2026-12-01T07:00:00.900Z" };
  assert.equal(filterEntries([earlier, later], "")[0]?.id, "later");
  assert.equal(querySessions([earlier, later], {
    fromLocalDate: "2026-12-01",
    toLocalDateExclusive: "2026-12-02",
    limit: 1,
  }).entries[0]?.id, "later");
});
test("versioned entries round trip with missing metrics preserved", () => {
  assert.deepEqual(parseEntry(serializeEntry(sample)), sample);
  assert.equal(formatEntrySummary(sample), "Running · 48 min · 8.4 km");
});
test("validation rejects future schemas, invalid ranges, paths and timezone mismatch", () => {
  for (const change of [
    { schemaVersion: 3 },
    { extra: "unknown" },
    { id: "../bad" },
    { durationSeconds: NaN },
    { averagePowerWatts: -1 },
    { localDate: "2026-02-31" },
    { localDate: "2026-12-02" },
    { timeZone: "Not/AZone" },
  ])
    assert.throws(() => validateEntry({ ...sample, ...change }));
});
test("local-day grouping preserves timezone date across UTC midnight", () => {
  const entry = { ...sample, startedAt: "2026-11-30T23:30:00Z" };
  validateEntry(entry);
  assert.deepEqual(formatEntryDay(entry), { weekday: "TUE", day: "1" });
  assert.equal(groupEntriesByMonth([entry])[0]?.title, "December 2026");
});
test("search is case insensitive across notes, sports and tags; stable order does not mutate input", () => {
  const later = {
    ...sample,
    id: "later",
    startedAt: "2026-12-03T07:00:00Z",
    localDate: "2026-12-03",
  };
  const entries = [sample, later];
  assert.equal(filterEntries(entries, "EASY").length, 2);
  assert.equal(filterEntries(entries, "Running")[0]?.id, "later");
  assert.equal(entries[0], sample);
  assert.equal(filterEntries(entries, "missing").length, 0);
});
test("month sections remain in local calendar order across different original timezones", () => {
  const november = {
    ...sample,
    id: "november",
    startedAt: "2026-12-01T01:00:00Z",
    localDate: "2026-11-30",
    timeZone: "America/New_York",
  };
  const december = {
    ...sample,
    id: "december",
    startedAt: "2026-11-30T23:30:00Z",
  };
  validateEntry(november);
  validateEntry(december);
  assert.deepEqual(
    groupEntriesByMonth([november, december]).map((group) => group.key),
    ["2026-12", "2026-11"],
  );
});
