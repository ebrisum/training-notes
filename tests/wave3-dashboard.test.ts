import assert from "node:assert/strict";
import test from "node:test";
import { DashboardService } from "../src/application/DashboardService";
import { RevisionConflictError, type FileStore } from "../src/contracts";
import {
  addDashboardModule,
  dashboardModules,
  emptyDashboardSnapshot,
  parseDashboardSnapshot,
} from "../src/domain/dashboard";
import { FileRevisionStore } from "../src/infrastructure/FileRevisionStore";

test("adds modules in the first free cells and preserves their pinned identities", () => {
  const empty = emptyDashboardSnapshot();
  const power = addDashboardModule(empty.placements, "power");
  assert.deepEqual(empty.placements, []);
  const pair = addDashboardModule(power, "heart-rate");
  const three = addDashboardModule(pair, "power-heart-rate");
  assert.deepEqual(
    three.map(({ id, x, y, size }) => [id, x, y, size]),
    [
      ["power", 0, 0, "medium"],
      ["heart-rate", 2, 0, "medium"],
      ["power-heart-rate", 0, 2, "small"],
    ],
  );
  assert.deepEqual(
    dashboardModules.map(({ metricRef }) => metricRef),
    [
      { id: "native.session-power", version: 1 },
      { id: "native.session-heart-rate", version: 1 },
      { id: "native.mean-paired-power-heart-rate", version: 1 },
    ],
  );
  assert.deepEqual(
    addDashboardModule(
      three.filter(({ moduleId }) => moduleId !== "power"),
      "power",
    ).at(-1),
    three[0],
  );
  const repeated = addDashboardModule(pair, "power").at(-1);
  assert.equal(repeated?.moduleId, "power");
  assert.equal(repeated?.id, "power-2");
  assert.equal(repeated?.moduleVersion, 1);
});

test("rejects unknown modules, incompatible renderer sizes and invalid contexts", () => {
  const draft = emptyDashboardSnapshot();
  const [power] = addDashboardModule(draft.placements, "power");
  assert.throws(
    () =>
      parseDashboardSnapshot({
        ...draft,
        placements: [{ ...power, size: "small" }],
      }),
    /size/,
  );
  assert.throws(
    () =>
      parseDashboardSnapshot({
        ...draft,
        placements: [{ ...power, moduleId: "unknown" }],
      }),
    /unknown dashboard module/i,
  );
  assert.throws(
    () =>
      parseDashboardSnapshot({
        ...draft,
        context: {
          fromLocalDate: "2026-12-03",
          toLocalDateExclusive: "2026-12-03",
        },
      }),
    /date|range|context/i,
  );
  assert.throws(
    () =>
      parseDashboardSnapshot({
        ...draft,
        revision: Number.MAX_SAFE_INTEGER + 1,
      }),
    /revision/,
  );
  assert.throws(
    () => parseDashboardSnapshot({ ...draft, unknownField: null }),
    /fields/,
  );
});

test("dashboard compare-and-save persists only the view and leaves prior revisions intact", async () => {
  const data = new Map<string, string>();
  const files: FileStore = {
    async list() {
      return [...data.keys()];
    },
    async read(name) {
      return data.get(name)!;
    },
    async writeAtomic(name, content) {
      assert.equal(data.has(name), false);
      data.set(name, content);
    },
  };
  const open = () =>
    new DashboardService(
      new FileRevisionStore(
        files,
        emptyDashboardSnapshot,
        parseDashboardSnapshot,
      ),
    );
  const service = open();
  const initial = await service.load();
  const viewContext = {
    fromLocalDate: "2026-12-01",
    toLocalDateExclusive: "2026-12-08",
  };
  const first = await service.save({
    ...initial,
    context: viewContext,
    placements: addDashboardModule(initial.placements, "power"),
  });
  const otherContext = {
    fromLocalDate: "2026-12-07",
    toLocalDateExclusive: "2026-12-14",
  };
  const competing = await Promise.allSettled([
    service.save({ ...first, placements: [] }),
    service.save({ ...first, context: otherContext }),
  ]);
  assert.equal(competing[0]?.status, "fulfilled");
  assert.equal(competing[1]?.status, "rejected");
  if (competing[1]?.status === "rejected") {
    assert.ok(competing[1].reason instanceof RevisionConflictError);
  }
  assert.deepEqual(await open().load(), {
    ...first,
    revision: 2,
    placements: [],
  });
  assert.deepEqual(JSON.parse(data.get("config.r1.json")!), first);
  assert.equal(dashboardModules.length, 3);
});
