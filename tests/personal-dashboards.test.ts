import assert from "node:assert/strict";
import { test } from "node:test";
import { PersonalDashboardService } from "../src/application/PersonalDashboardService";
import { RevisionConflictError } from "../src/contracts";
import { FileRevisionStore } from "../src/infrastructure/FileRevisionStore";
import type { PersonalDashboardCollection } from "../src/contracts/personalDashboards";
import type { InstalledRecipe, RecipeCollection } from "../src/contracts/recipeInstallation";
import {
  addDashboardModule,
  emptyDashboardSnapshot,
} from "../src/domain/dashboard";
import {
  migratePersonalDashboards,
  parsePersonalDashboards,
  personalDashboardLaunch,
  sameDashboardDefault,
} from "../src/domain/personalDashboards";

function installedFixture(digest: string): InstalledRecipe {
  return { digest, operationId: "test-install", mappings: [], recipe: {
    schemaVersion: 1, id: "test-recipe", version: 1, title: "Installed layout", definitions: [], placements: [], rules: [], slots: [],
  } };
}

test("legacy layout survives while named dashboards and their selection remain independent", async () => {
  const legacy = {
    ...emptyDashboardSnapshot(),
    revision: 3,
    placements: addDashboardModule([], "power"),
  };
  let state = migratePersonalDashboards(legacy);
  let nextId = 0;
  const open = () =>
    new PersonalDashboardService(
      {
        load: async () => state,
        save: async (next: PersonalDashboardCollection, expected: number) => {
          if (state.revision !== expected) throw new RevisionConflictError();
          state = parsePersonalDashboards(next);
        },
      },
      { next: () => `dashboard-${++nextId}` },
    );
  const catalogue = open();
  assert.deepEqual(await catalogue.selectedLayout(), legacy);
  const named = await catalogue.create("  Base training  ", 0);
  assert.equal(named.title, "Base training");
  assert.equal(state.activeId, named.id);
  await assert.rejects(
    () => catalogue.create("Stale", 0),
    RevisionConflictError,
  );
  const layout = catalogue.open(named.id);
  const draft = {
    ...(await layout.load()),
    placements: addDashboardModule([], "heart-rate"),
  };
  await layout.save(draft);
  await assert.rejects(() => layout.save(draft), RevisionConflictError);
  await catalogue.select("personal", state.revision);
  const restarted = open();
  assert.deepEqual(await restarted.selectedLayout(), legacy);
  assert.equal(
    (await restarted.open(named.id).load()).placements[0]?.moduleId,
    "heart-rate",
  );
  assert.equal(legacy.placements[0]?.moduleId, "power");
});

test("an untouched legacy dashboard stays empty and invalid selection cannot load", async () => {
  const empty = migratePersonalDashboards(emptyDashboardSnapshot());
  assert.deepEqual(empty, { revision: 0, activeId: null, defaultDashboard: null, items: [] });
  assert.throws(
    () => parsePersonalDashboards({ ...empty, activeId: "missing" }),
    /unavailable/,
  );
});

test("last used and newly created dashboards never silently become a launch default", async () => {
  let current = migratePersonalDashboards(emptyDashboardSnapshot()); let nextId = 0;
  const open = () => new PersonalDashboardService({ load: async () => current, save: async (next, expected) => {
    if (current.revision !== expected) throw new RevisionConflictError(); current = parsePersonalDashboards(next);
  } }, { next: () => `named-${++nextId}` });
  const service = open(); const first = await service.create("First", 0); const second = await service.create("Second", current.revision);
  assert.equal(current.activeId, second.id); assert.equal(current.defaultDashboard, null);
  await service.setDefault({ kind: "personal", id: first.id }, current.revision);
  await service.select(second.id, current.revision);
  assert.deepEqual((await open().list()).defaultDashboard, { kind: "personal", id: first.id });
  assert.equal(current.activeId, second.id);
  await service.setDefault(null, current.revision); assert.equal((await open().list()).defaultDashboard, null);
});

test("legacy named layouts migrate without losing data or promoting last-used selection to default", () => {
  const layout = { ...emptyDashboardSnapshot(), revision: 1, placements: addDashboardModule([], "power") };
  const legacy = { revision: 7, activeId: "existing", items: [{ id: "existing", title: "Existing", layout }] };
  const before = JSON.stringify(legacy); const restored = parsePersonalDashboards(legacy);
  assert.equal(restored.defaultDashboard, null); assert.equal(restored.revision, 7);
  assert.deepEqual(restored.items[0]!.layout, layout); assert.equal(JSON.stringify(legacy), before);
  assert.throws(() => parsePersonalDashboards({ ...restored, defaultDashboard: { kind: "personal", id: "missing" } }));
});

test("installed defaults validate existence through deferred catalogue and preserve independent layouts", async () => {
  let current = migratePersonalDashboards(emptyDashboardSnapshot()); let reads = 0;
  const digest = "a".repeat(64);
  const service = new PersonalDashboardService({ load: async () => current, save: async (next, expected) => {
    if (expected !== current.revision) throw new RevisionConflictError(); current = parsePersonalDashboards(next);
  } }, { next: () => "personal" }, async () => { reads++; return { revision: 0, activeDigest: null, installs: [installedFixture(digest)] }; });
  assert.equal(reads, 0);
  await service.setDefault({ kind: "recipe", digest }, 0); assert.equal(reads, 1);
  assert.deepEqual(current.defaultDashboard, { kind: "recipe", digest }); assert.deepEqual(current.items, []);
  await assert.rejects(() => service.setDefault(null, 0), RevisionConflictError);
  await assert.rejects(() => service.setDefault({ kind: "recipe", digest: "b".repeat(64) }, current.revision), /unavailable/);
  assert.throws(() => parsePersonalDashboards({ ...current, defaultDashboard: { kind: "recipe", digest: "bad" } }));
});

test("a new tab visit resolves only an explicit default, never last-used or installed active metadata", () => {
  const collection: PersonalDashboardCollection = { revision: 2, activeId: "personal", defaultDashboard: null, items: [{ id: "personal", title: "My layout", layout: emptyDashboardSnapshot() }] };
  const digest = "c".repeat(64);
  const installed: RecipeCollection = { revision: 1, activeDigest: digest, installs: [installedFixture(digest)] };
  assert.equal(personalDashboardLaunch(collection, installed), null);
  assert.deepEqual(personalDashboardLaunch({ ...collection, defaultDashboard: { kind: "personal", id: "personal" } }, installed), { reference: { kind: "personal", id: "personal" }, title: "My layout" });
  assert.deepEqual(personalDashboardLaunch({ ...collection, defaultDashboard: { kind: "recipe", digest } }, installed), { reference: { kind: "recipe", digest }, title: "Installed layout" });
  assert.equal(personalDashboardLaunch({ ...collection, defaultDashboard: { kind: "recipe", digest } }, null), null);
  assert.equal(sameDashboardDefault({ kind: "recipe", digest }, { kind: "personal", id: "personal" }), false);
});

test("persisted legacy collection keeps its original snapshot and layout while explicit default survives restart", async () => {
  const legacy = { revision: 1, activeId: "existing", items: [{ id: "existing", title: "Existing", layout: { ...emptyDashboardSnapshot(), revision: 1, placements: addDashboardModule([], "power") } }] };
  const original = JSON.stringify(legacy);
  const files = new Map([["config.r1.json", original]]);
  const reopen = () => {
    const store = new FileRevisionStore({ list: async () => [...files.keys()], read: async name => {
      const value = files.get(name); if (value === undefined) throw new Error("Missing snapshot"); return value;
    }, writeAtomic: async (name, content) => { if (files.has(name)) throw new Error("Immutable snapshot exists"); files.set(name, content); } }, () => migratePersonalDashboards(emptyDashboardSnapshot()), parsePersonalDashboards);
    return new PersonalDashboardService({ load: () => store.load(), save: (next, expected) => store.save(next, expected) }, { next: () => "unused" });
  };
  assert.equal((await reopen().list()).defaultDashboard, null);
  await reopen().setDefault({ kind: "personal", id: "existing" }, 1);
  const restored = await reopen().list();
  assert.deepEqual(restored.defaultDashboard, { kind: "personal", id: "existing" });
  assert.deepEqual(restored.items, legacy.items);
  assert.equal(files.get("config.r1.json"), original); assert.equal(files.size, 2);
});
