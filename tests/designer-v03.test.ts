import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FileStore } from "../src/contracts";
import { RevisionConflictError } from "../src/contracts";
import type { DesignerDashboard, DesignerDevice, DesignerSnapshot, ModuleRef, Recipe } from "../src/contracts/designer";
import {
  aiContextFile, approveDraft, canonicalJson, deriveCapabilities, DESIGNER_SCHEMA_VERSION, describeVersionChange, emptyDesignerDevice, EXCHANGE_PROTOCOL,
  formatPairingKey, hex, hmacSha256, MIGRATIONS, mergeModules, normalizePairingKey, openDraftFile, pairingKeyId, parseDesignerDevice, parseDesignerSnapshot,
  proposeModule, restoreVersion, sampleProposalFile, sampleSessions, sampleSnapshot, saveDashboardEdit, sha256, signExchange, summarizeVersionChange, utf8, verifyExchange,
} from "../src/domain/designer";
import { DesignerService } from "../src/application/DesignerService";
import { FileRevisionStore } from "../src/infrastructure/FileRevisionStore";

const NOW = "2026-12-15T10:00:00.000Z";
const TODAY = "2026-12-15";
const KEY = formatPairingKey(new Uint8Array(20).map((_, i) => i * 13));

const recipe = (title: string, extra: Partial<Recipe> = {}): Recipe => ({ schema: "module.recipe/1", title, data: { metric: "sessions" }, measure: { fn: "count" }, group: { by: "week" }, visual: { type: "bars", size: "W" }, ...extra } as Recipe);
const mod = (id: string, size: ModuleRef["size"] = "W"): ModuleRef => ({ id, size, tier: "recipe", recipe: recipe(id, { visual: { type: "bars", size: size === "S" ? "W" : size } as Recipe["visual"] }), origin: "user" });
const draftFile = (body: Record<string, unknown> = {}) => ({ schema: "trainingnotes.draft/1", protocol: EXCHANGE_PROTOCOL, companion: "0.3.0", id: "f1", source: "Claude desktop", createdAt: NOW, kind: "module", dashboardId: "sample-bike", recipe: recipe("Ride count"), ...body });

// ---- #4 signed drafts --------------------------------------------------------------------

test("sha256 and hmac match node:crypto, including multi-block, unicode and long keys", () => {
  for (const text of ["", "abc", "a".repeat(55), "a".repeat(56), "a".repeat(64), "a".repeat(1000), "fietsen 🚴 één"]) {
    assert.equal(hex(sha256(utf8(text))), createHash("sha256").update(text, "utf8").digest("hex"));
    for (const key of ["k", "k".repeat(64), "k".repeat(100), KEY]) assert.equal(hex(hmacSha256(utf8(key), utf8(text))), createHmac("sha256", key).update(text, "utf8").digest("hex"));
  }
});

test("pairing keys: 160 bits, readable alphabet, typed back in any form", () => {
  const key = formatPairingKey(randomBytes(20));
  assert.match(key, /^TNP(-[A-HJ-NP-Z2-9]{4}){8}$/);
  assert.equal(normalizePairingKey(key.toLowerCase().replace(/-/g, " ")), key);
  assert.equal(normalizePairingKey("TNP-0000-1111"), null);
  assert.equal(pairingKeyId(key).length, 8);
  assert.notEqual(pairingKeyId(key), pairingKeyId(formatPairingKey(randomBytes(20))));
});

test("canonical JSON ignores key order and whitespace, so both sides sign the same bytes", () => {
  assert.equal(canonicalJson({ b: 1, a: [1, { d: null, c: "é" }], u: undefined }), canonicalJson(JSON.parse('{ "a": [1, {"c": "é", "d": null}], "b": 1 }')));
  const signed = signExchange({ z: 1, a: { y: 2, x: 3 } }, KEY);
  assert.equal(verifyExchange(JSON.parse(JSON.stringify(signed, null, 2)), KEY), "valid", "pretty-printing does not break the signature");
});

test("the phone refuses unsigned, foreign, tampered, old and future drafts, and needs pairing", () => {
  const good = JSON.stringify(signExchange(draftFile(), KEY));
  const opened = openDraftFile(good, KEY, NOW);
  assert.equal(opened.fileId, "f1");
  assert.equal(opened.companion, "0.3.0");
  assert.equal(opened.file.kind, "module");
  assert.throws(() => openDraftFile(good, null, NOW), /Pair this phone/);
  assert.throws(() => openDraftFile(JSON.stringify(draftFile()), KEY, NOW), /not signed/);
  assert.throws(() => openDraftFile(JSON.stringify(signExchange(draftFile(), formatPairingKey(randomBytes(20)))), KEY, NOW), /different pairing key/);
  const tampered = JSON.parse(good) as Record<string, unknown>;
  (tampered.recipe as { title: string }).title = "Something else";
  assert.throws(() => openDraftFile(JSON.stringify(tampered), KEY, NOW), /changed after/);
  // Moving the signature to another file does not help either.
  assert.throws(() => openDraftFile(JSON.stringify({ ...draftFile({ id: "f2" }), sig: (JSON.parse(good) as { sig: unknown }).sig }), KEY, NOW), /changed after/);
  assert.throws(() => openDraftFile(JSON.stringify(signExchange(draftFile({ createdAt: "2026-11-01T00:00:00Z" }), KEY)), KEY, NOW), /too old/);
  assert.throws(() => openDraftFile(JSON.stringify(signExchange(draftFile({ createdAt: "2026-12-20T00:00:00Z" }), KEY)), KEY, NOW), /future/);
  assert.throws(() => openDraftFile(JSON.stringify(signExchange(draftFile({ id: undefined }), KEY)), KEY, NOW), /no id/);
});

// ---- #5 version checks between phone and companion ---------------------------------------

test("protocol mismatch names the side to update, before any signature or content check", () => {
  assert.throws(() => openDraftFile(JSON.stringify(draftFile({ protocol: undefined })), KEY, NOW), /protocol 1.*Update the desktop companion/);
  assert.throws(() => openDraftFile(JSON.stringify(draftFile({ protocol: EXCHANGE_PROTOCOL + 1 })), KEY, NOW), /Update the Training Notes app/);
});

test("the context file states protocol, app version and designer file version", () => {
  const snapshot = sampleSnapshot(NOW);
  const file = aiContextFile(snapshot, deriveCapabilities(sampleSessions(TODAY), []), NOW, "0.3.0");
  assert.equal(file.protocol, EXCHANGE_PROTOCOL);
  assert.deepEqual(file.app, { version: "0.3.0", designerSchema: DESIGNER_SCHEMA_VERSION });
});

function companion(folder: string, home: string, lines: readonly unknown[], env: Record<string, string> = {}, args: readonly string[] = []) {
  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/designer-mcp.mts", ...args, "--folder", folder], {
    input: lines.map((line) => (typeof line === "string" ? line : JSON.stringify(line))).join("\n") + "\n",
    encoding: "utf8", timeout: 20_000, env: { ...process.env, HOME: home, USERPROFILE: home, TRAININGNOTES_PAIRING_KEY: "", ...env },
  });
  assert.equal(result.status, 0, result.stderr);
  return result;
}
const call = (id: number, name: string, args: Record<string, unknown> = {}) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
const payloads = (stdout: string) => stdout.trim().split("\n").map((line) => JSON.parse((JSON.parse(line) as { result: { content: { text: string }[] } }).result.content[0]!.text) as Record<string, unknown>);

test("contract: phone context → companion → signed draft → phone imports it (real companion process)", () => {
  const folder = mkdtempSync(join(tmpdir(), "tn-exchange-"));
  const home = mkdtempSync(join(tmpdir(), "tn-home-"));
  const snapshot = sampleSnapshot(NOW);
  const capabilities = deriveCapabilities(sampleSessions(TODAY), []);
  const share = (body: Record<string, unknown>) => writeFileSync(join(folder, "training-notes-ai-context.json"), JSON.stringify(body, null, 2));
  share(signExchange(aiContextFile(snapshot, capabilities, NOW, "0.3.0"), KEY));

  // Not paired yet: every tool says how to pair.
  assert.equal(payloads(companion(folder, home, [call(1, "get_capabilities")]).stdout)[0]!.code, "NOT_PAIRED");

  // `pair` stores the key outside the synced folder, readable only by the user.
  const paired = companion(folder, home, [KEY.toLowerCase()], {}, ["pair"]);
  assert.match(paired.stderr, new RegExp(pairingKeyId(KEY)));
  const config = join(home, ".training-notes", "designer-companion.json");
  if (process.platform !== "win32") assert.equal(statSync(config).mode & 0o777, 0o600);
  assert.ok(!readdirSync(folder).some((name) => readFileSync(join(folder, name), "utf8").includes(KEY)), "the key is not written into the synced folder");

  const [caps, proposed] = payloads(companion(folder, home, [call(1, "get_capabilities"), call(2, "propose_module", { dashboardId: "sample-bike", recipe: recipe("Ride count") })]).stdout);
  assert.deepEqual(caps!.app, { version: "0.3.0", designerSchema: DESIGNER_SCHEMA_VERSION });
  assert.equal(caps!.protocol, EXCHANGE_PROTOCOL);
  assert.equal(proposed!.ok, true);
  const text = readFileSync(join(folder, "drafts", `${String(proposed!.draftId)}.json`), "utf8");
  const opened = openDraftFile(text, KEY, new Date().toISOString());
  assert.equal(opened.fileId, proposed!.draftId);
  assert.ok(opened.file.kind === "module");
  const result = proposeModule(snapshot, opened.file.input, capabilities, NOW, opened.fileId, false);
  assert.equal(result.validation.ok, true, "a companion draft passes the phone's validator unchanged");

  // Context from a newer phone, an unsigned context and a context from another phone are refused.
  share(signExchange({ ...aiContextFile(snapshot, capabilities, NOW, "9.0.0"), protocol: EXCHANGE_PROTOCOL + 1 }, KEY));
  assert.match(String(payloads(companion(folder, home, [call(1, "list_dashboards")]).stdout)[0]!.message), /Update the desktop companion/);
  share(aiContextFile(snapshot, capabilities, NOW, "0.3.0"));
  assert.match(String(payloads(companion(folder, home, [call(1, "list_dashboards")]).stdout)[0]!.message), /not signed/);
  share(signExchange(aiContextFile(snapshot, capabilities, NOW, "0.3.0"), formatPairingKey(randomBytes(20))));
  assert.match(String(payloads(companion(folder, home, [call(1, "list_dashboards")]).stdout)[0]!.message), /different pairing key/);
});

// ---- #6 migrations with backup -----------------------------------------------------------

class MemoryFiles implements FileStore {
  readonly files = new Map<string, string>();
  async list() { return [...this.files.keys()]; }
  async read(name: string) { const text = this.files.get(name); if (text === undefined) throw new Error(`missing ${name}`); return text; }
  async writeAtomic(name: string, content: string) { this.files.set(name, content); }
}
const v1File = (revision: number) => {
  const { savedAt: _s, appVersion: _a, ...rest } = { ...sampleSnapshot(NOW), revision };
  return { ...rest, schemaVersion: 1 };
};

test("every older schema has exactly one upgrade step, and each step is tested", () => {
  for (let version = 1; version < DESIGNER_SCHEMA_VERSION; version += 1) assert.ok(MIGRATIONS[version], `missing upgrade from v${version}`);
  const v2 = MIGRATIONS[1]!(v1File(3) as never);
  assert.equal(v2.schemaVersion, 2);
  assert.equal(v2.savedAt, null);
  assert.equal(v2.appVersion, null);
  const parsed = parseDesignerSnapshot(v1File(3));
  assert.equal(parsed.schemaVersion, DESIGNER_SCHEMA_VERSION);
  assert.equal(parsed.dashboards.length, 2, "content survives the upgrade");
});

test("a file from a newer app is refused with a clear message and nothing is written", async () => {
  assert.throws(() => parseDesignerSnapshot({ ...v1File(1), schemaVersion: DESIGNER_SCHEMA_VERSION + 1 }), /newer version of Training Notes.*Update the app; nothing was changed/);
  const files = new MemoryFiles();
  const newer = JSON.stringify({ ...v1File(1), schemaVersion: 99 });
  files.files.set("config.r1.json", newer);
  const store = new FileRevisionStore(files, () => sampleSnapshot(NOW), parseDesignerSnapshot);
  await assert.rejects(store.load(), /newer version/);
  assert.equal(files.files.get("config.r1.json"), newer);
  assert.equal(files.files.size, 1);
});

function serviceOn(files: MemoryFiles) {
  const store = new FileRevisionStore(files, () => sampleSnapshot(NOW), parseDesignerSnapshot);
  let device: DesignerDevice = emptyDesignerDevice();
  let tick = 0;
  const clock = { now: () => new Date(Date.parse(NOW) + (tick += 1000)).toISOString() };
  const port = { load: () => store.load(), save: (next: DesignerSnapshot, revision: number) => store.save(next, revision), revisions: () => store.revisions(), loadRevision: (revision: number) => store.loadRevision(revision) };
  return new DesignerService(port, port, { load: async () => device, save: async (next) => { device = next; } }, { list: async () => [] }, clock as never, () => TODAY, (n) => randomBytes(n), "0.3.0");
}

test("upgrade keeps the old save on disk; any save can be restored without losing drafts", async () => {
  const files = new MemoryFiles();
  const original = JSON.stringify(v1File(1));
  files.files.set("config.r1.json", original);
  const service = serviceOn(files);
  const loaded = await service.load();
  assert.equal(loaded.schemaVersion, DESIGNER_SCHEMA_VERSION);
  const saved = await service.save({ ...loaded, dashboards: loaded.dashboards.slice(0, 1) });
  assert.equal(saved.revision, 2);
  assert.equal(saved.appVersion, "0.3.0");
  assert.equal(files.files.get("config.r1.json"), original, "the pre-upgrade save is untouched");
  assert.equal((JSON.parse(files.files.get("config.r2.json")!) as { schemaVersion: number }).schemaVersion, DESIGNER_SCHEMA_VERSION);

  // A draft arrives after the bad change; restoring save 1 brings the dashboards back and keeps it.
  const withDraft = await service.save({ ...saved, drafts: [{ id: "keep", dashboardId: "sample-bike", kind: "layout", source: "AI", layoutDiff: [], validation: { ok: true, shape: "value" }, fixAttempts: 0, receivedAt: NOW, expiresAt: "2027-01-01T00:00:00Z" }] });
  const saves = await service.saves();
  assert.deepEqual(saves.map((save) => save.revision), [3, 2, 1]);
  assert.equal(saves[2]!.savedAt, null, "pre-upgrade saves have no stamp");
  assert.equal(saves[0]!.dashboards, 1);
  const restored = await service.restore(1);
  assert.equal(restored.revision, withDraft.revision + 1);
  assert.equal(restored.dashboards.length, 2);
  assert.deepEqual(restored.drafts.map((draft) => draft.id), ["keep"]);
  assert.equal((await service.saves()).length, 4, "restoring adds a save; nothing is deleted");
});

test("device file: old mode-only files read as unpaired; pairing makes a key with its fingerprint", async () => {
  assert.deepEqual(parseDesignerDevice({ revision: 4, mode: "sample" }), { revision: 4, mode: "sample", pairing: null, imported: [] });
  const service = serviceOn(new MemoryFiles());
  const pairing = await service.pair();
  assert.equal(normalizePairingKey(pairing.key), pairing.key);
  assert.equal(pairing.keyId, pairingKeyId(pairing.key));
  assert.equal(await service.markImported("a"), true);
  assert.equal(await service.markImported("a"), false, "a copied file cannot be imported twice");
  await service.unpair();
  assert.equal((await service.device()).pairing, null);
});

// ---- #7 concurrent changes ---------------------------------------------------------------

test("merge: changes saved meanwhile are kept; the user's own edits win on conflicts", () => {
  const base = [mod("a"), mod("b"), mod("c")];
  const mine = [mod("c"), { ...mod("a"), size: "L" as const }, mod("b")]; // moved c up, resized a
  const theirs = [mod("a"), mod("b"), mod("new"), { ...mod("c"), size: "L" as const }]; // AI draft approved after b; c resized
  const merged = mergeModules(base, mine, theirs);
  assert.deepEqual(merged.modules.map((m) => `${m.id}:${m.size}`), ["c:L", "a:L", "b:W", "new:W"]);
  assert.ok(merged.notes.some((note) => note.includes("new")));

  const removed = mergeModules(base, [mod("a"), { ...mod("b"), size: "L" as const }, mod("c")], [mod("a")]);
  assert.deepEqual(removed.modules.map((m) => m.id), ["a", "b"], "removed elsewhere, but kept because I changed it");
  const both = mergeModules(base, [{ ...mod("a"), size: "L" as const }, mod("b"), mod("c")], [{ ...mod("a"), size: "T" as const }, mod("b"), mod("c")]);
  assert.equal(both.modules[0]!.size, "L");
  assert.ok(both.notes[0]!.includes("both"));
});

test("an approved draft while the layout is being edited is not lost on Done", () => {
  const start = sampleSnapshot(NOW);
  const base = start.dashboards[0]!;
  // While editing: a draft arrives and is approved (saved by another screen).
  const proposed = proposeModule(start, { dashboardId: base.id, source: "AI", recipe: recipe("Ride count") }, deriveCapabilities(sampleSessions(TODAY), []), NOW, "d1", false);
  const meanwhile = approveDraft(proposed.snapshot, "d1", NOW);
  // The user had reversed the order in their working copy.
  const mine = { modules: [...base.modules].reverse(), scope: base.scope };
  const { snapshot, notes } = saveDashboardEdit(meanwhile, base, mine, NOW);
  const saved = snapshot.dashboards.find((item) => item.id === base.id)!;
  assert.ok(saved.modules.some((m) => m.recipe?.title === "Ride count"), "the approved module survives");
  assert.deepEqual(saved.modules.filter((m) => base.modules.some((b) => b.id === m.id)).map((m) => m.id), mine.modules.map((m) => m.id), "my order is kept");
  assert.equal(saved.version, meanwhile.dashboards.find((item) => item.id === base.id)!.version + 1);
  assert.equal(notes.length, 1);
  // With nothing saved meanwhile it is a plain save with no notes.
  assert.equal(saveDashboardEdit(start, base, mine, NOW).notes.length, 0);
});

test("a revision conflict is a typed error, so the app can retry instead of showing it", async () => {
  const files = new MemoryFiles();
  const store = new FileRevisionStore(files, () => sampleSnapshot(NOW), parseDesignerSnapshot);
  const first = await store.load();
  await store.save({ ...first, revision: 1 }, 0);
  await assert.rejects(store.save({ ...first, revision: 1 }, 0), (error: unknown) => error instanceof RevisionConflictError);
});

// ---- #8 version history ------------------------------------------------------------------

test("version history: describe changes, restore an old version, and undo the restore", () => {
  const start = sampleSnapshot(NOW);
  const v1 = start.dashboards[0]!;
  const v2: DesignerDashboard = { ...v1, modules: [...v1.modules.slice(1), mod("extra")], version: v1.version + 1 };
  const change = describeVersionChange(v1, v2);
  assert.deepEqual(change.added, ["extra"]);
  assert.equal(change.removed.length, 1);
  assert.match(summarizeVersionChange(change), /^added extra · removed /);
  const withHistory: DesignerSnapshot = { ...start, dashboards: [v2, ...start.dashboards.slice(1)], history: { [v1.id]: [v1] } };
  const restored = restoreVersion(withHistory, v1.id, v1.version, NOW);
  const now = restored.dashboards.find((item) => item.id === v1.id)!;
  assert.deepEqual(now.modules.map((m) => m.id), v1.modules.map((m) => m.id));
  assert.equal(now.version, v2.version + 1, "restoring makes a new version");
  assert.deepEqual(restored.history[v1.id]!.map((item) => item.version), [v1.version, v2.version], "the replaced version can be restored back");
  assert.throws(() => restoreVersion(withHistory, v1.id, 999, NOW), /no longer in the history/);
});

test("sample proposal goes through the same signed import and passes validation", () => {
  const snapshot = sampleSnapshot(NOW);
  const opened = openDraftFile(sampleProposalFile(snapshot, KEY, NOW, "s1"), KEY, NOW);
  assert.ok(opened.file.kind === "module");
  const result = proposeModule(snapshot, opened.file.input, deriveCapabilities(sampleSessions(TODAY), []), NOW, opened.fileId, false);
  assert.equal(result.validation.ok, true, JSON.stringify(result.validation));
  const installed = approveDraft(result.snapshot, "s1", NOW);
  const again = openDraftFile(sampleProposalFile(installed, KEY, NOW, "s2"), KEY, NOW);
  assert.ok(again.file.kind === "module" && (again.file.input.recipe as Recipe).title === "Rides per week 2", "a second sample gets a fresh title");
});
