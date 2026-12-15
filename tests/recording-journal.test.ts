import assert from "node:assert/strict";
import { test } from "node:test";
import { RecordingJournalSink } from "../src/application/RecordingJournalSink";
import type { JournalEntry, SessionRepository } from "../src/contracts";
import type { RecordingState } from "../src/contracts/recording";
import { parseEntry, serializeEntry } from "../src/domain";

test("finished GPS sessions keep their provenance, segments and stable Journal ID", async () => {
  const files = new Map<string, string>();
  const journal: SessionRepository = {
    initialize: async () => {},
    list: async () => Array.from(files.values(), parseEntry),
    getById: async (id) => (files.has(id) ? parseEntry(files.get(id)!) : null),
    save: async (entry: JournalEntry) => {
      assert.equal(files.has(entry.id), false);
      files.set(entry.id, serializeEntry(entry));
    },
  };
  const startedAt = Date.parse("2026-12-14T10:00:00Z");
  const draft: RecordingState = {
    id: "fixture",
    mode: "outdoor",
    status: "finishing",
    timeZone: "Europe/Amsterdam",
    startedAt,
    activeSince: null,
    activeMs: 20_000,
    segment: 1,
    cutoff: startedAt + 90_000,
    laps: [10_000],
    points: [
      {
        timestamp: startedAt + 1_000,
        latitude: 52.1,
        longitude: 4.2,
        accuracy: 5,
        segment: 0,
      },
      {
        timestamp: startedAt + 9_000,
        latitude: 52.1001,
        longitude: 4.2,
        accuracy: 5,
        segment: 0,
      },
      {
        timestamp: startedAt + 84_000,
        latitude: 53.1,
        longitude: 5.2,
        accuracy: 5,
        segment: 1,
      },
    ],
  };
  const sink = new RecordingJournalSink(journal, "UTC");
  assert.equal(await sink.save(draft), "record-fixture");
  assert.equal(
    await new RecordingJournalSink(journal, "UTC").save(draft),
    "record-fixture",
  );
  const record = await journal.getById("record-fixture");
  assert.equal(record?.schemaVersion, 3);
  if (record?.schemaVersion !== 3)
    throw new Error("Expected a recorded session");
  assert.equal(record.durationSeconds, 20);
  assert.equal(record.timeZone, "Europe/Amsterdam");
  assert.equal(record.elapsedDurationSeconds, 90);
  assert.equal(record.source.originalGpx?.match(/<trkseg>/g)?.length, 2);
  assert.equal(record.averagePowerWatts, null);
  assert.ok(record.distanceMeters != null && record.distanceMeters < 30);
  assert.equal(files.size, 1);
});
