import type { ActivityEntry, AiAccess, AiClientGrant } from "../contracts/designer";

/** SPEC §9/§10: pairing code, connect links and what an AI may see. */

/** No 0/O, 1/I: codes are read off a phone and typed on a computer. */
export const PAIRING_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const PAIRING_CODE_LENGTH = 6;
export const PAIRING_TTL_MS = 10 * 60 * 1000;

/** Placeholder package name (SPEC §10): replace before shipping. */
export const MCP_PACKAGE = "@training-notes/mcp";
export const MCP_SERVER_NAME = "training-notes";
export const CONNECT_URL = "https://trainingnotes.app/connect";

export interface PairingCode {
  readonly code: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

/** Builds a code from random bytes (the caller supplies them, so this stays pure). */
export function makePairingCode(bytes: Uint8Array, now: string): PairingCode {
  if (bytes.length < PAIRING_CODE_LENGTH) throw new Error(`A pairing code needs ${PAIRING_CODE_LENGTH} random bytes.`);
  // 256 is a multiple of 32, so modulo keeps every character equally likely.
  let code = "";
  for (let i = 0; i < PAIRING_CODE_LENGTH; i += 1) code += PAIRING_ALPHABET[bytes[i]! % PAIRING_ALPHABET.length];
  return { code, createdAt: now, expiresAt: new Date(Date.parse(now) + PAIRING_TTL_MS).toISOString() };
}

/** "abc def" / "ABC-DEF" → "ABCDEF"; null when it can't be a code. */
export function normalizePairingCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, "");
  if (code.length !== PAIRING_CODE_LENGTH) return null;
  for (const ch of code) if (!PAIRING_ALPHABET.includes(ch)) return null;
  return code;
}

export const formatPairingCode = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`;
export const pairingExpired = (pairing: PairingCode, now: string) => Date.parse(now) >= Date.parse(pairing.expiresAt);
export const pairingSecondsLeft = (pairing: PairingCode, now: string) => Math.max(0, Math.ceil((Date.parse(pairing.expiresAt) - Date.parse(now)) / 1000));

export const connectLink = (code: string, app?: AiAppId) => `${CONNECT_URL}?code=${encodeURIComponent(code)}${app ? `&app=${app}` : ""}`;
export const claudeCodeCommand = () => `claude mcp add ${MCP_SERVER_NAME} -- npx -y ${MCP_PACKAGE}`;
export const mcpServerConfig = () => ({ mcpServers: { [MCP_SERVER_NAME]: { command: "npx", args: ["-y", MCP_PACKAGE] } } });
export const mcpConfigText = () => JSON.stringify(mcpServerConfig(), null, 2);

export type AiAppId = "claude-desktop" | "claude-code" | "cursor" | "chatgpt" | "other";
export interface AiApp {
  readonly id: AiAppId;
  readonly name: string;
  readonly action: "link" | "command" | "config";
  readonly actionLabel: string;
  readonly note?: string;
}
export const AI_APPS: readonly AiApp[] = [
  { id: "claude-desktop", name: "Claude Desktop", action: "link", actionLabel: "Send link" },
  { id: "claude-code", name: "Claude Code", action: "command", actionLabel: "Copy command" },
  { id: "cursor", name: "Cursor · VS Code", action: "link", actionLabel: "Send link" },
  { id: "chatgpt", name: "ChatGPT", action: "link", actionLabel: "Set up", note: "Beta · needs online relay" },
  { id: "other", name: "Other MCP app", action: "config", actionLabel: "Copy config" },
];

/** What the share sheet carries for an app (no clipboard module: Share is the copy). */
export function aiAppShareText(app: AiApp, code: string): string {
  if (app.action === "command") return claudeCodeCommand();
  if (app.action === "config") return mcpConfigText();
  return connectLink(code, app.id);
}

// ---- What an AI may see --------------------------------------------------------------------

export const DEFAULT_AI_ACCESS: AiAccess = { totals: "ask", sessions: "ask", notes: "never" };
export const ACCESS_LABELS: Record<string, string> = { ask: "Ask each time", always: "Always for this app", never: "Never" };

export function parseAiAccess(raw: unknown): AiAccess {
  const value = typeof raw === "object" && raw !== null ? raw as Record<string, unknown> : {};
  const pick = <T extends string>(found: unknown, allowed: readonly T[], fallback: T): T => (allowed as readonly unknown[]).includes(found) ? found as T : fallback;
  return {
    totals: pick(value.totals, ["ask", "always", "never"] as const, DEFAULT_AI_ACCESS.totals),
    sessions: pick(value.sessions, ["ask", "never"] as const, DEFAULT_AI_ACCESS.sessions),
    notes: pick(value.notes, ["ask", "never"] as const, DEFAULT_AI_ACCESS.notes),
  };
}

/** Disconnect all: standing "always" goes back to asking. */
export const accessAfterDisconnect = (access: AiAccess): AiAccess => ({ ...access, totals: access.totals === "always" ? "ask" : access.totals });

// ---- Status ---------------------------------------------------------------------------------

export interface ConnectionStatus {
  readonly connected: boolean;
  readonly app: string | null;
  readonly lastRequestAt: string | null;
  readonly requestsToday: number;
  readonly level: "Schema only" | "Aggregates";
}

const sameDay = (a: string, b: string) => {
  const x = new Date(a); const y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
};

export function activityToday(activity: readonly ActivityEntry[], now: string): ActivityEntry[] {
  return activity.filter((entry) => sameDay(entry.at, now)).reverse();
}

export function connectionStatus(activity: readonly ActivityEntry[], grants: readonly AiClientGrant[], access: AiAccess, paired: boolean, now: string): ConnectionStatus {
  const last = activity.length ? activity[activity.length - 1]! : null;
  const app = last?.client ?? grants[0]?.client ?? null;
  const aggregates = access.totals === "always" || grants.some((grant) => grant.level >= 1);
  return { connected: paired || app !== null, app, lastRequestAt: last?.at ?? null, requestsToday: activityToday(activity, now).length, level: aggregates ? "Aggregates" : "Schema only" };
}
