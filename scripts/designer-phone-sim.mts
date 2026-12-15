/**
 * Phone simulator for testing the designer MCP companion without a phone.
 *
 * Plays the phone's side of the file exchange on the sample journal: writes the schema-only
 * context file, imports draft files exactly like AI connection → Import draft file (same parser,
 * same validator), lets you approve or discard drafts, answers preview_stats as if the user tapped
 * "Allow once", and prints what each dashboard would show. Everything stays in --folder.
 *
 * Like the phone, it makes a pairing key on init (kept in <dir>/.phone/, which a real phone keeps
 * to itself), signs the context file and refuses unsigned or tampered drafts.
 *
 *   node --import tsx scripts/designer-phone-sim.mts init  --folder <dir>
 *   node --import tsx scripts/designer-phone-sim.mts sync  --folder <dir> [--allow-stats] [--approve <id|all>] [--discard <id>]
 *   node --import tsx scripts/designer-phone-sim.mts show  --folder <dir> [--dashboard <id>]
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { argv, stderr, stdout } from "node:process";
import type { DesignerSnapshot, ModuleRef } from "../src/contracts/designer.ts";
import { deriveCapabilities } from "../src/domain/designer/capabilities.ts";
import { formatPairingKey, pairingKeyId, signExchange } from "../src/domain/designer/exchange.ts";
import { aiContextFile, approveDraft, discardDraft, logActivity, openDraftFile, proposeLayout, proposeModule, waitingDrafts } from "../src/domain/designer/drafts.ts";
import { previewStats, runModule } from "../src/domain/designer/engine.ts";
import { sampleSessions, sampleSnapshot } from "../src/domain/designer/sample.ts";
import { parseDesignerSnapshot } from "../src/domain/designer/snapshot.ts";

const [command = "", ...rest] = argv.slice(2);
const option = (name: string) => { const index = rest.indexOf(name); return index >= 0 ? rest[index + 1] : undefined; };
const flag = (name: string) => rest.includes(name);
const folder = option("--folder");
if (!folder || !["init", "sync", "show"].includes(command)) {
  stderr.write("Usage: designer-phone-sim.mts <init|sync|show> --folder <dir> [--allow-stats] [--approve <id|all>] [--discard <id>] [--dashboard <id>] [--today YYYY-MM-DD]\n");
  process.exit(2);
}

const today = option("--today") ?? new Date().toISOString().slice(0, 10);
const now = () => new Date().toISOString();
const statePath = join(folder, ".phone", "state.json");
const sessions = sampleSessions(today);

const devicePath = join(folder, ".phone", "device.json");
type Device = { key: string; imported: string[] };
function loadDevice(): Device {
  if (!existsSync(devicePath)) throw new Error("No simulated phone yet. Run init first.");
  return JSON.parse(readFileSync(devicePath, "utf8")) as Device;
}
const saveDevice = (device: Device) => writeFileSync(devicePath, JSON.stringify(device, null, 2));

function loadState(): DesignerSnapshot {
  if (!existsSync(statePath)) throw new Error("No simulated phone yet. Run init first.");
  return parseDesignerSnapshot(JSON.parse(readFileSync(statePath, "utf8")));
}
function saveState(state: DesignerSnapshot) {
  mkdirSync(join(folder!, ".phone"), { recursive: true });
  writeFileSync(statePath, JSON.stringify({ ...state, revision: state.revision + 1 }, null, 2));
  // "Share metric list": the only thing the desktop ever sees.
  const capabilities = deriveCapabilities(sessions, state.metricSettings);
  writeFileSync(join(folder!, "training-notes-ai-context.json"), JSON.stringify(signExchange(aiContextFile(state, capabilities, now(), "phone-sim"), loadDevice().key), null, 2));
}
const capabilitiesOf = (state: DesignerSnapshot) => deriveCapabilities(sessions, state.metricSettings);
const titleOf = (module?: ModuleRef) => module?.recipe?.title ?? module?.sandbox?.title ?? "Layout change";
const log: string[] = [];

if (command === "init") {
  mkdirSync(join(folder, ".phone"), { recursive: true });
  const key = formatPairingKey(randomBytes(20));
  saveDevice({ key, imported: [] });
  saveState(sampleSnapshot(now()));
  log.push(`Pairing key ${key} (fingerprint ${pairingKeyId(key)}). Give it to the companion: npm run mcp:designer -- pair --folder ${folder}  (or TRAININGNOTES_PAIRING_KEY for scripts).`);
  mkdirSync(join(folder, "drafts"), { recursive: true });
  log.push(`Sample phone ready: ${sessions.length} sample sessions up to ${today}. Context written to ${join(folder, "training-notes-ai-context.json")}.`);
}

if (command === "sync") {
  let state = loadState();
  const device = loadDevice();
  const capabilities = capabilitiesOf(state);
  const inbox = join(folder, "drafts");
  const done = join(inbox, "imported");
  mkdirSync(done, { recursive: true });
  for (const name of existsSync(inbox) ? readdirSync(inbox).filter((file) => file.endsWith(".json")).sort() : []) {
    const at = now();
    try {
      const opened = openDraftFile(readFileSync(join(inbox, name), "utf8"), device.key, at);
      if (device.imported.includes(opened.fileId)) throw new Error("This draft file was imported before.");
      device.imported = [...device.imported, opened.fileId].slice(-500);
      const file = opened.file;
      if (file.kind === "request") {
        const draft = state.drafts.find((item) => item.id === file.draftId);
        if (!draft) log.push(`✗ ${name}: preview_stats for a draft that is not waiting (${file.draftId}).`);
        else {
          state = logActivity({ ...state, drafts: state.drafts.map((item) => item.id === draft.id ? { ...item, pendingRequest: { tool: "preview_stats", reason: file.reason } } : item) }, { at, client: file.source, tool: "preview_stats", level: 1, outcome: "asked" });
          log.push(`? ${file.source} asks for aggregate numbers on “${titleOf(draft.module)}”: ${file.reason}`);
        }
      } else {
        const id = file.id && !state.drafts.some((item) => item.id === file.id) ? file.id : `d_${Date.now().toString(36)}`;
        const result = file.kind === "layout" ? proposeLayout(state, file.dashboardId, file.ops, file.source, at, id) : proposeModule(state, file.input, capabilities, at, id, state.preferences.sandboxEnabled);
        const source = file.kind === "layout" ? file.source : file.input.source;
        state = logActivity(result.snapshot, { at, client: source, tool: file.kind === "layout" ? "propose_layout" : "propose_module", level: 0, outcome: result.validation.ok ? "draft" : "denied", detail: result.validation.ok ? "Landed as a draft" : `${result.validation.code}: ${result.validation.message}` });
        log.push(result.validation.ok ? `+ Draft ${result.draftId}: “${titleOf(result.snapshot.drafts.find((d) => d.id === result.draftId)?.module)}” on ${file.kind === "layout" ? file.dashboardId : file.input.dashboardId}` : `✗ ${name} refused on the phone: ${result.validation.code} at ${result.validation.path}: ${result.validation.message}`);
      }
    } catch (error) {
      log.push(`✗ ${name}: ${(error as Error).message}`);
    }
    renameSync(join(inbox, name), join(done, name));
  }
  if (flag("--allow-stats")) {
    for (const draft of state.drafts.filter((item) => item.pendingRequest)) {
      const dashboard = state.dashboards.find((item) => item.id === draft.dashboardId);
      const values = draft.module && dashboard ? previewStats(runModule({ module: draft.module, scope: dashboard.scope, capabilities, sessions, today })) : [];
      const at = now();
      state = logActivity({
        ...state,
        drafts: state.drafts.map((item) => item.id === draft.id ? { ...item, pendingRequest: undefined } : item),
        outbox: [...state.outbox, { draftId: draft.id, tool: "preview_stats" as const, at, values: values.slice(0, 24) }].slice(-50),
      }, { at, client: draft.source, tool: "preview_stats", level: 1, outcome: "allowed", detail: `${values.length} aggregate numbers · once` });
      log.push(`✓ Allowed once: ${values.length} aggregate numbers for “${titleOf(draft.module)}”.`);
    }
  }
  const approve = option("--approve");
  for (const draft of waitingDrafts(state, now()).filter((item) => approve === "all" || item.id === approve)) {
    const at = now();
    state = logActivity(approveDraft(state, draft.id, at), { at, client: draft.source, tool: draft.kind === "layout" ? "propose_layout" : "propose_module", level: 0, outcome: "allowed", detail: `Added to dashboard: ${titleOf(draft.module)}` });
    log.push(`✓ Added “${titleOf(draft.module)}” to ${draft.dashboardId}.`);
  }
  const discard = option("--discard");
  if (discard) {
    const draft = state.drafts.find((item) => item.id === discard);
    if (draft) {
      state = logActivity(discardDraft(state, discard), { at: now(), client: draft.source, tool: "propose_module", level: 0, outcome: "denied", detail: "Draft discarded by the user" });
      log.push(`– Discarded “${titleOf(draft.module)}”.`);
    }
  }
  saveDevice(device);
  saveState(state);
  const waiting = waitingDrafts(state, now());
  log.push(`${waiting.length} draft(s) waiting${waiting.length ? `: ${waiting.map((d) => `${d.id} “${titleOf(d.module)}”${d.pendingRequest ? " (asks for numbers)" : ""}`).join(", ")}` : ""}. Context re-shared.`);
}

if (command === "show") {
  const state = loadState();
  const capabilities = capabilitiesOf(state);
  const wanted = option("--dashboard");
  for (const dashboard of state.dashboards.filter((item) => !wanted || item.id === wanted)) {
    log.push(`\n${dashboard.name} (${dashboard.id}) · v${dashboard.version} · ${dashboard.scope.sport ?? "all sports"} · ${dashboard.scope.range}`);
    for (const module of dashboard.modules) {
      const state = runModule({ module, scope: dashboard.scope, capabilities, sessions, today });
      const head = state.kind !== "ready" ? state.message : state.data.shape === "value" ? `${state.data.value ?? "–"} ${state.data.unit ?? ""}` : state.data.shape === "period_series" ? `avg ${state.data.headline ?? "–"} ${state.data.unit ?? ""} · ${state.data.series[0]!.map((p) => p.value ?? "gap").join(" ")}` : state.data.shape;
      log.push(`  [${module.size}] ${titleOf(module)}${module.origin === "ai" ? " (AI-made)" : ""} — ${module.recipe?.visual.type ?? "sandbox"} — ${state.kind}: ${head}${state.kind === "ready" && state.caveat ? ` | ${state.caveat}` : ""}`);
    }
  }
  const waiting = waitingDrafts(state, now());
  if (waiting.length) log.push(`\nDrafts waiting: ${waiting.map((d) => `${d.id} “${titleOf(d.module)}”`).join(", ")}`);
}

stdout.write(`${log.join("\n")}\n`);
