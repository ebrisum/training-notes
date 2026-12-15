import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { accessAfterDisconnect, activityToday, AI_APPS, aiAppShareText, claudeCodeCommand, connectionStatus, connectLink, DEFAULT_AI_ACCESS, formatPairingCode, makePairingCode, mcpServerConfig, normalizePairingCode, PAIRING_ALPHABET, pairingExpired, pairingSecondsLeft, parseAiAccess } from "../src/domain/aiConnection";
import { parseDesignerSnapshot } from "../src/domain/designer";
import { crc32, unzipStore, zipStore } from "../scripts/zip-store.mts";

const NOW = "2026-12-15T10:00:00.000Z";

test("pairing code: 6 characters from the unambiguous alphabet, shown 3+3, valid 10 minutes", () => {
  const pairing = makePairingCode(new Uint8Array([0, 31, 32, 255, 100, 7]), NOW);
  assert.equal(pairing.code.length, 6);
  for (const ch of pairing.code) assert.ok(PAIRING_ALPHABET.includes(ch));
  assert.equal(pairing.code[0], pairing.code[2]); // 0 and 32 map to the same character
  assert.match(formatPairingCode(pairing.code), /^[A-Z2-9]{3} [A-Z2-9]{3}$/);
  assert.equal(pairing.expiresAt, "2026-12-15T10:10:00.000Z");
  assert.equal(pairingSecondsLeft(pairing, "2026-12-15T10:09:00.000Z"), 60);
  assert.equal(pairingExpired(pairing, "2026-12-15T10:09:59.000Z"), false);
  assert.equal(pairingExpired(pairing, "2026-12-15T10:10:00.000Z"), true);
  assert.throws(() => makePairingCode(new Uint8Array(3), NOW));
});

test("pairing code input is normalised and rejects lookalikes", () => {
  assert.equal(normalizePairingCode("abc def"), "ABCDEF");
  assert.equal(normalizePairingCode("ABC-DEF"), "ABCDEF");
  assert.equal(normalizePairingCode("AB0DEF"), null); // 0 is not in the alphabet
  assert.equal(normalizePairingCode("ABCDE"), null);
});

test("add an app: links, command and config", () => {
  assert.equal(connectLink("ABCDEF"), "https://trainingnotes.app/connect?code=ABCDEF");
  assert.equal(claudeCodeCommand(), "claude mcp add training-notes -- npx -y @training-notes/mcp");
  assert.deepEqual(mcpServerConfig().mcpServers["training-notes"], { command: "npx", args: ["-y", "@training-notes/mcp"] });
  const by = (id: string) => AI_APPS.find((app) => app.id === id)!;
  assert.equal(aiAppShareText(by("claude-desktop"), "ABCDEF"), "https://trainingnotes.app/connect?code=ABCDEF&app=claude-desktop");
  assert.equal(aiAppShareText(by("claude-code"), "ABCDEF"), claudeCodeCommand());
  assert.deepEqual(JSON.parse(aiAppShareText(by("other"), "ABCDEF")), mcpServerConfig());
});

test("what an AI may see: defaults, parsing and disconnect", () => {
  assert.deepEqual(parseAiAccess(undefined), DEFAULT_AI_ACCESS);
  assert.deepEqual(parseAiAccess({ totals: "always", sessions: "always", notes: "never" }), { totals: "always", sessions: "ask", notes: "never" });
  assert.deepEqual(accessAfterDisconnect({ totals: "always", sessions: "never", notes: "ask" }), { totals: "ask", sessions: "never", notes: "ask" });
});

test("snapshot keeps aiAccess and cleans bad values", () => {
  const raw = { schemaVersion: 2, revision: 1, dashboards: [], history: {}, drafts: [], metricSettings: [], grants: [], activity: [], preferences: { sandboxEnabled: false, aiAccess: { totals: "always", sessions: "bogus", notes: "never" } } };
  const snapshot = parseDesignerSnapshot(raw);
  assert.deepEqual(snapshot.preferences.aiAccess, { totals: "always", sessions: "ask", notes: "never" });
  const without = parseDesignerSnapshot({ ...raw, preferences: { sandboxEnabled: true } });
  assert.equal(without.preferences.aiAccess, undefined);
});

test("status: app, last request, count today and level", () => {
  const activity = [
    { at: "2026-12-14T20:00:00.000Z", client: "Claude", tool: "list_dashboards", level: 0 as const, outcome: "allowed" as const },
    { at: "2026-12-15T09:00:00.000Z", client: "Claude", tool: "propose_module", level: 0 as const, outcome: "draft" as const },
  ];
  const status = connectionStatus(activity, [], DEFAULT_AI_ACCESS, false, NOW);
  assert.deepEqual(status, { connected: true, app: "Claude", lastRequestAt: "2026-12-15T09:00:00.000Z", requestsToday: 1, level: "Schema only" });
  assert.equal(connectionStatus([], [{ client: "Cursor", level: 1 }], DEFAULT_AI_ACCESS, false, NOW).level, "Aggregates");
  assert.equal(connectionStatus([], [], DEFAULT_AI_ACCESS, false, NOW).connected, false);
  assert.equal(activityToday(activity, NOW)[0]!.tool, "propose_module");
});

test("store-only zip round-trips and has a correct CRC", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const entries = [{ name: "manifest.json", data: new TextEncoder().encode("{}") }, { name: "server/index.mjs", data: new TextEncoder().encode("console.log(1)") }];
  const back = unzipStore(zipStore(entries));
  assert.deepEqual(back.map((entry) => entry.name), ["manifest.json", "server/index.mjs"]);
  assert.equal(new TextDecoder().decode(back[1]!.data), "console.log(1)");
});

test("packaged MCP entry offers drafts by default and not with --schema-only", () => {
  const input = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
  ].map((line) => JSON.stringify(line)).join("\n") + "\n";
  const tools = (flags: string[]) => {
    const run = spawnSync(process.execPath, ["--import", "tsx", "scripts/mcp-entry.mts", ...flags], { input, encoding: "utf8", timeout: 20000 });
    const list = run.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line)).find((message) => message.id === 2);
    return (list.result.tools as { name: string }[]).map((tool) => tool.name);
  };
  assert.ok(tools([]).includes("create_recipe_draft"));
  assert.ok(!tools(["--schema-only"]).includes("create_recipe_draft"));
});
