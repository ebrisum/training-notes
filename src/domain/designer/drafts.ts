import type {
  ActivityEntry,
  AiClientGrant,
  Capability,
  DesignerSnapshot,
  Draft,
  LayoutOp,
  ModuleRef,
  PermissionLevel,
  Placement,
  SandboxModule,
  ValidationResult,
} from "../../contracts/designer";
import { insertModule, moduleId, applyLayoutOps } from "./layout";
import { DESIGNER_LIMITS, VISUALS } from "./registry";
import { validateRecipe } from "./validator";
import { checkSandboxCode } from "./sandbox";
import { CONTEXT_SCHEMA, DRAFT_SCHEMA, EXCHANGE_PROTOCOL, SIGNATURE_MESSAGES, protocolProblem, verifyExchange } from "./exchange";

const DAY_MS = 86_400_000;

export const isExpired = (draft: Draft, now: string) => Date.parse(draft.expiresAt) <= Date.parse(now);
export const waitingDrafts = (snapshot: DesignerSnapshot, now: string, dashboardId?: string) =>
  snapshot.drafts.filter((draft) => !isExpired(draft, now) && (!dashboardId || draft.dashboardId === dashboardId));

export function pruneExpired(snapshot: DesignerSnapshot, now: string): DesignerSnapshot {
  const drafts = snapshot.drafts.filter((draft) => !isExpired(draft, now));
  return drafts.length === snapshot.drafts.length ? snapshot : { ...snapshot, drafts };
}

export interface ProposeModuleInput {
  readonly dashboardId: string;
  readonly recipe?: unknown;
  readonly sandbox?: SandboxModule;
  readonly placement?: Placement;
  readonly prompt?: string;
  readonly source: string;
  /** Previous draft id when the AI fixes a rejected proposal. */
  readonly fixes?: string;
}

/** propose_module: validates, then lands as a draft (level 0). Never installs. */
export function proposeModule(snapshot: DesignerSnapshot, input: ProposeModuleInput, capabilities: readonly Capability[], now: string, id: string, sandboxEnabled: boolean): { snapshot: DesignerSnapshot; draftId: string | null; validation: ValidationResult } {
  const dashboard = snapshot.dashboards.find((item) => item.id === input.dashboardId);
  if (!dashboard) return { snapshot, draftId: null, validation: { ok: false, code: "PLACEMENT_INVALID", path: "dashboardId", message: `No dashboard ${input.dashboardId}.`, hint: { dashboards: snapshot.dashboards.map((item) => item.id) } } };
  const previous = input.fixes ? snapshot.drafts.find((draft) => draft.id === input.fixes) : undefined;
  const fixAttempts = previous ? previous.fixAttempts + 1 : 0;
  const others = waitingDrafts(snapshot, now, dashboard.id).filter((draft) => draft.id !== previous?.id).length;
  const placement = input.placement ?? (input.recipe as { placement?: Placement } | undefined)?.placement;
  let validation: ValidationResult;
  let module: ModuleRef | undefined;
  if (input.sandbox) {
    if (!sandboxEnabled) validation = { ok: false, code: "SCHEMA_INVALID", path: "sandbox", message: "Experimental (sandbox) modules are switched off on this phone. Propose a recipe instead.", hint: { visuals: VISUALS.filter((v) => !v.comingSoon).map((v) => v.id) } };
    else {
      const check = checkSandboxCode(input.sandbox.code);
      validation = check ?? (others >= DESIGNER_LIMITS.draftsWaiting ? { ok: false, code: "DRAFT_LIMIT_REACHED", path: "", message: `At most ${DESIGNER_LIMITS.draftsWaiting} drafts can wait per dashboard.` } : { ok: true, shape: "distribution" });
      module = { id: moduleId(input.sandbox.title, dashboard.modules.map((m) => m.id)), size: "L", tier: "sandbox", sandbox: { ...input.sandbox, title: input.sandbox.title.slice(0, DESIGNER_LIMITS.titleMax), shareable: false }, origin: "ai", originDetail: input.source };
    }
  } else {
    validation = validateRecipe(input.recipe, { capabilities, modules: dashboard.modules, adding: !placement?.replace, draftsWaiting: others, fixAttempts });
    if (validation.ok) {
      const recipe = input.recipe as ModuleRef["recipe"] & object;
      module = { id: moduleId(recipe.title, dashboard.modules.map((m) => m.id)), size: recipe.visual.size, tier: "recipe", recipe, origin: "ai", originDetail: input.source };
    }
  }
  if (!validation.ok) {
    if (previous) {
      const drafts = snapshot.drafts.map((draft) => draft.id === previous.id ? { ...draft, fixAttempts, validation } : draft);
      return { snapshot: { ...snapshot, drafts }, draftId: previous.id, validation };
    }
    return { snapshot, draftId: null, validation };
  }
  const draft: Draft = {
    id, dashboardId: dashboard.id, kind: "module", source: input.source, ...(input.prompt ? { prompt: input.prompt.slice(0, 500) } : {}),
    module, ...(placement ? { placement } : {}), validation, fixAttempts, receivedAt: now, expiresAt: new Date(Date.parse(now) + DESIGNER_LIMITS.draftExpiryDays * DAY_MS).toISOString(),
  };
  const drafts = [...snapshot.drafts.filter((item) => item.id !== previous?.id), draft];
  return { snapshot: { ...snapshot, drafts }, draftId: id, validation };
}

/** propose_layout: reorder / resize / remove, as a draft. */
export function proposeLayout(snapshot: DesignerSnapshot, dashboardId: string, ops: readonly LayoutOp[], source: string, now: string, id: string): { snapshot: DesignerSnapshot; draftId: string | null; validation: ValidationResult } {
  const dashboard = snapshot.dashboards.find((item) => item.id === dashboardId);
  if (!dashboard) return { snapshot, draftId: null, validation: { ok: false, code: "PLACEMENT_INVALID", path: "dashboardId", message: `No dashboard ${dashboardId}.` } };
  try { applyLayoutOps(dashboard.modules, ops); }
  catch (error) { return { snapshot, draftId: null, validation: { ok: false, code: "PLACEMENT_INVALID", path: "ops", message: (error as Error).message, hint: { moduleIds: dashboard.modules.map((m) => m.id) } } }; }
  if (waitingDrafts(snapshot, now, dashboardId).length >= DESIGNER_LIMITS.draftsWaiting)
    return { snapshot, draftId: null, validation: { ok: false, code: "DRAFT_LIMIT_REACHED", path: "", message: `At most ${DESIGNER_LIMITS.draftsWaiting} drafts can wait per dashboard.` } };
  const validation: ValidationResult = { ok: true, shape: "value" };
  const draft: Draft = { id, dashboardId, kind: "layout", source, layoutDiff: ops, validation, fixAttempts: 0, receivedAt: now, expiresAt: new Date(Date.parse(now) + DESIGNER_LIMITS.draftExpiryDays * DAY_MS).toISOString() };
  return { snapshot: { ...snapshot, drafts: [...snapshot.drafts, draft] }, draftId: id, validation };
}

function withoutPlacement(recipe: NonNullable<ModuleRef["recipe"]>): NonNullable<ModuleRef["recipe"]> {
  const { placement: _placement, ...rest } = recipe;
  return rest;
}

/** The user tapped "Add to dashboard". The only path from draft to live. */
export function approveDraft(snapshot: DesignerSnapshot, draftId: string, now: string): DesignerSnapshot {
  const draft = snapshot.drafts.find((item) => item.id === draftId);
  if (!draft) throw new Error("This draft is no longer waiting.");
  if (isExpired(draft, now)) throw new Error("This draft has expired.");
  if (!draft.validation.ok) throw new Error("This draft did not pass the checks.");
  const dashboard = snapshot.dashboards.find((item) => item.id === draft.dashboardId);
  if (!dashboard) throw new Error("The dashboard for this draft was removed.");
  // The placement is used once, here; the installed recipe does not keep it.
  const installed = draft.module?.recipe?.placement ? { ...draft.module, recipe: withoutPlacement(draft.module.recipe) } : draft.module;
  const modules = draft.kind === "layout" ? applyLayoutOps(dashboard.modules, draft.layoutDiff ?? []) : insertModule(dashboard.modules, { ...installed!, id: moduleId(installed!.id, dashboard.modules.map((m) => m.id)) }, draft.placement);
  const next = { ...dashboard, modules, version: dashboard.version + 1, updatedAt: now };
  return {
    ...snapshot,
    dashboards: snapshot.dashboards.map((item) => item.id === dashboard.id ? next : item),
    history: { ...snapshot.history, [dashboard.id]: [...(snapshot.history[dashboard.id] ?? []), dashboard].slice(-20) },
    drafts: snapshot.drafts.filter((item) => item.id !== draftId),
  };
}

export const discardDraft = (snapshot: DesignerSnapshot, draftId: string): DesignerSnapshot => ({ ...snapshot, drafts: snapshot.drafts.filter((item) => item.id !== draftId) });

/** Permission level a tool needs (SPEC §10). */
export const TOOL_LEVELS: Readonly<Record<string, PermissionLevel>> = {
  get_capabilities: 0, list_dashboards: 0, describe_module: 0, propose_module: 0, propose_layout: 0,
  preview_stats: 1, query_sessions: 2, get_stream: 2,
};

export type PermissionDecision = "allowed" | "ask";
export function permissionFor(tool: string, client: string, grants: readonly AiClientGrant[]): PermissionDecision {
  const level = TOOL_LEVELS[tool] ?? 2;
  if (level === 0) return "allowed";
  const grant = grants.find((item) => item.client === client);
  if (level === 1 && grant?.level === 1) return "allowed";
  return "ask";
}

export function grantAlways(snapshot: DesignerSnapshot, client: string): DesignerSnapshot {
  return { ...snapshot, grants: [...snapshot.grants.filter((item) => item.client !== client), { client, level: 1 }] };
}
/** Revoking an AI removes standing permissions, not installed modules. */
export const revokeClient = (snapshot: DesignerSnapshot, client: string): DesignerSnapshot => ({ ...snapshot, grants: snapshot.grants.filter((item) => item.client !== client) });

export function logActivity(snapshot: DesignerSnapshot, entry: ActivityEntry): DesignerSnapshot {
  return { ...snapshot, activity: [...snapshot.activity, entry].slice(-200) };
}

/** Tool descriptions state the rules the model must follow. */
export const TOOL_RULES = "You cannot set colours, fonts or styling: the app decides how modules look. Placement is relative (after / before / replace a module id). Everything you propose lands as a draft the user reviews; nothing installs without the user tapping Add.";

/** get_capabilities payload: metrics, visual registry, calculations, size rules. Never values. */
export function capabilitiesPayload(capabilities: readonly Capability[]) {
  return {
    capabilities,
    visuals: VISUALS.map(({ id, accepts, sizes, maxSeries, requires, comingSoon }) => ({ id, accepts, sizes, maxSeries, requires: requires ?? [], available: !comingSoon })),
    calculations: ["sum", "mean", "time_weighted_mean", "median", "min", "max", "count", "percentile", "rolling_mean", "change_vs_previous", "ratio", "decoupling", "time_in_range", "time_in_zones", "distribution", "best_effort", "latest"],
    sizeRules: { phoneColumns: 2, tabletColumns: 4, sizes: { S: "1×1", W: "2×1", T: "1×2", L: "2×2", XL: "4×2 (L on phone)" }, limits: DESIGNER_LIMITS },
    rules: TOOL_RULES,
  };
}

/** list_dashboards payload: id, name, scope, modules (id, title, size, visual) — no values. */
export function dashboardsPayload(snapshot: DesignerSnapshot) {
  return snapshot.dashboards.map((dashboard) => ({
    id: dashboard.id, name: dashboard.name, scope: dashboard.scope,
    modules: dashboard.modules.map((module) => ({ id: module.id, title: module.recipe?.title ?? module.sandbox?.title ?? module.id, size: module.size, visual: module.recipe?.visual.type ?? "sandbox", ...(module.recipe ? { recipe: module.recipe } : {}) })),
  }));
}

/** The schema-only context file the phone shares with the desktop MCP companion. */
export function aiContextFile(snapshot: DesignerSnapshot, capabilities: readonly Capability[], now: string, appVersion = "unknown") {
  const drafts = waitingDrafts(snapshot, now).map((draft) => ({
    id: draft.id, dashboardId: draft.dashboardId, kind: draft.kind, title: draft.module?.recipe?.title ?? draft.module?.sandbox?.title ?? "Layout change",
    source: draft.source, expiresAt: draft.expiresAt, fixAttempts: draft.fixAttempts, ...(draft.pendingRequest ? { pendingRequest: draft.pendingRequest.tool } : {}),
  }));
  // What happened to earlier proposals on the phone (installed, discarded, refused with a code). No values.
  const activity = snapshot.activity.slice(-20).map(({ at, client, tool, outcome, detail }) => ({ at, client, tool, outcome, ...(detail ? { detail } : {}) }));
  return { schema: CONTEXT_SCHEMA, protocol: EXCHANGE_PROTOCOL, app: { version: appVersion, designerSchema: snapshot.schemaVersion }, exportedAt: now, ...capabilitiesPayload(capabilities), dashboards: dashboardsPayload(snapshot), drafts, activity, outbox: snapshot.outbox };
}

export type DraftFile =
  | { readonly kind: "module"; readonly id?: string; readonly input: ProposeModuleInput }
  | { readonly kind: "layout"; readonly id?: string; readonly dashboardId: string; readonly ops: readonly LayoutOp[]; readonly source: string }
  | { readonly kind: "request"; readonly draftId: string; readonly tool: "preview_stats"; readonly reason: string; readonly source: string };

/** Draft files written by the desktop MCP companion into the synced drafts/ folder. */
export function parseDraftFile(text: string): DraftFile {
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(text) as Record<string, unknown>; } catch { throw new Error("This is not a draft file (invalid JSON)."); }
  if (!raw || typeof raw !== "object" || raw.schema !== DRAFT_SCHEMA) throw new Error(`Unknown draft format. Expected ${DRAFT_SCHEMA}.`);
  const source = typeof raw.source === "string" && raw.source.trim() ? raw.source.trim().slice(0, 40) : "your AI";
  const dashboardId = typeof raw.dashboardId === "string" ? raw.dashboardId : "";
  // The companion names each draft so the AI can refer to it later (fixes, preview_stats).
  const id = typeof raw.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(raw.id) ? raw.id : undefined;
  if (raw.kind === "layout") {
    if (!Array.isArray(raw.ops)) throw new Error("A layout draft needs ops.");
    return { kind: "layout", ...(id ? { id } : {}), dashboardId, ops: raw.ops as LayoutOp[], source };
  }
  if (raw.kind === "request") {
    if (raw.tool !== "preview_stats" || typeof raw.draftId !== "string") throw new Error("Unsupported request.");
    return { kind: "request", draftId: raw.draftId, tool: "preview_stats", reason: typeof raw.reason === "string" ? raw.reason.slice(0, 300) : "Aggregate numbers for this draft.", source };
  }
  return {
    kind: "module",
    ...(id ? { id } : {}),
    input: {
      dashboardId, source, recipe: raw.recipe, ...(raw.sandbox ? { sandbox: raw.sandbox as SandboxModule } : {}),
      ...(raw.placement ? { placement: raw.placement as Placement } : {}), ...(typeof raw.prompt === "string" ? { prompt: raw.prompt } : {}),
      ...(typeof raw.fixes === "string" ? { fixes: raw.fixes } : {}),
    },
  };
}

export interface OpenedDraftFile {
  readonly file: DraftFile;
  /** The companion's id for this file; imported once only. */
  readonly fileId: string;
  readonly companion: string;
}

/**
 * Everything the phone checks before a draft file is even parsed for content:
 * pairing, exchange protocol, signature, age. Content is then validated as before.
 */
export function openDraftFile(text: string, pairingKey: string | null, now: string): OpenedDraftFile {
  if (text.length > 256 * 1024) throw new Error("This draft file is too large.");
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(text) as Record<string, unknown>; } catch { throw new Error("This is not a draft file (invalid JSON)."); }
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.schema !== DRAFT_SCHEMA) throw new Error(`Unknown draft format. Expected ${DRAFT_SCHEMA}.`);
  const protocol = protocolProblem(raw.protocol, "phone");
  if (protocol) throw new Error(protocol);
  if (!pairingKey) throw new Error("Pair this phone with your desktop companion first (AI connection › Pair with computer).");
  const check = verifyExchange(raw, pairingKey);
  if (check !== "valid") throw new Error(SIGNATURE_MESSAGES[check]);
  const fileId = typeof raw.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(raw.id) ? raw.id : null;
  if (!fileId) throw new Error("This draft file has no id.");
  const created = typeof raw.createdAt === "string" ? Date.parse(raw.createdAt) : NaN;
  const age = Date.parse(now) - created;
  if (!Number.isFinite(created) || age > DESIGNER_LIMITS.draftExpiryDays * DAY_MS) throw new Error("This draft file is too old. Ask your AI to propose it again.");
  if (age < -DAY_MS) throw new Error("This draft file is dated in the future. Check the clock on your computer.");
  return { file: parseDraftFile(text), fileId, companion: typeof raw.companion === "string" ? raw.companion.slice(0, 20) : "unknown" };
}
