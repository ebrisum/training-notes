import { Buffer } from "node:buffer";
import { stdin, stdout, stderr } from "node:process";
import { TextDecoder } from "node:util";

export const MCP_PROTOCOL_VERSION = "2025-11-25";
const MAX_FRAME_BYTES = 128 * 1024;
const MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_RECIPE_BYTES = 64 * 1024;
const MAX_DEPTH = 40;
const MAX_NODES = 8192;

type JsonRecord = Readonly<Record<string, unknown>>;
type RequestId = string | number;

export interface RecipeToolResponse {
  readonly data: JsonRecord;
  readonly isError?: boolean;
}

type ToolOutput = RecipeToolResponse | Promise<RecipeToolResponse>;

/** Capabilities and declarative configuration only. No personal-data or install ports. */
export interface RecipeHandlers {
  getModuleCapabilities(): ToolOutput;
  validateRecipe(recipe: JsonRecord): ToolOutput;
  /** Omit this capability unless the local process was explicitly enabled for drafting. */
  createRecipeDraft?(recipe: JsonRecord, operationId: string): ToolOutput;
}

const getCapabilitiesTool = {
  name: "get_module_capabilities",
  description: "Describe supported recipe fields, operations and layout capabilities.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: false },
} as const;
const validateRecipeTool = {
  name: "validate_recipe",
  description: "Check whether a declarative portable recipe can be reviewed locally.",
  inputSchema: {
    type: "object",
    properties: { recipe: { type: "object" } },
    required: ["recipe"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
} as const;
const createDraftTool = {
  name: "create_recipe_draft",
  description: "Prepare a validated draft for manual review in Training Notes.",
  inputSchema: {
    type: "object",
    properties: {
      recipe: { type: "object" },
      operationId: { type: "string", pattern: "^[A-Za-z0-9._-]{1,80}$" },
    },
    required: ["recipe", "operationId"],
    additionalProperties: false,
  },
  annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
} as const;

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

function isObject(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is RequestId {
  return typeof value === "string" ||
    (typeof value === "number" && Number.isSafeInteger(value));
}

function hasKey(record: JsonRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function hasOnlyKeys(record: JsonRecord, keys: readonly string[]): boolean {
  return Object.keys(record).every((key) => keys.includes(key));
}

function requireParams(value: unknown, keys: readonly string[]): JsonRecord {
  const params = value === undefined ? {} : value;
  if (!isObject(params) || !hasOnlyKeys(params, [...keys, "_meta"])) {
    throw new RpcError(-32602, "Invalid params");
  }
  return params;
}

function requireArguments(value: unknown, keys: readonly string[]): JsonRecord {
  const args = value === undefined ? {} : value;
  if (!isObject(args) || !hasOnlyKeys(args, keys) || keys.some((key) => !hasKey(args, key))) {
    throw new RpcError(-32602, "Invalid tool arguments");
  }
  return args;
}

function requireRecipe(value: unknown): JsonRecord {
  if (!isObject(value) || Buffer.byteLength(JSON.stringify(value)) > MAX_RECIPE_BYTES) {
    throw new RpcError(-32602, "Expected a recipe object within the byte limit");
  }
  return value;
}

function checkShapeBound(value: unknown): void {
  let visited = 0;
  function visit(node: unknown, depth: number): void {
    if (++visited > MAX_NODES || depth > MAX_DEPTH) {
      throw new RpcError(-32600, "Message exceeds the structure limit");
    }
    if (typeof node === "number" && !Number.isFinite(node)) {
      throw new RpcError(-32600, "Message contains a number outside the supported range");
    }
    if (Array.isArray(node)) {
      for (const child of node) visit(child, depth + 1);
    } else if (isObject(node)) {
      for (const child of Object.values(node)) visit(child, depth + 1);
    }
  }
  visit(value, 1);
}

function write(message: object): Promise<void> {
  const encoded = JSON.stringify(message);
  if (Buffer.byteLength(encoded) > MAX_RESPONSE_BYTES) {
    throw new RpcError(-32603, "Response exceeds the byte limit");
  }
  return new Promise((resolve, reject) => {
    stdout.write(encoded + "\n", (error) => error ? reject(error) : resolve());
  });
}

function sendResult(id: RequestId, result: unknown): Promise<void> {
  return write({ jsonrpc: "2.0", id, result });
}

function sendError(id: RequestId | null, code: number, message: string): Promise<void> {
  return write({ jsonrpc: "2.0", id, error: { code, message } });
}

function toolContent(response: RecipeToolResponse) {
  return {
    content: [{ type: "text", text: JSON.stringify(response.data) }],
    structuredContent: response.data,
    ...(response.isError ? { isError: true } : {}),
  };
}

function handlerError() {
  return {
    content: [{ type: "text", text: "The recipe operation failed." }],
    isError: true,
  };
}

async function callTool(
  handlers: RecipeHandlers,
  value: unknown,
): Promise<ReturnType<typeof toolContent> | ReturnType<typeof handlerError>> {
  const params = requireParams(value, ["name", "arguments"]);
  let run: () => ToolOutput;
  switch (params.name) {
    case "get_module_capabilities":
      requireArguments(params.arguments, []);
      run = () => handlers.getModuleCapabilities();
      break;
    case "validate_recipe": {
      const { recipe } = requireArguments(params.arguments, ["recipe"]);
      const input = requireRecipe(recipe);
      run = () => handlers.validateRecipe(input);
      break;
    }
    case "create_recipe_draft": {
      const create = handlers.createRecipeDraft;
      if (!create) throw new RpcError(-32602, "Unknown tool");
      const { recipe, operationId } = requireArguments(params.arguments, ["recipe", "operationId"]);
      const input = requireRecipe(recipe);
      if (typeof operationId !== "string" || !/^[A-Za-z0-9._-]{1,80}$/.test(operationId)) {
        throw new RpcError(-32602, "Invalid draft operation ID");
      }
      run = () => create.call(handlers, input, operationId);
      break;
    }
    default:
      throw new RpcError(-32602, "Unknown tool");
  }
  try {
    return toolContent(await run());
  } catch {
    stderr.write("Training Notes draft tool failed.\n");
    return handlerError();
  }
}

/** Serve one bounded MCP 2025-11-25 session over a host-spawned process's stdio. */
export async function runServer(handlers: RecipeHandlers): Promise<void> {
  const tools = handlers.createRecipeDraft
    ? [getCapabilitiesTool, validateRecipeTool, createDraftTool]
    : [getCapabilitiesTool, validateRecipeTool];
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let state: "awaiting-init" | "awaiting-notification" | "ready" = "awaiting-init";

  async function handleFrame(frame: Uint8Array): Promise<void> {
    let message: unknown;
    try {
      message = JSON.parse(decoder.decode(frame));
    } catch {
      await sendError(null, -32700, "Parse error");
      return;
    }
    const id = isObject(message) && isId(message.id) ? message.id : null;
    if (
      !isObject(message) ||
      message.jsonrpc !== "2.0" ||
      typeof message.method !== "string" ||
      !hasOnlyKeys(message, ["jsonrpc", "id", "method", "params"]) ||
      (hasKey(message, "id") && id === null)
    ) {
      await sendError(id, -32600, "Invalid request");
      return;
    }
    try {
      checkShapeBound(message);
      if (id === null) {
        if (message.method === "notifications/initialized" && state === "awaiting-notification") {
          requireParams(message.params, []);
          state = "ready";
        }
        return;
      }
      if (message.method === "ping") {
        requireParams(message.params, []);
        await sendResult(id, {});
        return;
      }
      if (message.method === "initialize") {
        const params = requireParams(message.params, ["protocolVersion", "capabilities", "clientInfo"]);
        if (
          state !== "awaiting-init" ||
          typeof params.protocolVersion !== "string" ||
          !isObject(params.capabilities) ||
          !isObject(params.clientInfo) ||
          typeof params.clientInfo.name !== "string" ||
          typeof params.clientInfo.version !== "string"
        ) {
          throw new RpcError(-32602, "Invalid initialization");
        }
        await sendResult(id, {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "training-notes-drafts", version: "1.0.0" },
        });
        state = "awaiting-notification";
        return;
      }
      if (state !== "ready") throw new RpcError(-32002, "Server not initialized");
      switch (message.method) {
        case "tools/list": {
          const params = requireParams(message.params, ["cursor"]);
          if (hasKey(params, "cursor")) throw new RpcError(-32602, "Invalid cursor");
          await sendResult(id, { tools });
          break;
        }
        case "tools/call":
          await sendResult(id, await callTool(handlers, message.params));
          break;
        default:
          await sendError(id, -32601, "Method not found");
      }
    } catch (error) {
      if (id === null) return;
      if (error instanceof RpcError) {
        await sendError(id, error.code, error.message);
      } else {
        stderr.write("Training Notes MCP request failed.\n");
        await sendError(id, -32603, "Internal error");
      }
    }
  }

  const frame = Buffer.alloc(MAX_FRAME_BYTES);
  let size = 0;
  for await (const input of stdin) {
    const chunk = Buffer.isBuffer(input) ? input : Buffer.from(String(input), "utf8");
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(10, start);
      const end = newline < 0 ? chunk.length : newline;
      if (size + end - start > frame.length) {
        await sendError(null, -32700, "Message exceeds the byte limit");
        return;
      }
      chunk.copy(frame, size, start, end);
      size += end - start;
      if (newline < 0) break;
      await handleFrame(frame.subarray(0, size));
      size = 0;
      start = end + 1;
    }
  }
  if (size) await sendError(null, -32700, "Unterminated message");
}
