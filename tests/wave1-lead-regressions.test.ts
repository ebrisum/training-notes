import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { GpxImportService } from "../src/application";
import type { JournalEntry, SessionRepository } from "../src/contracts";
import {
  distanceWithinSegments,
  formatEntrySummary,
  utf8ByteLength,
  validateEntry,
} from "../src/domain";
import { GpxSourceAdapter } from "../src/infrastructure/GpxSourceAdapter";

const content =
  '<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg><trkpt lat="0" lon="0"><time>2026-12-03T08:00:00Z</time></trkpt><trkpt lat="0" lon="0"><time>2026-12-03T08:01:00Z</time></trkpt></trkseg></trk></gpx>';
const file = (xml: string) => ({
  name: "synthetic-regression.gpx",
  content: xml,
  byteLength: utf8ByteLength(xml),
});

test("GPX consumers reject foreign default namespaces below the root", () => {
  for (const element of ["trk", "trkseg", "trkpt"]) {
    const xml = content.replace(
      `<${element}`,
      `<${element} xmlns="urn:unsupported"`,
    );
    assert.throws(() => new GpxSourceAdapter().parse(file(xml)), /namespace/);
  }
});

test("distance is unknown without observed within-segment edges and zero for observed stationary points", () => {
  const parsed = new GpxSourceAdapter().parse(file(content));
  assert.equal(distanceWithinSegments(parsed.observations), 0);
  assert.equal(distanceWithinSegments([]), null);
  assert.equal(
    distanceWithinSegments(
      parsed.observations.map((point, segment) => ({ ...point, segment })),
    ),
    null,
  );
});

test("imported elapsed duration is explicit in the durable contract and journal summary", async () => {
  const entries = new Map<string, JournalEntry>();
  const repository: SessionRepository = {
    async initialize() {},
    async list() {
      return [...entries.values()];
    },
    async getById(id) {
      return entries.get(id) ?? null;
    },
    async save(entry) {
      entries.set(entry.id, entry);
    },
  };
  const importer = new GpxImportService(
    repository,
    new GpxSourceAdapter(),
    {
      async sha256(text) {
        return createHash("sha256").update(text).digest("hex");
      },
    },
    { now: () => "2026-12-03T09:00:00Z" },
    { next: () => "synthetic-draft" },
  );
  const preview = await importer.preview(file(content), {
    sport: "other",
    timeZone: "UTC",
  });
  const result = await importer.commit(preview.draftId);
  assert.equal(result.entry.schemaVersion, 2);
  if (result.entry.schemaVersion !== 2)
    throw new Error("Expected imported entry");
  assert.equal(result.entry.durationBasis, "elapsed");
  assert.match(formatEntrySummary(result.entry), /1 min elapsed/);
  assert.throws(
    () => validateEntry({ ...result.entry, durationBasis: "active" }),
    /duration basis/,
  );
  const duplicate = await importer.preview(file(content), {
    sport: "run",
    timeZone: "Pacific/Honolulu",
  });
  assert.equal(
    duplicate.entry.sport,
    "other",
    "Duplicate preview describes the retained entry",
  );
  assert.equal(duplicate.entry.timeZone, "UTC");
  assert.ok(
    duplicate.warnings.some((warning) => warning.includes("will be retained")),
  );
  assert.equal((await importer.commit(duplicate.draftId)).status, "duplicate");
});
