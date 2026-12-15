import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Capability, DesignerDevice, DesignerSnapshot, EngineSession, ModuleRef, Recipe, ValidationCode } from "../src/contracts/designer";
import type { PersonalDashboardCollection } from "../src/contracts/personalDashboards";
import {
  aiContextFile, approveDraft, emptyDesignerDevice, checkSandboxCode, deriveCapabilities, deriveShape, emptyDesignerSnapshot, grantAlways, importLayout, exportLayout,
  migrateToDesigner, packModules, parseDesignerSnapshot, parseDraftFile, permissionFor, proposeLayout, proposeModule, revokeClient, runModule,
  SANDBOX_CSP, STARTER_TEMPLATES, templateFit, validateRecipe, insertModule, moveTo, resize, snapSize, canAdd, sampleSessions, sampleSnapshot, previewStats,
} from "../src/domain/designer";
import { designerTokens } from "../src/design-system/designerTokenValues";
import { DesignerService } from "../src/application/DesignerService";

const TODAY = "2026-12-15";
const NOW = "2026-12-15T10:00:00.000Z";

function session(date: string, values: Partial<Record<string, number | null>>, extra: Partial<EngineSession> = {}): EngineSession {
  return {
    id: `s-${date}-${Math.random().toString(36).slice(2, 6)}`, sport: "bike", localDate: date, startedAt: `${date}T07:00:00Z`, durationSeconds: 3600,
    environment: "indoor", tags: [], notes: "", hasTrack: false,
    values: { power: null, heart_rate: null, duration: 1, distance: null, cadence: null, speed: null, ...values }, ...extra,
  };
}

const sessions: EngineSession[] = [
  session("2026-12-01", { power: 200, heart_rate: 140 }),
  session("2026-12-08", { power: 210, heart_rate: 138 }),
];
const capabilities: Capability[] = deriveCapabilities(sessions, [{ metric: "heart_rate", zones: [120, 135, 150, 165] }]);

const recipe = (patch: Partial<Recipe> = {}): Recipe => ({
  schema: "module.recipe/1", title: "Power", data: { metric: "power" }, measure: { fn: "time_weighted_mean" },
  group: { by: "month", range: "P180D" }, visual: { type: "line", size: "L" }, empty: "gap", ...patch,
});
const mod = (id: string, size: ModuleRef["size"], r?: Recipe): ModuleRef => ({ id, size, tier: "recipe", origin: "user", recipe: r ?? recipe({ visual: { type: size === "S" ? "stat" : "line", size } as Recipe["visual"] }) });

test("designer tokens match the handoff tokens.json exactly", () => {
  const file = JSON.parse(readFileSync(new URL("../docs/dashboard-designer/tokens.json", import.meta.url), "utf8")) as Record<string, unknown>;
  assert.deepEqual(JSON.parse(JSON.stringify(designerTokens)), file);
});

test("validator: a valid recipe passes and reports its shape", () => {
  const result = validateRecipe(recipe(), { capabilities });
  assert.deepEqual(result, { ok: true, shape: "period_series" });
});

test("validator: one failing recipe per error code, first error wins, payload is {ok, code, path, message}", () => {
  const modules = [mod("a", "XL"), mod("b", "XL")];
  const cases: [ValidationCode, unknown, Parameters<typeof validateRecipe>[1]?][] = [
    ["SCHEMA_UNKNOWN_VERSION", { ...recipe(), schema: "module.recipe/9" }],
    ["UNKNOWN_KEY", { ...recipe(), sparkle: true }],
    ["METRIC_NOT_FOUND", recipe({ data: { metric: "running_power" } })],
    ["METRIC_TYPE_MISMATCH", recipe({ data: { metric: "power", metric2: "tags" } })],
    ["CALC_NOT_ALLOWED", recipe({ measure: { fn: "sum" } })],
    ["VISUAL_SHAPE_MISMATCH", recipe({ visual: { type: "scatter", size: "L" } })],
    ["SIZE_NOT_ALLOWED", recipe({ visual: { type: "line", size: "S" } })],
    ["REQUIREMENT_MISSING", recipe({ measure: { fn: "count" }, group: { range: "P90D" }, visual: { type: "goal_ring", size: "S" } })],
    ["TOO_MANY_SERIES", recipe({ data: { metric: "power", metric2: "heart_rate" }, visual: { type: "bars", size: "L" } })],
    ["TITLE_TOO_LONG", recipe({ title: "A title that is far too long for a module" })],
    ["STYLE_KEY_FORBIDDEN", { ...recipe(), visual: { type: "line", size: "L", color: "#ff0000" } }],
    ["PLACEMENT_INVALID", recipe({ placement: { after: "missing" } }), { capabilities, modules: [] }],
    ["DRAFT_LIMIT_REACHED", recipe(), { capabilities, draftsWaiting: 3 }],
    ["FIX_ATTEMPTS_EXCEEDED", recipe(), { capabilities, fixAttempts: 4 }],
    ["LAYOUT_LIMIT", recipe({ visual: { type: "line", size: "XL" } }), { capabilities, modules, adding: true }],
  ];
  for (const [code, input, context] of cases) {
    const result = validateRecipe(input, context ?? { capabilities });
    assert.equal(result.ok, false, code);
    if (!result.ok) {
      assert.equal(result.code, code, `${code}: got ${result.code} (${result.message})`);
      assert.equal(typeof result.path, "string");
      assert.ok(result.message.length > 0);
    }
  }
});

test("validator: scatter on one metric explains itself and hints the allowed visuals", () => {
  const result = validateRecipe(recipe({ group: { by: "session", range: "P90D" }, visual: { type: "scatter", size: "L" } }), { capabilities });
  assert.equal(result.ok, false);
  if (!result.ok) { assert.equal(result.code, "VISUAL_SHAPE_MISMATCH"); assert.match(result.message, /two metrics/); assert.ok(result.hint?.allowedVisuals); }
});

test("shape derivation follows SPEC: value, period series, distribution, pair per session, categorical", () => {
  assert.equal(deriveShape(recipe({ group: { range: "P90D" } }), capabilities), "value");
  assert.equal(deriveShape(recipe(), capabilities), "period_series");
  assert.equal(deriveShape(recipe({ data: { metric: "heart_rate" }, measure: { fn: "time_in_zones" }, group: { range: "P90D" } }), capabilities), "distribution");
  assert.equal(deriveShape(recipe({ data: { metric: "power", metric2: "heart_rate" }, group: { by: "session" } }), capabilities), "pair_per_session");
  assert.equal(deriveShape(recipe({ data: { metric: "tags" }, measure: { fn: "count" }, group: { range: "P90D" } }), capabilities), "categorical");
});

test("layout: dense packing on a 2-column phone grid; XL renders as L on phone", () => {
  const packed = packModules([mod("a", "S"), mod("b", "L"), mod("c", "S"), mod("d", "XL")], "phone");
  const at = Object.fromEntries(packed.placed.map((p) => [p.id, p]));
  assert.deepEqual([at.a!.col, at.a!.row], [0, 0]);
  assert.deepEqual([at.c!.col, at.c!.row], [1, 0], "S fills the hole next to the first S");
  assert.equal(at.d!.cols, 2);
  assert.equal(at.d!.rows, at.b!.rows, "XL takes L's footprint on phone");
  const tablet = packModules([mod("d", "XL")], "tablet");
  assert.equal(tablet.placed[0]!.cols, 4);
});

test("layout: insert relative, move, resize keeps recipe size in sync, snap, and the 24-module limit", () => {
  let modules = [mod("a", "W"), mod("b", "W")];
  modules = insertModule(modules, mod("c", "S"), { after: "a" });
  assert.deepEqual(modules.map((m) => m.id), ["a", "c", "b"]);
  modules = moveTo(modules, "b", 0);
  assert.deepEqual(modules.map((m) => m.id), ["b", "a", "c"]);
  modules = resize(modules, "a", "L");
  assert.equal(modules.find((m) => m.id === "a")!.recipe!.visual.size, "L");
  assert.equal(snapSize(2, 3, ["W", "L", "XL"], "phone"), "L");
  const full = Array.from({ length: 24 }, (_, index) => mod(`m${index}`, "S"));
  assert.ok(canAdd(full, "S"));
  assert.equal(canAdd(modules, "S"), null);
});

test("engine: Power at 135–145 bpm by month, with a gap month, a partial month and honest caveats", () => {
  const rides: EngineSession[] = [
    session("2026-07-10", { power: 190, heart_rate: 140 }), session("2026-08-12", { power: 195, heart_rate: 141 }),
    session("2026-08-20", { power: 205, heart_rate: 160 }), // outside the band: excluded
    session("2026-10-03", { power: 200, heart_rate: 139 }), session("2026-11-05", { power: 206, heart_rate: 142 }),
    session("2026-12-02", { power: 211, heart_rate: 138 }),
  ];
  const caps = deriveCapabilities(rides);
  const module = mod("p", "L", recipe({ title: "Power at 135–145 bpm", data: { metric: "power", sessions: { sport: "cycling", environment: "indoor" }, where: { metric: "heart_rate", between: [135, 145], minDwell: "PT20M" } } }));
  const state = runModule({ module, scope: { range: "P180D" }, capabilities: caps, sessions: rides, today: TODAY });
  assert.equal(state.kind, "ready");
  if (state.kind !== "ready" || state.data.shape !== "period_series") throw new Error("expected period series");
  const series = state.data.series[0]!;
  const sept = series.find((point) => point.key.startsWith("2026-09"));
  assert.equal(sept?.value, null, "a month without qualifying rides is a gap, never 0");
  assert.equal(series.at(-1)!.partial, true);
  assert.equal(series.find((point) => point.key.startsWith("2026-08"))!.value, 195);
  assert.match(state.caveat, /September: no qualifying rides/);
  assert.match(state.caveat, /partial/);
  assert.match(state.caveat, /session averages/);
  assert.match(state.caveat, /5 of 6 rides in range/);
});

test("engine: no sessions gives the no-data state; a missing metric gives device missing", () => {
  const empty = runModule({ module: mod("p", "L"), scope: { range: "P90D" }, capabilities, sessions: [], today: TODAY });
  assert.equal(empty.kind, "no_data");
  const missing = runModule({ module: mod("r", "L", recipe({ data: { metric: "running_power" } })), scope: { range: "P90D" }, capabilities, sessions, today: TODAY });
  assert.equal(missing.kind, "device_missing");
});

test("templates: fit text and layout share/import round trip carry no data", () => {
  const cycling = STARTER_TEMPLATES.find((t) => t.id === "cycling_endurance")!;
  assert.ok(templateFit(cycling.modules, capabilities).text.length > 0);
  const run = STARTER_TEMPLATES.find((t) => t.id === "run_base")!;
  assert.ok(templateFit(run.modules, capabilities).missing.length > 0, "running power is not available here");
  const file = exportLayout({ id: "x", name: "Mine", scope: { range: "P90D" }, modules: run.modules, pinnedInJournal: false, version: 1, updatedAt: NOW }, false);
  assert.ok(!JSON.stringify(file).includes("sessions\":["));
  const report = importLayout(JSON.stringify(file), capabilities, false);
  assert.equal(report.modules.length, run.modules.length);
  assert.ok(report.needs.length >= 1);
  assert.match(report.summary, /fill in from your data/);
  assert.throws(() => importLayout(JSON.stringify({ ...file, sessions: [] }), capabilities, false), /carry no data/);
});

test("drafts: AI proposals land as drafts, never install, and need a user tap", () => {
  const base: DesignerSnapshot = { ...emptyDesignerSnapshot(), dashboards: [{ id: "d", name: "Bike", scope: { range: "P90D" }, modules: [mod("a", "W")], pinnedInJournal: false, version: 1, updatedAt: NOW }] };
  const proposed = proposeModule(base, { dashboardId: "d", recipe: recipe({ placement: { after: "a" } }), source: "Claude desktop" }, capabilities, NOW, "draft1", false);
  assert.equal(proposed.validation.ok, true);
  assert.equal(proposed.snapshot.dashboards[0]!.modules.length, 1, "proposing does not install");
  const approved = approveDraft(proposed.snapshot, "draft1", NOW);
  assert.equal(approved.dashboards[0]!.modules.length, 2);
  assert.equal(approved.dashboards[0]!.version, 2);
  assert.equal(approved.history.d!.length, 1);
  assert.equal(approved.drafts.length, 0);
  const rejected = proposeModule(base, { dashboardId: "d", recipe: { ...recipe(), visual: { type: "line", size: "L", font: "Comic" } }, source: "x" }, capabilities, NOW, "draft2", false);
  assert.equal(rejected.draftId, null);
  assert.equal(rejected.validation.ok ? null : rejected.validation.code, "STYLE_KEY_FORBIDDEN");
  const sandbox = proposeModule(base, { dashboardId: "d", sandbox: { title: "x", code: "function render(){return ''}", dataset: "", shareable: false }, source: "x" }, capabilities, NOW, "draft3", false);
  assert.equal(sandbox.validation.ok, false, "sandbox is off by default");
  const layout = proposeLayout(base, "d", [{ op: "remove", id: "nope" } as never], "x", NOW, "draft4");
  assert.equal(layout.validation.ok, false);
  assert.throws(() => approveDraft(proposed.snapshot, "draft1", "2027-01-01T00:00:00.000Z"), /expired/);
});

test("permissions: level 0 always, level 1 asks until 'Always', level 2 always asks, revoke removes grants", () => {
  let snapshot = emptyDesignerSnapshot();
  assert.equal(permissionFor("propose_module", "Claude", snapshot.grants), "allowed");
  assert.equal(permissionFor("preview_stats", "Claude", snapshot.grants), "ask");
  snapshot = grantAlways(snapshot, "Claude");
  assert.equal(permissionFor("preview_stats", "Claude", snapshot.grants), "allowed");
  assert.equal(permissionFor("query_sessions", "Claude", snapshot.grants), "ask");
  snapshot = revokeClient(snapshot, "Claude");
  assert.equal(permissionFor("preview_stats", "Claude", snapshot.grants), "ask");
  const context = aiContextFile(snapshot, capabilities, NOW);
  assert.equal(context.schema, "trainingnotes.ai-context/1");
  assert.ok(!JSON.stringify(context).includes("2026-12-01"), "the context file is schema only, no session values");
  assert.equal(parseDraftFile(JSON.stringify({ schema: "trainingnotes.draft/1", kind: "module", dashboardId: "d", recipe: recipe() })).kind, "module");
  assert.throws(() => parseDraftFile("{}"), /Unknown draft format/);
});

test("sandbox: static checks reject network, storage and navigation; CSP denies everything by default", () => {
  assert.equal(checkSandboxCode("function render(data, theme, box) { return '<svg/>'; }"), null);
  for (const bad of ["fetch('x')", "new XMLHttpRequest()", "localStorage.x", "eval('1')", "window.location = 'x'", "import('x')"])
    assert.notEqual(checkSandboxCode(`function render() { ${bad}; return ''; }`), null, bad);
  assert.notEqual(checkSandboxCode("const x = 1;"), null, "render() is required");
  assert.match(SANDBOX_CSP, /^default-src 'none'/);
  assert.match(SANDBOX_CSP, /connect-src 'none'/);
});

test("migration: x/y personal dashboards become ordered modules with size keys", () => {
  const placement = (id: string, moduleId: string, x: number, y: number, size: "small" | "medium" | "wide" | "large") => ({ id, moduleId, moduleVersion: 1, x, y, size });
  const old = {
    revision: 3, activeId: "p1", defaultDashboard: null,
    items: [{ id: "p1", title: "Bike", layout: { schemaVersion: 1, revision: 1, context: null, placements: [placement("b", "heart-rate", 0, 2, "wide"), placement("a", "power", 0, 0, "large"), placement("c", "power-heart-rate", 1, 4, "small")] } }],
  } as unknown as PersonalDashboardCollection;
  const snapshot = migrateToDesigner(old, NOW);
  const dashboard = snapshot.dashboards[0]!;
  assert.deepEqual(dashboard.modules.map((m) => m.id), ["a", "b", "c"]);
  assert.deepEqual(dashboard.modules.map((m) => m.size), ["L", "W", "W"]);
  assert.equal(dashboard.pinnedInJournal, true);
  assert.ok(!JSON.stringify(dashboard).includes("\"x\":"));
  assert.deepEqual(parseDesignerSnapshot(JSON.parse(JSON.stringify(snapshot))).dashboards[0]!.modules.length, 3);
});

test("an AI module installed with a placement is not shown as broken, and keeps no placement", () => {
  const base: DesignerSnapshot = { ...emptyDesignerSnapshot(), dashboards: [{ id: "d", name: "Bike", scope: { range: "P90D" }, modules: [mod("a", "W")], pinnedInJournal: false, version: 1, updatedAt: NOW }] };
  const proposed = proposeModule(base, { dashboardId: "d", recipe: recipe({ placement: { after: "a" } }), source: "Claude" }, capabilities, NOW, "file-id-1", false);
  assert.equal(proposed.draftId, "file-id-1", "the companion's draft id is kept");
  const installed = approveDraft(proposed.snapshot, "file-id-1", NOW).dashboards[0]!.modules[1]!;
  assert.equal(installed.recipe!.placement, undefined);
  const state = runModule({ module: { ...installed, recipe: { ...installed.recipe!, placement: { after: "gone" } } }, scope: { range: "P180D" }, capabilities, sessions, today: TODAY });
  assert.notEqual(state.kind, "broken", "placement is not re-checked on an installed module");
});

test("draft files keep the companion's id; the context file reports drafts and activity, never values", () => {
  const file = parseDraftFile(JSON.stringify({ schema: "trainingnotes.draft/1", id: "abc-123", kind: "module", dashboardId: "d", recipe: recipe() }));
  assert.equal(file.kind === "module" ? file.id : null, "abc-123");
  assert.ok(!("id" in parseDraftFile(JSON.stringify({ schema: "trainingnotes.draft/1", id: "../evil", kind: "module", dashboardId: "d" }))), "unsafe ids are dropped");
  const snapshot = sampleSnapshot(NOW);
  const context = aiContextFile(snapshot, deriveCapabilities(sampleSessions(TODAY), snapshot.metricSettings), NOW);
  assert.deepEqual(context.drafts, []);
  assert.ok(Array.isArray(context.activity));
  assert.ok(!JSON.stringify(context).includes("sample-2026"), "no session ids or values");
});

test("sample journal: deterministic, six months, a real September gap, power and heart-rate zones", () => {
  const a = sampleSessions(TODAY);
  assert.deepEqual(a, sampleSessions(TODAY));
  assert.ok(a.length > 150);
  assert.ok(!a.some((s) => s.localDate >= "2026-09-08" && s.localDate < "2026-09-22"), "two-week break");
  assert.deepEqual(new Set(a.map((s) => s.sport)), new Set(["bike", "run", "swim", "strength"]));
  const caps = deriveCapabilities(a, sampleSnapshot(NOW).metricSettings);
  assert.ok(caps.find((c) => c.metric === "power")?.zones?.length);
  assert.ok(caps.some((c) => c.type === "track"));
  const module = mod("p", "L", recipe({ data: { metric: "power", sessions: { sport: "cycling", environment: "indoor" }, where: { metric: "heart_rate", between: [135, 145] } } }));
  const values = previewStats(runModule({ module, scope: { range: "P180D" }, capabilities: caps, sessions: a, today: TODAY })).map((v) => v.value!);
  assert.ok(values.length >= 5 && values.at(-1)! > values[0]!, "fitness improves over the sample");
});

test("designer service: sample mode reads and writes only the sample file and journal", async () => {
  const memory = (initial: DesignerSnapshot) => {
    let current = initial;
    return { load: async () => current, save: async (next: DesignerSnapshot, expected: number) => { assert.equal(current.revision, expected); current = next; }, get: () => current, revisions: async () => [], loadRevision: async () => current };
  };
  const personal = memory(emptyDesignerSnapshot());
  const sample = memory(sampleSnapshot(NOW));
  let device: DesignerDevice = emptyDesignerDevice();
  const service = new DesignerService(personal, sample, { load: async () => device, save: async (next) => { device = next; } }, { list: async () => [] }, { now: () => NOW } as never, () => TODAY, (n) => new Uint8Array(n), "test");
  assert.equal((await service.sessions()).length, 0);
  await service.setMode("sample");
  assert.ok((await service.sessions()).length > 150);
  const loaded = await service.load();
  await service.save({ ...loaded, dashboards: [] });
  assert.equal(sample.get().dashboards.length, 0);
  assert.equal(personal.get().revision, 0, "the personal file is untouched");
  await service.setMode("personal");
  assert.equal((await service.load()).dashboards.length, 0);
});
