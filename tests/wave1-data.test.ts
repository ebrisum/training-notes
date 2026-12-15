import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  JournalCommandService,
  GpxImportService,
  LocalDataReader,
} from "../src/application";
import {
  CommittedWriteError,
  type JournalEntry,
  type SessionRepository,
} from "../src/contracts";
import {
  decodeUtf8,
  distanceWithinSegments,
  querySessions,
  utf8ByteLength,
  validateEntry,
} from "../src/domain";
import { GpxSourceAdapter } from "../src/infrastructure/GpxSourceAdapter";

const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Canal ride</name><trkseg><trkpt lat="52" lon="4"><time>2026-12-03T08:00:00Z</time></trkpt><trkpt lat="52.001" lon="4"><time>2026-12-03T08:01:00Z</time></trkpt></trkseg></trk></gpx>`;
const file = (content = gpx) => ({
  name: "ride.gpx",
  content,
  byteLength: utf8ByteLength(content),
});
const clock = { now: () => "2026-12-03T10:00:00Z" };
const hasher = {
  sha256: async (content: string) =>
    createHash("sha256").update(content).digest("hex"),
};
class MemoryRepository implements SessionRepository {
  readonly entries = new Map<string, JournalEntry>();
  async initialize() {}
  async list() {
    return [...this.entries.values()];
  }
  async getById(id: string) {
    return this.entries.get(id) ?? null;
  }
  async save(entry: JournalEntry) {
    this.entries.set(entry.id, entry);
  }
}
test("GPX adapter rejects external entities, unsafe declarations, XML depth and point bombs before parsing", () => {
  const adapter = new GpxSourceAdapter();
  assert.throws(
    () =>
      adapter.parse(
        file(
          gpx.replace(
            "<gpx",
            '<!DOCTYPE gpx [<!ENTITY x SYSTEM "file:///private">]><gpx',
          ),
        ),
      ),
    /DTD/,
  );
  assert.throws(
    () =>
      adapter.parse(
        file(
          gpx
            .replace("<trk>", "<trk>" + "<x>".repeat(33))
            .replace("</trk>", "</x>".repeat(33) + "</trk>"),
        ),
      ),
    /depth/,
  );
  const points =
    '<trkpt lat="0" lon="0"><time>2026-12-03T08:00:00Z</time></trkpt>'.repeat(
      20_001,
    );
  assert.throws(
    () =>
      adapter.parse(
        file(
          `<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>${points}</trkseg></trk></gpx>`,
        ),
      ),
    /point limits/,
  );
  assert.throws(
    () =>
      adapter.parse(
        file(gpx.replace('encoding="UTF-8"', 'encoding="ISO-8859-1"')),
      ),
    /UTF-8/,
  );
  assert.throws(
    () => adapter.parse(file(gpx.replace('lat="52"', 'lat="NaN"'))),
    /coordinates/,
  );
  assert.throws(
    () => adapter.parse(file(gpx.replace("08:01:00Z", "08:00:00Z"))),
    /increase strictly/,
  );
});
test("strict native source decoder preserves BOM and Unicode and rejects invalid UTF-8", () => {
  const content = "\uFEFFCafé 🏃\r\n";
  assert.deepEqual(decodeUtf8(Buffer.from(content)), {
    content,
    byteLength: Buffer.byteLength(content),
  });
  for (const bytes of [
    [0xc0, 0xaf],
    [0xed, 0xa0, 0x80],
    [0xf4, 0x90, 0x80, 0x80],
    [0xe2, 0x82],
  ])
    assert.throws(
      () => decodeUtf8(Buffer.from(bytes)),
      /UTF-8/,
    );
  assert.throws(() => utf8ByteLength("\ud800"), /Unicode/);
});
test("preview snapshot cannot be mutated; commits retain exact original and unsupported channels stay null", async () => {
  const repository = new MemoryRepository();
  const importer = new GpxImportService(
    repository,
    new GpxSourceAdapter(),
    hasher,
    clock,
    { next: () => "draft-1" },
  );
  const preview = await importer.preview(file(), {
    sport: "bike",
    timeZone: "Europe/Amsterdam",
  });
  assert.equal(preview.entry.averageHeartRateBpm, null);
  assert.equal(preview.entry.averagePowerWatts, null);
  (preview.entry as { title: string }).title = "Tampered";
  const result = await importer.commit(preview.draftId);
  assert.equal(result.entry.title, "Canal ride");
  assert.equal(result.entry.schemaVersion, 2);
  if (result.entry.schemaVersion === 2)
    assert.equal(result.entry.source.originalGpx, gpx);
  assert.equal((await importer.commit(preview.draftId)).status, "duplicate");
});
test("new personal records and notes preserve revision history and recover known committed projection failures", async () => {
  const repository = new MemoryRepository();
  let counter = 0;
  const commands = new JournalCommandService(repository, clock, {
    next: () => `manual-${++counter}`,
  });
  const entry = await commands.create({
    kind: "note",
    title: "Rest day",
    notes: "Walked outside.",
    tags: [],
    timeZone: "Pacific/Honolulu",
  });
  assert.equal(entry.localDate, "2026-12-03");
  const updated = await commands.updateNotes(entry.id, 1, "Slept well.");
  assert.equal(updated.revision, 2);
  await assert.rejects(
    commands.updateNotes(entry.id, 1, "stale"),
    /Revision conflict/,
  );
  repository.save = async (value) => {
    repository.entries.set(value.id, value);
    throw new CommittedWriteError(value.id, value.revision, new Error("index"));
  };
  const recovered = await commands.create({
    kind: "note",
    title: "Recovered",
    notes: "",
    tags: [],
    timeZone: "UTC",
  });
  assert.equal(recovered.title, "Recovered");
  assert.equal(repository.entries.size, 2);
});
test("query rejects invalid commands before reading and revision changes beyond first page invalidate context", async () => {
  const repository = new MemoryRepository();
  let reads = 0;
  repository.list = async () => {
    reads++;
    return [...repository.entries.values()];
  };
  const reader = new LocalDataReader(repository);
  await assert.rejects(
    reader.query({
      fromLocalDate: "2026-12-01",
      toLocalDateExclusive: "2026-12-01",
      limit: 20,
    }),
    /date range/,
  );
  assert.equal(reads, 0);
  const importer = new GpxImportService(
    repository,
    new GpxSourceAdapter(),
    hasher,
    clock,
    { next: () => "draft" },
  );
  const preview = await importer.preview(file(), {
    sport: "run",
    timeZone: "UTC",
  });
  const imported = (await importer.commit(preview.draftId)).entry;
  const other = {
    ...imported,
    id: "other",
    schemaVersion: 1,
    provenance: "manual",
    tags: ["easy"],
    startedAt: "2026-12-02T08:00:00Z",
    localDate: "2026-12-02",
  } as const;
  const { source: _source, ...manual } = other as typeof other & {
    source?: unknown;
  };
  const query = {
    fromLocalDate: "2026-12-01",
    toLocalDateExclusive: "2026-12-04",
    limit: 1,
  };
  const first = querySessions([imported, manual], query);
  const second = querySessions([imported, { ...manual, revision: 2 }], query);
  assert.equal(first.truncated, true);
  assert.equal(first.coverage, "unknown");
  assert.notEqual(first.inputRevision, second.inputRevision);
  assert.equal(
    querySessions([manual], { ...query, tags: ["easy", "absent"] }).entries
      .length,
    0,
  );
});
test("existing version-one records are accepted without text-limit reinterpretation", () => {
  validateEntry({
    schemaVersion: 1,
    id: "old",
    kind: "note",
    title: "Older",
    notes: "x".repeat(100_001),
    startedAt: "2026-12-03T00:00:00Z",
    localDate: "2026-12-03",
    timeZone: "UTC",
    provenance: "manual",
    revision: 1,
    tags: [],
  });
  assert.equal(
    distanceWithinSegments([
      {
        instant: "2026-12-03T00:00:00Z",
        latitudeDegrees: 0,
        longitudeDegrees: 0,
        segment: 0,
      },
      {
        instant: "2026-12-03T00:00:01Z",
        latitudeDegrees: 50,
        longitudeDegrees: 50,
        segment: 1,
      },
    ]),
    null,
  );
});

