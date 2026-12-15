import type { DashboardPlacement } from "../contracts/dashboardLayout";
import type { DefinitionRef, MetricDefinition, MetricExpression } from "../contracts/metrics";
import type {
  RecipeCapability,
  RecipeModuleBinding,
  RecipePackage,
  RecipeParameterSlot,
  RecipeRuleTemplate,
  RecipeWorkoutTemplate,
} from "../contracts/recipe";
import { dashboardModules, parseDashboardSnapshot } from "./dashboard";
import { utf8ByteLength } from "./data";
import { builtInMetricDefinitions, compileMetricCatalog, metricRefKey, parseDefinitionRef } from "./metrics";
import { parseThresholdRule } from "./thresholdRule";
import { decodeUtf8 } from "./utf8";

export const RECIPE_LIMITS = {
  bytes: 65_536,
  depth: 24,
  items: 8_192,
  definitions: 64,
  placements: 12,
  rules: 16,
  slots: 16,
  workouts: 16,
  maxDeltaWatts: 100,
} as const;

export const RECIPE_CAPABILITIES = [
  "dashboard-v1", "metrics-v1", "metrics-v2", "watt-slots-v1",
  "threshold-rules-v1", "bike-workout-v1",
] as const satisfies readonly RecipeCapability[];

export class RecipeValidationError extends Error {
  constructor(readonly code: string, readonly path: string, message: string) {
    super(message);
    this.name = "RecipeValidationError";
  }
}

function fail(code: string, path: string, message: string): never {
  throw new RecipeValidationError(code, path, message);
}

function at<T>(code: string, path: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof RecipeValidationError) throw error;
    fail(code, path, error instanceof Error ? error.message : "Invalid recipe value");
  }
}

/** Validate structure before reads or serialization, including values supplied outside JSON. */
function validateJsonTree(root: unknown): void {
  let items = 0;
  let stringLength = 0;
  const active = new Set<object>();
  function chargeString(value: string, path: string): void {
    stringLength += value.length;
    if (stringLength > RECIPE_LIMITS.bytes) fail("size", "$", "Recipe exceeds the byte limit");
    if (/[\uD800-\uDFFF]/u.test(value)) fail("json", path, "Invalid Unicode character");
  }
  function visit(value: unknown, path: string, depth: number): void {
    if (++items > RECIPE_LIMITS.items || depth > RECIPE_LIMITS.depth) {
      fail("limit", path, "Recipe exceeds the item or nesting limit");
    }
    if (typeof value === "string") {
      chargeString(value, path);
      return;
    }
    if (typeof value === "number" && !Number.isFinite(value)) fail("json", path, "Expected a finite number");
    if (value === null || typeof value === "number" || typeof value === "boolean") return;
    if (typeof value !== "object" || active.has(value)) fail("json", path, "Expected a JSON value");
    const array = Array.isArray(value);
    const prototype: unknown = Object.getPrototypeOf(value);
    if (array ? prototype !== Array.prototype : prototype !== null && prototype !== Object.prototype) {
      fail("json", path, "Expected a plain JSON value");
    }
    const keys = Reflect.ownKeys(value);
    if (keys.length > RECIPE_LIMITS.items || (array && keys.length !== value.length + 1)) {
      fail("limit", path, "Invalid recipe item count");
    }
    active.add(value);
    for (const [index, key] of keys.entries()) {
      if (array && key === "length") continue;
      if (typeof key !== "string" || (array && key !== String(index))) fail("json", path, "Invalid JSON property");
      chargeString(key, path);
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) fail("json", path, "Invalid JSON property");
      visit(descriptor.value, array ? `${path}[${key}]` : `${path}.${key}`, depth + 1);
    }
    active.delete(value);
  }
  visit(root, "$", 1);
  if (utf8ByteLength(JSON.stringify(root)) > RECIPE_LIMITS.bytes) fail("size", "$", "Recipe exceeds the byte limit");
}

/** Parse bounded JSON while detecting equivalent escaped and unescaped object keys. */
function readJson(text: string): unknown {
  const whitespace = /[\t\n\r ]*/y;
  const token = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;
  let position = 0;
  let items = 0;
  function skipWhitespace(): void {
    whitespace.lastIndex = position;
    whitespace.exec(text);
    position = whitespace.lastIndex;
  }
  function consume(character: string): boolean {
    skipWhitespace();
    if (text[position] !== character) return false;
    position++;
    return true;
  }
  function primitive(path: string): unknown {
    skipWhitespace();
    token.lastIndex = position;
    const result = token.exec(text);
    if (!result) fail("json", path, "Malformed recipe JSON");
    position = token.lastIndex;
    return JSON.parse(result[0]) as unknown;
  }
  function read(path: string, depth: number): unknown {
    if (++items > RECIPE_LIMITS.items || depth > RECIPE_LIMITS.depth) fail("limit", path, "Recipe exceeds the item or nesting limit");
    if (consume("{")) {
      const result = Object.create(null) as Record<string, unknown>;
      if (consume("}")) return result;
      do {
        const key = primitive(path);
        if (typeof key !== "string" || !consume(":")) fail("json", path, "Malformed recipe object");
        if (Object.hasOwn(result, key)) fail("duplicate-key", `${path}.${key}`, "Duplicate JSON object key");
        result[key] = read(`${path}.${key}`, depth + 1);
      } while (consume(","));
      if (!consume("}")) fail("json", path, "Malformed recipe object");
      return result;
    }
    if (consume("[")) {
      const result: unknown[] = [];
      if (consume("]")) return result;
      do {
        result.push(read(`${path}[${result.length}]`, depth + 1));
      } while (consume(","));
      if (!consume("]")) fail("json", path, "Malformed recipe array");
      return result;
    }
    return primitive(path);
  }
  const root = read("$", 1);
  skipWhitespace();
  if (position !== text.length) fail("json", "$", "Unexpected content after recipe JSON");
  return root;
}

function object(value: unknown, path: string, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail("shape", path, "Expected an object");
  for (const key of required) {
    if (!Object.hasOwn(value, key)) fail("shape", `${path}.${key}`, "Missing required field");
  }
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) fail("shape", `${path}.${key}`, "Unsupported recipe field");
  }
  return value as Record<string, unknown>;
}

function id(value: unknown, path: string): string {
  if (typeof value !== "string" || !/^[a-z][a-z0-9._-]{0,79}$/.test(value)) fail("id", path, "Invalid portable ID");
  return value;
}

function label(value: unknown, path: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > 100 || /[\u0000-\u001f\u007f]/.test(value)) {
    fail("label", path, "Expected display text of 1–100 characters without control characters");
  }
  return value.trim();
}

function boundedArray(value: unknown, path: string, maximum: number): readonly unknown[] {
  if (!Array.isArray(value)) fail("shape", path, "Expected an array");
  if (value.length > maximum) fail("limit", path, `Expected at most ${maximum} items`);
  return value as readonly unknown[];
}

function sortedById<T extends { readonly id: string }>(members: readonly T[]): readonly T[] {
  return [...members].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function unique<T extends { readonly id: string }>(members: readonly T[], path: string): ReadonlyMap<string, T> {
  const byId = new Map<string, T>();
  for (const [index, member] of members.entries()) {
    if (byId.has(member.id)) fail("duplicate-id", `${path}[${index}].id`, "Duplicate portable ID");
    byId.set(member.id, member);
  }
  return byId;
}

function readSlot(value: unknown, path: string): RecipeParameterSlot {
  const slot = object(value, path, ["id", "label", "unit", "minWatts", "maxWatts"]);
  const { unit, minWatts, maxWatts } = slot;
  if (unit !== "W") fail("unit", `${path}.unit`, "Parameter slots use watts");
  if (typeof minWatts !== "number" || typeof maxWatts !== "number" || minWatts <= 0 || maxWatts < minWatts || maxWatts > 2_500) {
    fail("bounds", path, "Expected watt bounds above zero and at most 2500 W");
  }
  return { id: id(slot.id, `${path}.id`), label: label(slot.label, `${path}.label`), unit, minWatts, maxWatts };
}

function readRule(value: unknown, path: string, slots: ReadonlyMap<string, RecipeParameterSlot>): RecipeRuleTemplate {
  const rule = object(value, path, ["id", "label", "required", "metricRef", "operator", "unit", "threshold", "minRows", "slotId", "deltaWatts"]);
  const { required, deltaWatts } = rule;
  if (typeof required !== "boolean") fail("shape", `${path}.required`, "Expected a methodology requirement flag");
  const slotId = id(rule.slotId, `${path}.slotId`);
  const slot = slots.get(slotId);
  if (!slot) fail("reference", `${path}.slotId`, "Unknown watt parameter slot");
  if (typeof deltaWatts !== "number" || deltaWatts === 0 || Math.abs(deltaWatts) > Math.min(RECIPE_LIMITS.maxDeltaWatts, slot.maxWatts - slot.minWatts)) {
    fail("bounds", `${path}.deltaWatts`, "Adjustment must fit the watt slot bounds and maximum change");
  }
  const threshold = at("threshold", path, () => parseThresholdRule({
    ref: rule.metricRef,
    context: { fromLocalDate: "2000-01-01", toLocalDateExclusive: "2000-01-02" },
    operator: rule.operator, threshold: rule.threshold, unit: rule.unit, minimumEligibleRows: rule.minRows,
  }));
  return {
    id: id(rule.id, `${path}.id`), label: label(rule.label, `${path}.label`), required,
    metricRef: threshold.ref, operator: threshold.operator, unit: threshold.unit,
    threshold: threshold.threshold, minRows: threshold.minimumEligibleRows, slotId, deltaWatts,
  };
}

function readWorkout(value: unknown, path: string, slots: ReadonlyMap<string, RecipeParameterSlot>): RecipeWorkoutTemplate {
  const workout = object(value, path, ["id", "label", "durationMinutes", "slotId"]);
  const { durationMinutes } = workout;
  if (typeof durationMinutes !== "number" || !Number.isSafeInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1_440) {
    fail("bounds", `${path}.durationMinutes`, "Expected a workout duration between 1 and 1440 minutes");
  }
  const slotId = id(workout.slotId, `${path}.slotId`);
  if (!slots.has(slotId)) fail("reference", `${path}.slotId`, "Unknown watt parameter slot");
  return { id: id(workout.id, `${path}.id`), label: label(workout.label, `${path}.label`), durationMinutes, slotId };
}

function readCapabilities(value: unknown): readonly RecipeCapability[] {
  const path = "$.requiredCapabilities";
  const supported = new Set<unknown>(RECIPE_CAPABILITIES);
  const capabilities = boundedArray(value, path, RECIPE_CAPABILITIES.length).map((capability, index) => {
    if (!supported.has(capability)) fail("capability", `${path}[${index}]`, "Unsupported recipe capability");
    return capability as RecipeCapability;
  });
  if (new Set(capabilities).size !== capabilities.length) fail("capability", path, "Duplicate recipe capability");
  return capabilities.sort();
}

const nativeCatalog = compileMetricCatalog({ revision: 0, definitions: builtInMetricDefinitions() });

function readBindings(value: unknown, placements: readonly DashboardPlacement[]): readonly RecipeModuleBinding[] {
  const bindings = boundedArray(value, "$.bindings", dashboardModules.length).map((item, index): RecipeModuleBinding => {
    const path = `$.bindings[${index}]`;
    const binding = object(item, path, ["moduleId", "moduleVersion", "metricRef"]);
    const module = dashboardModules.find(({ id, version }) => id === binding.moduleId && version === binding.moduleVersion);
    if (!module) fail("capability", path, "Unknown dashboard module or version");
    if (!placements.some(({ moduleId, moduleVersion }) => moduleId === module.id && moduleVersion === module.version)) {
      fail("unreachable", path, "Module binding has no dashboard placement");
    }
    return { moduleId: module.id, moduleVersion: module.version, metricRef: at("reference", `${path}.metricRef`, () => parseDefinitionRef(binding.metricRef)) };
  });
  const keys = new Set(bindings.map(({ moduleId, moduleVersion }) => `${moduleId}@${moduleVersion}`));
  if (keys.size !== bindings.length) fail("duplicate-id", "$.bindings", "Duplicate module binding");
  return bindings.sort((a, b) => a.moduleId < b.moduleId ? -1 : a.moduleId > b.moduleId ? 1 : a.moduleVersion - b.moduleVersion);
}

function sortDefinitions(definitions: readonly MetricDefinition[]): readonly MetricDefinition[] {
  return [...definitions].sort((a, b) => a.ref.id < b.ref.id ? -1 : a.ref.id > b.ref.id ? 1 : a.ref.version - b.ref.version);
}

function selectClosure(definitions: readonly unknown[], placements: readonly DashboardPlacement[], rules: readonly RecipeRuleTemplate[], bindings: readonly RecipeModuleBinding[] = []) {
  const catalog = at("metric-catalog", "$.definitions", () => compileMetricCatalog({ revision: 0, definitions }));
  const reachable = new Set<string>();
  function include(ref: DefinitionRef, path: string, grain: "scalar" | "series", unit?: string): void {
    const entry = catalog.byRef.get(metricRefKey(ref));
    if (!entry) fail("reference", path, "Missing pinned metric definition");
    if (entry.grain !== grain || (unit !== undefined && entry.definition.unit !== unit)) {
      fail("metric-type", path, "Pinned metric grain or unit is incompatible");
    }
    for (const member of entry.closure) reachable.add(metricRefKey(member));
  }
  for (const [index, placement] of placements.entries()) {
    const module = dashboardModules.find(({ id, version }) => id === placement.moduleId && version === placement.moduleVersion);
    if (!module) fail("capability", `$.placements[${index}]`, "Unknown dashboard module or version");
    const ref = bindings.find(({ moduleId, moduleVersion }) => moduleId === module.id && moduleVersion === module.version)?.metricRef ?? module.metricRef;
    const unit = nativeCatalog.byRef.get(metricRefKey(module.metricRef))?.definition.unit;
    include(ref, `$.placements[${index}]`, module.kind, unit);
  }
  for (const [index, rule] of rules.entries()) include(rule.metricRef, `$.rules[${index}].metricRef`, "scalar", rule.unit);
  return catalog.snapshot.definitions.filter(({ ref }) => reachable.has(metricRefKey(ref)));
}

export function validateRecipe(value: unknown): RecipePackage {
  validateJsonTree(value);
  const input = object(value, "$", ["schemaVersion", "id", "version", "title", "definitions", "placements", "rules", "slots"],
    ["bindings", "workouts", "author", "license", "requiredCapabilities"]);
  if (input.schemaVersion !== 1) fail("schema-version", "$.schemaVersion", "Unsupported recipe schema version");
  const { version } = input;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1) fail("version", "$.version", "Expected a positive recipe version");
  const definitions = boundedArray(input.definitions, "$.definitions", RECIPE_LIMITS.definitions);
  const placements = boundedArray(input.placements, "$.placements", RECIPE_LIMITS.placements);
  const layout = at("layout", "$.placements", () => parseDashboardSnapshot({ schemaVersion: 1, revision: 0, context: null, placements }));
  const bindings = input.bindings === undefined ? undefined : readBindings(input.bindings, layout.placements);
  const slots = boundedArray(input.slots, "$.slots", RECIPE_LIMITS.slots).map((slot, index) => readSlot(slot, `$.slots[${index}]`));
  const slotsById = unique(slots, "$.slots");
  const rules = boundedArray(input.rules, "$.rules", RECIPE_LIMITS.rules).map((rule, index) => readRule(rule, `$.rules[${index}]`, slotsById));
  unique(rules, "$.rules");
  const workouts = input.workouts === undefined ? [] : boundedArray(input.workouts, "$.workouts", RECIPE_LIMITS.workouts)
    .map((workout, index) => readWorkout(workout, `$.workouts[${index}]`, slotsById));
  unique(workouts, "$.workouts");
  const capabilities = input.requiredCapabilities === undefined ? undefined : readCapabilities(input.requiredCapabilities);
  const closure = selectClosure(definitions, layout.placements, rules, bindings);
  if (closure.length !== definitions.length) fail("unreachable", "$.definitions", "Recipe contains an unreferenced metric definition");
  for (const definition of closure) {
    if (!definition.ref.id.startsWith("native.") && definition.origin !== "native") continue;
    const registered = nativeCatalog.byRef.get(metricRefKey(definition.ref))?.definition;
    if (!registered || JSON.stringify(registered) !== JSON.stringify(definition)) {
      fail("native-metric", "$.definitions", "The recipe changes a reserved native definition");
    }
  }
  const usedSlots = new Set([...rules, ...workouts].map(({ slotId }) => slotId));
  if (usedSlots.size !== slots.length) fail("unreachable", "$.slots", "Recipe contains an unreferenced parameter slot");
  return {
    schemaVersion: 1, id: id(input.id, "$.id"), version, title: label(input.title, "$.title"),
    definitions: sortDefinitions(closure),
    placements: sortedById(layout.placements).map(({ id, moduleId, moduleVersion, x, y, size }) => ({ id, moduleId, moduleVersion, x, y, size })),
    rules: sortedById(rules), slots: sortedById(slots),
    ...(bindings === undefined ? {} : { bindings }),
    ...(input.workouts === undefined ? {} : { workouts: sortedById(workouts) }),
    ...(input.author === undefined ? {} : { author: label(input.author, "$.author") }),
    ...(input.license === undefined ? {} : { license: label(input.license, "$.license") }),
    ...(capabilities === undefined ? {} : { requiredCapabilities: capabilities }),
  };
}

export function parseRecipe(source: string | Uint8Array): RecipePackage {
  if (!source.length) fail("json", "$", "Recipe JSON is empty");
  if (source.length > RECIPE_LIMITS.bytes) fail("size", "$", "Recipe exceeds the byte limit");
  const text = typeof source === "string" ? source : at("utf8", "$", () => decodeUtf8(source).content);
  if (utf8ByteLength(text) > RECIPE_LIMITS.bytes) fail("size", "$", "Recipe exceeds the byte limit");
  return validateRecipe(readJson(text));
}

function remapExpression(expression: MetricExpression, ref: (value: DefinitionRef) => DefinitionRef): MetricExpression {
  switch (expression.kind) {
    case "reference": return { kind: "reference", ref: ref(expression.ref) };
    case "add":
    case "subtract":
    case "divide": return { kind: expression.kind, left: remapExpression(expression.left, ref), right: remapExpression(expression.right, ref) };
    case "constant": return { kind: "constant", unit: expression.unit, value: expression.value };
    case "reduce": return { kind: "reduce", operation: expression.operation };
  }
}

/** Project explicitly selected settings. Generate portable member IDs and omit personal context. */
export function projectRecipe(input: RecipePackage, preserveLabels = false): RecipePackage {
  const bindings = dashboardModules.flatMap((module) => {
    if (!input.placements.some(({ moduleId, moduleVersion }) => moduleId === module.id && moduleVersion === module.version)) return [];
    const explicit = input.bindings?.find(({ moduleId, moduleVersion }) => moduleId === module.id && moduleVersion === module.version);
    return [{ moduleId: module.id, moduleVersion: module.version, metricRef: explicit?.metricRef ?? module.metricRef }];
  });
  const selected = sortDefinitions(selectClosure(input.definitions, input.placements, input.rules, bindings));
  const ids = new Map<string, string>();
  for (const { ref } of selected) {
    if (!ids.has(ref.id) && !ref.id.startsWith("native.")) ids.set(ref.id, `metric-${ids.size + 1}`);
  }
  const ref = ({ id, version }: DefinitionRef): DefinitionRef => ({ id: ids.get(id) ?? id, version });
  const definitions = selected.map((definition): MetricDefinition => {
    if (definition.ref.id.startsWith("native.")) return definition;
    const portable = {
      ref: ref(definition.ref), label: preserveLabels ? definition.label : `Metric ${ids.get(definition.ref.id)!.slice(7)}`,
      origin: "imported" as const, unit: definition.unit,
    };
    if (definition.schemaVersion === 1) return { ...portable, schemaVersion: 1, expression: remapExpression(definition.expression, ref) };
    if (definition.grain === "series") return { ...portable, schemaVersion: 2, grain: "series", expression: { kind: "series", field: definition.expression.field } };
    return { ...portable, schemaVersion: 2, grain: "scalar", expression: {
      kind: "pairedMeanRatio", power: ref(definition.expression.power), heartRate: ref(definition.expression.heartRate),
    } };
  });
  const usedSlots = new Set([...input.rules, ...(input.workouts ?? [])].map(({ slotId }) => slotId));
  const slotIds = new Map<string, string>();
  const slots = sortedById(input.slots).filter(({ id }) => usedSlots.has(id)).map(({ id, label, unit, minWatts, maxWatts }, index) => {
    const portableId = `slot-${index + 1}`;
    slotIds.set(id, portableId);
    return { id: portableId, label: preserveLabels ? label : `Parameter ${index + 1}`, unit, minWatts, maxWatts };
  });
  const placements = [...input.placements].sort((a, b) => a.y - b.y || a.x - b.x)
    .map(({ moduleId, moduleVersion, x, y, size }, index) => ({ id: `placement-${index + 1}`, moduleId, moduleVersion, x, y, size }));
  const rules = sortedById(input.rules).map(({ label, required, metricRef, operator, unit, threshold, minRows, slotId, deltaWatts }, index) => ({
    id: `rule-${index + 1}`, label: preserveLabels ? label : `Rule ${index + 1}`, required,
    metricRef: ref(metricRef), operator, unit, threshold, minRows, slotId: slotIds.get(slotId), deltaWatts,
  }));
  const workouts = input.workouts === undefined ? undefined : sortedById(input.workouts).map(({ label, durationMinutes, slotId }, index) => ({
    id: `workout-${index + 1}`, label: preserveLabels ? label : `Workout ${index + 1}`, durationMinutes, slotId: slotIds.get(slotId),
  }));
  return validateRecipe({
    schemaVersion: 1, id: input.id, version: input.version, title: preserveLabels ? input.title : "Training recipe",
    definitions, placements, rules, slots,
    ...(bindings.length ? { bindings: bindings.map(({ moduleId, moduleVersion, metricRef }) => ({ moduleId, moduleVersion, metricRef: ref(metricRef) })) } : {}),
    ...(workouts === undefined ? {} : { workouts }),
    ...(preserveLabels && input.author !== undefined ? { author: input.author } : {}),
    ...(preserveLabels && input.license !== undefined ? { license: input.license } : {}),
    ...(input.requiredCapabilities === undefined ? {} : { requiredCapabilities: [...input.requiredCapabilities] }),
  });
}
