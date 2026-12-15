import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as contracts from "../src/contracts";
import * as calendar from "../src/contracts/calendarExchange";
import * as domain from "../src/domain/calendarExchange";

const scope = "https://www.googleapis.com/auth/calendar.app.created";
const source = readFileSync(new URL("../src/infrastructure/GoogleCalendarAdapter.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });

function signedIn(scopes: string[], id = "test-account") {
  return { type: "success", data: { scopes, user: { id, email: "athlete@example.invalid" } } };
}

function fixture(initialScopes: string[], additionalResult: ReturnType<typeof signedIn> | { type: "cancelled" } | null) {
  const calls: string[][] = [];
  const imports = new Map<string, unknown>([
    ["react-native", { Platform: { OS: "android" } }],
    ["../contracts", contracts],
    ["../contracts/calendarExchange", calendar],
    ["../domain/calendarExchange", domain],
    ["@react-native-google-signin/google-signin", {
      isSuccessResponse: (result: { type: string }) => result.type === "success",
      GoogleSignin: {
        configure(options: { scopes: string[] }) { assert.deepEqual([...options.scopes], [scope]); },
        async hasPlayServices() { return true; },
        async signIn() { return signedIn(initialScopes); },
        async addScopes(options: { scopes: string[] }) {
          calls.push([...options.scopes]);
          return additionalResult;
        },
      },
    }],
  ]);
  const exports = {} as { GoogleCalendarAdapter: new (zone: string) => calendar.GoogleCalendarPort };
  runInNewContext(outputText, { exports, process: { env: {} }, require: (id: string) => {
    assert.ok(imports.has(id), `Unexpected Calendar adapter dependency ${id}`);
    return imports.get(id);
  } });
  return { adapter: new exports.GoogleCalendarAdapter("UTC"), calls };
}

test("Calendar requests missing consent explicitly after Google sign-in", async () => {
  const { adapter, calls } = fixture([], signedIn([scope]));
  assert.equal((await adapter.connect())?.id, "test-account");
  assert.deepEqual(calls, [[scope]]);
});

test("Calendar skips a second prompt when Google has already granted the scope", async () => {
  const { adapter, calls } = fixture([scope], null);
  assert.equal((await adapter.connect())?.id, "test-account");
  assert.deepEqual(calls, []);
});

test("Calendar rejects declined or absent consent and consent tied to another account", async () => {
  for (const result of [{ type: "cancelled" } as const, signedIn([]), signedIn([scope], "different-account")]) {
    const { adapter } = fixture([], result);
    await assert.rejects(() => adapter.connect(), calendar.GoogleCalendarAuthorizationError);
  }
});
