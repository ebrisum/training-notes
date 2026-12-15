import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { builtInMetricDefinitions } from "../src/domain/metrics";

const child = String.raw`
  import { runServer } from "./scripts/mcp-transport.mts";
  await runServer({
    getModuleCapabilities() {
      return { data: { operations: ["sumDistance"], acceptsPersonalData: false } };
    },
    validateRecipe(recipe) {
      if (recipe.operation === "fixture-error") throw new Error("private diagnostic detail");
      const valid = recipe.operation === "sumDistance" && Object.keys(recipe).length === 1;
      return {
        data: valid ? { valid } : { valid, error: "unsupported-recipe" },
        isError: !valid,
      };
    },
    ...(process.env.TRAINING_NOTES_TEST_DRAFTS === "1" ? {
      createRecipeDraft(recipe, operationId) {
        if (recipe.operation !== "sumDistance" || Object.keys(recipe).length !== 1) {
          return { data: { error: "unsupported-recipe" }, isError: true };
        }
        return { data: { draftRef: operationId, status: "draft", recipe } };
      },
    } : {}),
  });
`;

const recipe = { operation: "sumDistance" };
const init = request(1, "initialize", {
  protocolVersion: "2025-11-25",
  capabilities: {},
  clientInfo: { name: "test-client", version: "1.0.0" },
});
const initialized = { jsonrpc: "2.0", method: "notifications/initialized" };

function request(id: number, method: string, params?: object) {
  return { jsonrpc: "2.0", id, method, ...(params ? { params } : {}) };
}

function tool(id: number, name: string, args: object = {}) {
  return request(id, "tools/call", { name, arguments: args });
}

interface Response {
  readonly jsonrpc: "2.0";
  readonly id: number | null;
  readonly result?: {
    protocolVersion?: string;
    capabilities?: unknown;
    tools?: readonly { name: string }[];
    structuredContent?: unknown;
    content?: readonly { type: string; text: string }[];
    isError?: boolean;
  };
  readonly error?: { readonly code: number; readonly message: string };
}

function exchange(input: string | Buffer, enabled = false, entrypoint: "fixture" | "production" = "fixture") {
  const command = entrypoint === "production"
    ? ["--import", "tsx", "scripts/mcp.mts", ...(enabled ? ["--allow-drafts"] : [])]
    : ["--import", "tsx", "--input-type=module", "--eval", child];
  const result = spawnSync(
    process.execPath,
    command,
    {
      input,
      timeout: 15_000,
      encoding: "utf8",
      env: {
        ...process.env,
        TRAINING_NOTES_TEST_DRAFTS: enabled ? "1" : "0",
      },
    },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const messages = result.stdout.trim().split("\n").map((line) => JSON.parse(line) as Response);
  assert.ok(messages.every((message) => message.jsonrpc === "2.0"));
  return { messages, stderr: result.stderr };
}

function send(...messages: readonly object[]): string {
  return messages.map((message) => JSON.stringify(message)).join("\n") + "\n";
}

test("stdio negotiates MCP, lists allowed tools and delivers an explicit draft", () => {
  const { messages, stderr } = exchange(send(
    request(0, "ping"),
    init,
    initialized,
    request(2, "tools/list"),
    tool(3, "get_module_capabilities"),
    tool(4, "validate_recipe", { recipe }),
    tool(5, "create_recipe_draft", { recipe, operationId: "draft-1" }),
  ), true);
  assert.equal(stderr, "");
  assert.deepEqual(messages.map((message) => message.id), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(messages[0]?.result, {});
  assert.equal(messages[1]?.result?.protocolVersion, "2025-11-25");
  assert.deepEqual(messages[1]?.result?.capabilities, { tools: { listChanged: false } });
  assert.deepEqual(messages[2]?.result?.tools?.map((entry) => entry.name), [
    "get_module_capabilities", "validate_recipe", "create_recipe_draft",
  ]);
  assert.deepEqual(messages[3]?.result?.structuredContent, {
    operations: ["sumDistance"],
    acceptsPersonalData: false,
  });
  assert.deepEqual(messages[4]?.result?.structuredContent, { valid: true });
  assert.deepEqual(messages[5]?.result?.structuredContent, {
    draftRef: "draft-1", status: "draft", recipe,
  });
  const display = messages[5]?.result?.content?.[0];
  assert.equal(display?.type, "text");
  assert.deepEqual(JSON.parse(display!.text), messages[5]?.result?.structuredContent);
});

test("uninitialized calls, extra arguments, personal reads and activation are refused", () => {
  const { messages, stderr } = exchange(send(
    request(0, "tools/list"),
    init,
    request(2, "tools/list"),
    initialized,
    request(3, "activate"),
    tool(4, "read_personal_history"),
    tool(5, "activate_recipe"),
    tool(6, "validate_recipe", { recipe, filename: "fixture.json" }),
    tool(7, "validate_recipe", { recipe: { operation: "unsupported" } }),
    tool(8, "create_recipe_draft", { recipe, operationId: "" }),
    tool(9, "validate_recipe", { recipe: { operation: "fixture-error" } }),
  ), true);
  assert.equal(messages[0]?.error?.code, -32002);
  assert.equal(messages[2]?.error?.code, -32002);
  assert.equal(messages[3]?.error?.code, -32601);
  assert.equal(messages[4]?.error?.code, -32602);
  assert.equal(messages[5]?.error?.code, -32602);
  assert.equal(messages[6]?.error?.code, -32602);
  assert.equal(messages[7]?.result?.isError, true);
  assert.deepEqual(messages[7]?.result?.structuredContent, {
    valid: false, error: "unsupported-recipe",
  });
  assert.equal(messages[8]?.error?.code, -32602);
  assert.equal(messages[9]?.result?.isError, true);
  assert.match(stderr, /draft tool failed/);
  assert.doesNotMatch(JSON.stringify(messages), /private diagnostic detail/);
  assert.doesNotMatch(stderr, /private diagnostic detail/);
});

test("draft tools require an explicitly enabled handler", () => {
  const { messages } = exchange(send(init, initialized, request(2, "tools/list"),
    tool(3, "create_recipe_draft", { recipe, operationId: "draft-1" })));
  assert.deepEqual(messages[1]?.result?.tools?.map((entry) => entry.name), [
    "get_module_capabilities", "validate_recipe",
  ]);
  assert.equal(messages[2]?.error?.code, -32602);
});

test("invalid UTF-8 is rejected and an oversized unterminated frame ends the session", () => {
  const input = Buffer.concat([Buffer.from([0xff, 0x0a]), Buffer.from(send(init, initialized)),
    Buffer.alloc(128 * 1024 + 1, "x")]);
  const { messages, stderr } = exchange(input);
  assert.deepEqual(messages.map((message) => message.error?.code ?? message.id), [-32700, 1, -32700]);
  assert.match(messages[2]?.error?.message ?? "", /byte limit/);
  assert.equal(stderr, "");
});

test("the production CLI uses the package validator and confines draft replay to the process", () => {
  const nativePower = builtInMetricDefinitions().find(({ ref }) => ref.id === "native.session-power");
  assert.ok(nativePower);
  const custom = {
    schemaVersion: 1,
    ref: { id: "portable.distance", version: 1 },
    label: "Distance",
    origin: "manual",
    unit: "m",
    expression: { kind: "reduce", operation: "sumDistance" },
  };
  const portable = {
    schemaVersion: 1,
    id: "fixture-distance",
    version: 1,
    title: "Distance dashboard",
    definitions: [nativePower, custom],
    placements: [{
      id: "tile-power", moduleId: "power", moduleVersion: 1,
      x: 0, y: 0, size: "medium",
    }],
    rules: [{
      id: "distance-rule", label: "Distance check", required: false,
      metricRef: custom.ref, operator: "gte", unit: "m", threshold: 1,
      minRows: 1, slotId: "target", deltaWatts: 1,
    }],
    slots: [
      { id: "target", label: "Power target", unit: "W", minWatts: 100, maxWatts: 300 },
    ],
  };
  const broken = {
    ...portable,
    definitions: [nativePower, { ...custom, expression: { kind: "unsupported" } }],
  };
  const { messages, stderr } = exchange(send(
    init,
    initialized,
    tool(2, "get_module_capabilities"),
    tool(3, "validate_recipe", { recipe: broken }),
    tool(4, "create_recipe_draft", { recipe: portable, operationId: "review-a" }),
    tool(5, "create_recipe_draft", { recipe: portable, operationId: "review-a" }),
    tool(6, "create_recipe_draft", { recipe: { ...portable, title: "Changed title" }, operationId: "review-a" }),
    tool(7, "install_recipe", { recipe: portable }),
  ), true, "production");
  assert.equal(stderr, "");
  const info = messages[1]?.result?.structuredContent as Record<string, unknown>;
  assert.equal(info.recipeSchemaVersion, 1);
  assert.equal(info.personalDataAccess, false);
  assert.equal(messages[2]?.result?.isError, true);
  assert.equal(messages[3]?.result?.isError, undefined);
  const draft = messages[3]?.result?.structuredContent as {
    status: string;
    draftRef: string;
    recipe: typeof portable;
  };
  assert.equal(draft.status, "draft");
  assert.match(draft.draftRef, /^draft-[a-f0-9]{64}$/);
  assert.equal(draft.recipe.definitions.find((definition) => definition.ref.id === "portable.distance")?.origin, "draft");
  assert.equal(draft.recipe.definitions.find((definition) => definition.ref.id === nativePower.ref.id)?.origin, "native");
  assert.deepEqual(draft, messages[4]?.result?.structuredContent);
  assert.equal(messages[5]?.result?.isError, true);
  assert.deepEqual(messages[5]?.result?.structuredContent, {
    valid: false,
    code: "operation-conflict",
    message: "This operation ID already refers to a different recipe.",
  });
  assert.equal(messages[6]?.error?.code, -32602);

  const disabled = exchange(send(init, initialized, request(2, "tools/list")), false, "production");
  assert.deepEqual(disabled.messages[1]?.result?.tools?.map((entry) => entry.name), [
    "get_module_capabilities", "validate_recipe",
  ]);
});
