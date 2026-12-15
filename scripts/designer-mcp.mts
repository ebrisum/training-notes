/**
 * Dashboard designer MCP companion (desktop). SPEC §8, architecture option (a).
 *
 * The phone shares a schema-only context file (trainingnotes.ai-context/1: metric list, visuals,
 * dashboards and recipes, never session values) into a folder the desktop can read. This stdio MCP
 * server exposes the level-0 tools on that file and writes proposals as trainingnotes.draft/1 files
 * into <folder>/drafts/. The phone imports them, validates again, and shows them as drafts. Nothing
 * is ever installed from here.
 *
 *   node --import tsx scripts/designer-mcp.mts pair --folder "<synced folder>"     (once: paste the phone's pairing key)
 *   node --import tsx scripts/designer-mcp.mts --folder "<synced folder>" [--source "Claude desktop"]
 *
 * Pairing: the key is stored in ~/.training-notes/designer-companion.json (mode 600), never in the
 * synced folder. Every draft file is signed with it; a context file that is not signed with it is
 * refused. TRAININGNOTES_PAIRING_KEY overrides the stored key (for scripted tests).
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { argv, stderr, stdin, stdout } from "node:process";
import type { Capability, LayoutOp } from "../src/contracts/designer.ts";
import { TOOL_LEVELS, TOOL_RULES } from "../src/domain/designer/drafts.ts";
import { validateRecipe } from "../src/domain/designer/validator.ts";
import { CONTEXT_SCHEMA, DRAFT_SCHEMA, EXCHANGE_PROTOCOL, normalizePairingKey, pairingKeyId, protocolProblem, signExchange, verifyExchange } from "../src/domain/designer/exchange.ts";

/** Companion release. Shown to the phone in every draft file. */
const COMPANION_VERSION = "0.3.0";

const PROTOCOL = "2025-11-25";
const MAX_LINE = 128 * 1024;

function arg(name: string): string | undefined {
  const index = argv.indexOf(name);
  return index > 0 ? argv[index + 1] : undefined;
}
const folderArg = arg("--folder");
const source = (arg("--source") ?? "Claude desktop").slice(0, 40);
if (!folderArg) {
  stderr.write("Usage: node --import tsx scripts/designer-mcp.mts [pair] --folder <synced folder> [--source <name>]\n");
  process.exit(2);
}
const folder: string = resolve(folderArg);

// ---- Pairing ------------------------------------------------------------------------------
const configPath = join(homedir(), ".training-notes", "designer-companion.json");
function storedKeys(): Record<string, string> {
  try { return (JSON.parse(readFileSync(configPath, "utf8")) as { pairings?: Record<string, string> }).pairings ?? {}; } catch { return {}; }
}
function pairingKey(): string | null {
  const fromEnv = process.env.TRAININGNOTES_PAIRING_KEY;
  if (fromEnv) return normalizePairingKey(fromEnv);
  return storedKeys()[folder] ?? null;
}
if (argv[2] === "pair") {
  stderr.write("Paste the pairing key from the phone (AI connection › Pair with computer) and press Enter:\n");
  const reader = createInterface({ input: stdin });
  reader.once("line", (line) => {
    reader.close();
    const key = normalizePairingKey(line);
    if (!key) { stderr.write("That is not a pairing key. It looks like TNP-XXXX-XXXX-… (32 letters and digits).\n"); process.exit(1); }
    mkdirSync(join(homedir(), ".training-notes"), { recursive: true, mode: 0o700 });
    writeFileSync(configPath, JSON.stringify({ pairings: { ...storedKeys(), [folder]: key } }, null, 2), { mode: 0o600 });
    chmodSync(configPath, 0o600);
    stderr.write(`Paired. Key fingerprint ${pairingKeyId(key)} — the phone shows the same fingerprint. Stored in ${configPath} for ${folder}.\n`);
    process.exit(0);
  });
}
const NOT_PAIRED = "This companion is not paired with your phone. On the phone: Dashboards › AI connection › Pair with computer. Then run: npm run mcp:designer -- pair --folder <this folder>";

interface Context {
  readonly schema: string;
  readonly protocol?: number;
  readonly app?: { readonly version: string; readonly designerSchema: number };
  readonly exportedAt: string;
  readonly capabilities: readonly Capability[];
  readonly visuals: unknown;
  readonly calculations: unknown;
  readonly sizeRules: unknown;
  readonly rules: string;
  readonly drafts?: readonly { id: string; dashboardId: string; title: string; fixAttempts: number; pendingRequest?: string }[];
  readonly activity?: readonly { at: string; client: string; tool: string; outcome: string; detail?: string }[];
  readonly outbox?: readonly { draftId: string; tool: string; at: string; values: readonly { label: string; value: number | null }[] }[];
  readonly dashboards: readonly { id: string; name: string; scope: unknown; modules: readonly { id: string; title: string; size: string; visual: string; recipe?: unknown }[] }[];
}

function context(): Context {
  const key = pairingKey();
  if (!key) throw new Error(NOT_PAIRED);
  const path = join(folder!, "training-notes-ai-context.json");
  let raw: Context & Record<string, unknown>;
  try { raw = JSON.parse(readFileSync(path, "utf8")) as Context & Record<string, unknown>; }
  catch { throw new Error(`No context file at ${path}. On the phone: Dashboards › AI connection › Share metric list, and save it into this folder.`); }
  if (raw.schema !== CONTEXT_SCHEMA) throw new Error(`Unknown context file. Expected ${CONTEXT_SCHEMA}.`);
  const protocol = protocolProblem(raw.protocol, "companion");
  if (protocol) throw new Error(protocol);
  const check = verifyExchange(raw, key);
  if (check === "other_key") throw new Error("The context file was signed by a phone with a different pairing key. Pair again: npm run mcp:designer -- pair --folder <this folder>");
  if (check !== "valid") throw new Error(`The context file is ${check === "unsigned" ? "not signed" : "changed after the phone signed it"}. Share the metric list again from the phone.`);
  return raw;
}

function writeDraft(body: Record<string, unknown>): string {
  const key = pairingKey();
  if (!key) throw new Error(NOT_PAIRED);
  const id = randomUUID();
  const dir = join(folder!, "drafts");
  mkdirSync(dir, { recursive: true });
  const file = signExchange({ schema: DRAFT_SCHEMA, protocol: EXCHANGE_PROTOCOL, companion: COMPANION_VERSION, id, source, createdAt: new Date().toISOString(), ...body }, key);
  writeFileSync(join(dir, `${id}.json`), JSON.stringify(file, null, 2));
  return id;
}

/** When this companion last asked the phone for numbers on a draft (pending or already imported). */
function latestRequest(draftId: string): string | null {
  let latest: string | null = null;
  for (const dir of [join(folder!, "drafts"), join(folder!, "drafts", "imported")]) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).filter((file) => file.endsWith(".json"))) {
      try {
        const raw = JSON.parse(readFileSync(join(dir, name), "utf8")) as { kind?: string; draftId?: string; createdAt?: string };
        if (raw.kind === "request" && raw.draftId === draftId && raw.createdAt && (!latest || raw.createdAt > latest)) latest = raw.createdAt;
      } catch { /* not a draft file */ }
    }
  }
  return latest;
}

const object = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
const TOOLS = [
  { name: "get_capabilities", description: "Metrics this phone can provide (types, units, zones, aggregation), visuals with accepted shapes and sizes, calculations, size rules and limits. Call first.", inputSchema: object({}) },
  { name: "list_dashboards", description: "Dashboards with their scope and modules (id, title, size, visual, recipe). No values.", inputSchema: object({}) },
  { name: "describe_module", description: "The recipe of one module.", inputSchema: object({ dashboardId: { type: "string" }, moduleId: { type: "string" } }, ["dashboardId", "moduleId"]) },
  { name: "propose_module", description: `Propose a module recipe (module.recipe/1). It is validated now and again on the phone, then waits as a draft until the user taps Add. ${TOOL_RULES}`, inputSchema: object({ dashboardId: { type: "string" }, recipe: { type: "object" }, prompt: { type: "string", description: "What the user asked, quoted on the review screen." }, fixes: { type: "string", description: "Draft id this proposal fixes." } }, ["dashboardId", "recipe"]) },
  { name: "propose_layout", description: "Propose reorder/resize/remove operations as a draft. ops: [{op:'move',id,toIndex}|{op:'resize',id,size}|{op:'remove',id}].", inputSchema: object({ dashboardId: { type: "string" }, ops: { type: "array", items: { type: "object" } } }, ["dashboardId", "ops"]) },
  { name: "preview_stats", description: "Level 1: ask the user to share up to 24 aggregate numbers for a draft. The phone asks the user; the answer arrives in the next context file (outbox).", inputSchema: object({ draftId: { type: "string" }, reason: { type: "string" } }, ["draftId", "reason"]) },
  { name: "query_sessions", description: "Level 2: per-session values. Not available from the desktop companion; the user must approve on the phone each time.", inputSchema: object({}) },
  { name: "get_stream", description: "Level 2: second-by-second streams. Not available from the desktop companion.", inputSchema: object({}) },
] as const;

type Result = { readonly data: unknown; readonly isError?: boolean };
const ok = (data: unknown): Result => ({ data });
const fail = (data: unknown): Result => ({ data, isError: true });

function call(name: string, input: Record<string, unknown>): Result {
  if ((TOOL_LEVELS[name] ?? 2) === 2) return fail({ ok: false, code: "PERMISSION_REQUIRED", message: "This tool needs the user's approval on the phone for every call and is not offered by the desktop companion. Use preview_stats for aggregates." });
  const ctx = context();
  const dashboard = (id: unknown) => {
    const found = ctx.dashboards.find((item) => item.id === id);
    if (!found) throw Object.assign(new Error(`No dashboard ${String(id)}.`), { hint: { dashboards: ctx.dashboards.map((item) => item.id) } });
    return found;
  };
  switch (name) {
    case "get_capabilities": return ok({ app: ctx.app, companion: COMPANION_VERSION, protocol: EXCHANGE_PROTOCOL, capabilities: ctx.capabilities, visuals: ctx.visuals, calculations: ctx.calculations, sizeRules: ctx.sizeRules, rules: ctx.rules, exportedAt: ctx.exportedAt });
    case "list_dashboards": return ok({
      dashboards: ctx.dashboards.map(({ id, name: title, scope, modules }) => ({ id, name: title, scope, modules: modules.map(({ id: moduleId, title: moduleTitle, size, visual }) => ({ id: moduleId, title: moduleTitle, size, visual })) })),
      draftsWaiting: ctx.drafts ?? [],
      recentActivity: ctx.activity ?? [],
      note: `As of the phone's last export (${ctx.exportedAt}). Drafts you wrote since then are not in this list until the phone imports them.`,
    });
    case "describe_module": {
      const module = dashboard(input.dashboardId).modules.find((item) => item.id === input.moduleId);
      return module ? ok(module) : fail({ ok: false, code: "PLACEMENT_INVALID", path: "moduleId", message: `No module ${String(input.moduleId)}.` });
    }
    case "propose_module": {
      const target = dashboard(input.dashboardId);
      const validation = validateRecipe(input.recipe, { capabilities: ctx.capabilities, modules: target.modules.map((module) => ({ id: module.id, size: module.size as never, tier: "recipe", origin: "user" })), adding: true });
      if (!validation.ok) return fail(validation);
      const draftId = writeDraft({ kind: "module", dashboardId: target.id, recipe: input.recipe, ...(typeof input.prompt === "string" ? { prompt: input.prompt } : {}), ...(typeof input.fixes === "string" ? { fixes: input.fixes } : {}) });
      return ok({ ok: true, draftId, status: "draft", message: "Waiting on the phone for the user to review. It is not installed." });
    }
    case "propose_layout": {
      const target = dashboard(input.dashboardId);
      const ops = (Array.isArray(input.ops) ? input.ops : []) as LayoutOp[];
      const unknown = ops.find((op) => !target.modules.some((module) => module.id === (op as { id?: string }).id));
      if (!ops.length || unknown) return fail({ ok: false, code: "PLACEMENT_INVALID", path: "ops", message: "Every op needs an existing module id.", hint: { moduleIds: target.modules.map((module) => module.id) } });
      return ok({ ok: true, draftId: writeDraft({ kind: "layout", dashboardId: target.id, ops }), status: "draft" });
    }
    case "preview_stats": {
      const draftId = String(input.draftId ?? "");
      if (!ctx.drafts?.some((draft) => draft.id === draftId) && !ctx.outbox?.some((entry) => entry.draftId === draftId))
        return fail({ ok: false, code: "PLACEMENT_INVALID", path: "draftId", message: `No draft ${draftId} is waiting on the phone (as of ${ctx.exportedAt}).`, hint: { drafts: (ctx.drafts ?? []).map((draft) => draft.id) } });
      const asked = latestRequest(draftId);
      const answer = [...(ctx.outbox ?? [])].reverse().find((entry) => entry.draftId === draftId && entry.tool === "preview_stats");
      if (answer && (!asked || answer.at >= asked)) return ok({ ok: true, status: "answered", answeredAt: answer.at, values: answer.values });
      if (asked) return ok({ ok: true, status: "waiting", askedAt: asked, message: "Already asked; the user has not answered on the phone yet (or the phone has not shared a new context file)." });
      return ok({ ok: true, requestId: writeDraft({ kind: "request", tool: "preview_stats", draftId, reason: String(input.reason ?? "").slice(0, 300) }), status: "asked", message: "The phone will ask the user. If they allow it, call preview_stats again after the phone shares a new context file." });
    }
    default: return fail({ ok: false, code: "UNKNOWN_TOOL", message: `Unknown tool ${name}.` });
  }
}

const send = (message: unknown) => stdout.write(`${JSON.stringify(message)}\n`);
const lines = argv[2] === "pair" ? null : createInterface({ input: stdin, crlfDelay: Infinity });
lines?.on("line", (line) => {
  if (!line.trim()) return;
  if (line.length > MAX_LINE) { send({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Message too large" } }); return; }
  let message: { id?: string | number; method?: string; params?: Record<string, unknown> };
  try { message = JSON.parse(line) as typeof message; } catch { send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); return; }
  const { id, method, params } = message;
  if (id === undefined) return; // notifications
  const result = (value: unknown) => send({ jsonrpc: "2.0", id, result: value });
  switch (method) {
    case "initialize": return result({ protocolVersion: PROTOCOL, capabilities: { tools: { listChanged: false } }, serverInfo: { name: "training-notes-designer", version: COMPANION_VERSION } });
    case "ping": return result({});
    case "tools/list": return result({ tools: TOOLS });
    case "tools/call": {
      const name = String(params?.name ?? "");
      let output: Result;
      try { output = call(name, (params?.arguments ?? {}) as Record<string, unknown>); }
      catch (error) { output = fail({ ok: false, code: (error as Error).message === NOT_PAIRED ? "NOT_PAIRED" : "CONTEXT_ERROR", message: (error as Error).message, ...((error as { hint?: unknown }).hint ? { hint: (error as { hint?: unknown }).hint } : {}) }); }
      return result({ content: [{ type: "text", text: JSON.stringify(output.data) }], ...(output.data && typeof output.data === "object" && !Array.isArray(output.data) ? { structuredContent: output.data } : {}), isError: output.isError ?? false });
    }
    default: send({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
  }
});
