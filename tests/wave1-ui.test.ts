import test from "node:test";
import assert from "node:assert/strict";
import type { ImportPreview } from "../src/contracts";
import {
  entryFormInput,
  importPreviewView,
} from "../src/features/journal/entryForm";
import type { EntryFormValues } from "../src/features/journal/entryForm";

const form: EntryFormValues = {
  kind: "session",
  title: " Morning run ",
  notes: "Cold morning.\nLegs felt good.",
  tags: " easy, winter, easy, ",
  sport: "run",
  durationMinutes: "48",
  distanceKilometers: "8.4",
};

test("manual entry form converts explicit units and preserves unknown measurements", () => {
  const input = entryFormInput(form, "Europe/Amsterdam");
  assert.equal(input.kind, "session");
  if (input.kind !== "session") throw new Error("Expected a session");
  assert.equal(input.title, "Morning run");
  assert.equal(input.durationSeconds, 2880);
  assert.equal(input.distanceMeters, 8400);
  assert.equal(input.averageHeartRateBpm, null);
  assert.equal(input.averagePowerWatts, null);
  const measured = entryFormInput(
    { ...form, averagePower: "205,5", averageHeartRate: "153" },
    "UTC",
  );
  assert.ok(measured.kind === "session");
  assert.equal(measured.averagePowerWatts, 205.5);
  assert.equal(measured.averageHeartRateBpm, 153);
  assert.equal(input.timeZone, "Europe/Amsterdam");
  assert.equal(input.notes, form.notes);
  assert.deepEqual(input.tags, ["easy", "winter"]);
  assert.equal(
    input.startedAt,
    undefined,
    "the application clock owns the creation instant",
  );
  const unknown = entryFormInput({ ...form, distanceKilometers: "" }, "UTC");
  assert.ok(unknown.kind === "session");
  assert.equal(unknown.distanceMeters, null);
  const zero = entryFormInput(
    { ...form, distanceKilometers: "0", durationMinutes: "1,5" },
    "UTC",
  );
  assert.ok(zero.kind === "session");
  assert.equal(zero.distanceMeters, 0);
  assert.equal(zero.durationSeconds, 90);
});

test("manual entry form rejects blank, negative and non-finite user values", () => {
  assert.throws(() => entryFormInput({ ...form, title: " " }, "UTC"), /title/);
  for (const durationMinutes of [
    "",
    "0",
    "-5",
    "NaN",
    "Infinity",
    "2e3",
    "1.2.3",
  ])
    assert.throws(
      () => entryFormInput({ ...form, durationMinutes }, "UTC"),
      /Duration/,
    );
  for (const distanceKilometers of ["-1", "NaN", "Infinity", "1e4"])
    assert.throws(
      () => entryFormInput({ ...form, distanceKilometers }, "UTC"),
      /Distance/,
    );
  assert.throws(
    () => entryFormInput({ ...form, durationMinutes: "9".repeat(400) }, "UTC"),
    /Duration/,
  );
  const note = entryFormInput(
    { ...form, kind: "note", durationMinutes: "", distanceKilometers: "" },
    "UTC",
  );
  assert.equal(note.kind, "note");
  assert.equal("durationSeconds" in note, false);
});

test("import preview projection keeps source bytes out of React presentation state", () => {
  const preview: ImportPreview = {
    draftId: "draft-1",
    entry: {
      schemaVersion: 2,
      kind: "session",
      provenance: "imported",
      durationBasis: "elapsed",
      id: "gpx-1",
      title: "Track",
      startedAt: "2026-12-03T06:00:00.000Z",
      localDate: "2026-12-03",
      timeZone: "UTC",
      revision: 1,
      tags: [],
      notes: "",
      sport: "run",
      durationSeconds: 60,
      distanceMeters: 100,
      averagePowerWatts: null,
      averageHeartRateBpm: null,
      source: {
        name: "track.gpx",
        sha256: "a".repeat(64),
        activitySha256: "b".repeat(64),
        adapterVersion: "gpx-1",
        byteLength: 1024,
        originalGpx: "<gpx>private location content</gpx>",
      },
    },
    source: {
      name: "track.gpx",
      sha256: "a".repeat(64),
      adapterVersion: "gpx-1",
      byteLength: 1024,
    },
    warnings: ["HR unavailable"],
    pointCount: 2,
    segmentCount: 1,
    duplicateEntryId: null,
  };
  const view = importPreviewView(preview);
  assert.equal(view.sourceKilobytes, "1.0");
  assert.equal(view.duplicate, false);
  assert.equal("entry" in view, false);
  assert.equal("source" in view, false);
  assert.equal(
    JSON.stringify(view).includes("private location content"),
    false,
  );
  assert.equal(
    importPreviewView({ ...preview, duplicateEntryId: "gpx-1" }).duplicate,
    true,
  );
});
