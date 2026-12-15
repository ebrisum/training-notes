import type { SessionSummary } from "../contracts";
import type {
  DefinitionRef,
  MetricCatalogSnapshot,
  MetricContext,
  MetricDefinition,
  MetricExpression,
  MetricOrigin,
  MetricPoint,
  MetricReduction,
  MetricSeriesField,
  MetricUnit,
} from "../contracts/metrics";
import { validateDataQuery } from "./data";

export const METRIC_ROW_LIMIT = 500;
// Keep the full V1 capacity usable when the three V2 native outputs are seeded.
export const MAX_METRIC_CATALOG_DEFINITIONS = 259;
const MAX_AST_NODES = 32;
const MAX_AST_DEPTH = 8;
const MAX_CLOSURE = 64;

const units = new Set<unknown>([
  "count",
  "m",
  "W",
  "bpm",
  "ratio",
  "W/bpm",
] satisfies MetricUnit[]);
const origins = new Set<unknown>([
  "native",
  "manual",
  "imported",
  "draft",
] satisfies MetricOrigin[]);
const reductions = {
  countSessions: {
    unit: "count",
    label: "Captured sessions",
    id: "native.count-sessions",
  },
  sumDistance: {
    unit: "m",
    label: "Recorded distance",
    id: "native.sum-distance",
  },
  meanPower: {
    unit: "W",
    label: "Mean reported session power",
    id: "native.mean-power",
  },
  meanHeartRate: {
    unit: "bpm",
    label: "Mean reported session heart rate",
    id: "native.mean-heart-rate",
  },
} as const satisfies Record<
  MetricReduction,
  { unit: MetricUnit; label: string; id: string }
>;

const seriesUnits = {
  averagePowerWatts: "W",
  averageHeartRateBpm: "bpm",
} as const satisfies Record<MetricSeriesField, MetricUnit>;

const powerRef = { id: "native.session-power", version: 1 } as const;
const heartRateRef = { id: "native.session-heart-rate", version: 1 } as const;

export function builtInMetricDefinitions(): readonly MetricDefinition[] {
  const summaries = (Object.keys(reductions) as MetricReduction[]).map(
    (operation): MetricDefinition => {
      const { id, label, unit } = reductions[operation];
      return {
        schemaVersion: 1,
        ref: { id, version: 1 },
        label,
        origin: "native",
        unit,
        expression: { kind: "reduce", operation },
      };
    },
  );
  return [
    ...summaries,
    {
      schemaVersion: 2,
      grain: "series",
      ref: { ...powerRef },
      origin: "native",
      label: "Reported session power",
      unit: "W",
      expression: { kind: "series", field: "averagePowerWatts" },
    },
    {
      schemaVersion: 2,
      grain: "series",
      ref: { ...heartRateRef },
      origin: "native",
      label: "Reported session heart rate",
      unit: "bpm",
      expression: { kind: "series", field: "averageHeartRateBpm" },
    },
    {
      schemaVersion: 2,
      grain: "scalar",
      origin: "native",
      ref: { id: "native.mean-paired-power-heart-rate", version: 1 },
      label: "Mean paired session power / heart rate",
      unit: "W/bpm",
      expression: {
        kind: "pairedMeanRatio",
        power: { ...powerRef },
        heartRate: { ...heartRateRef },
      },
    },
  ];
}

function readObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Invalid ${label}`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new Error(`Invalid ${label} object`);
  }
  return value as Record<string, unknown>;
}

function requireKeys(
  object: Record<string, unknown>,
  keys: readonly string[],
  label: string,
): void {
  const actual = Reflect.ownKeys(object);
  if (
    actual.length !== keys.length ||
    keys.some((key) => !Object.prototype.hasOwnProperty.call(object, key))
  ) {
    throw new Error(`Invalid fields in ${label}`);
  }
}

export function parseDefinitionRef(value: unknown): DefinitionRef {
  const ref = readObject(value, "definition reference");
  requireKeys(ref, ["id", "version"], "definition reference");
  if (typeof ref.id !== "string" || !/^[a-z][a-z0-9._-]{0,79}$/.test(ref.id)) {
    throw new Error("Invalid metric definition ID");
  }
  if (
    typeof ref.version !== "number" ||
    !Number.isSafeInteger(ref.version) ||
    ref.version < 1
  ) {
    throw new Error("Invalid metric definition version");
  }
  return { id: ref.id, version: ref.version };
}

function readUnit(value: unknown): MetricUnit {
  if (!units.has(value)) throw new Error("Unsupported metric unit");
  return value as MetricUnit;
}

function readExpression(
  value: unknown,
  budget: { visited: number },
  depth = 1,
): MetricExpression {
  if (depth > MAX_AST_DEPTH || ++budget.visited > MAX_AST_NODES) {
    throw new Error("Metric expression exceeds the node or depth limit");
  }
  const expression = readObject(value, "metric expression");
  switch (expression.kind) {
    case "constant":
      requireKeys(expression, ["kind", "unit", "value"], "metric constant");
      if (
        typeof expression.value !== "number" ||
        !Number.isFinite(expression.value)
      ) {
        throw new Error("Metric constant must be finite");
      }
      return {
        kind: "constant",
        unit: readUnit(expression.unit),
        value: expression.value,
      };
    case "reduce":
      requireKeys(expression, ["kind", "operation"], "metric reduction");
      if (
        typeof expression.operation !== "string" ||
        !Object.prototype.hasOwnProperty.call(reductions, expression.operation)
      ) {
        throw new Error("Unsupported metric reduction");
      }
      return {
        kind: "reduce",
        operation: expression.operation as MetricReduction,
      };
    case "reference":
      requireKeys(expression, ["kind", "ref"], "metric reference");
      return { kind: "reference", ref: parseDefinitionRef(expression.ref) };
    case "add":
    case "subtract":
    case "divide":
      requireKeys(expression, ["kind", "left", "right"], "metric arithmetic");
      return {
        kind: expression.kind,
        left: readExpression(expression.left, budget, depth + 1),
        right: readExpression(expression.right, budget, depth + 1),
      };
    default:
      throw new Error("Unsupported metric expression");
  }
}

function readDefinition(value: unknown): MetricDefinition {
  const definition = readObject(value, "metric definition");
  if (
    (definition.schemaVersion !== 1 && definition.schemaVersion !== 2) ||
    (definition.schemaVersion === 2 &&
      definition.grain !== "scalar" &&
      definition.grain !== "series")
  ) {
    throw new Error("Unsupported metric schema version or grain");
  }
  requireKeys(
    definition,
    [
      "schemaVersion",
      "ref",
      "label",
      "origin",
      "unit",
      "expression",
      ...(definition.schemaVersion === 2 ? ["grain"] : []),
    ],
    "metric definition",
  );
  if (
    typeof definition.label !== "string" ||
    !definition.label.trim() ||
    definition.label.length > 100
  ) {
    throw new Error("Invalid metric label");
  }
  if (!origins.has(definition.origin))
    throw new Error("Unsupported metric origin");
  const common = {
    ref: parseDefinitionRef(definition.ref),
    label: definition.label.trim(),
    origin: definition.origin as MetricOrigin,
    unit: readUnit(definition.unit),
  };
  if (definition.schemaVersion === 1) {
    return {
      ...common,
      schemaVersion: 1,
      expression: readExpression(definition.expression, { visited: 0 }),
    };
  }
  const expression = readObject(definition.expression, "metric expression");
  if (definition.grain === "series" && expression.kind === "series") {
    requireKeys(expression, ["kind", "field"], "session series");
    const field = expression.field;
    if (field !== "averagePowerWatts" && field !== "averageHeartRateBpm")
      throw new Error("Unsupported metric series field");
    return {
      ...common,
      schemaVersion: 2,
      grain: "series",
      expression: { kind: "series", field },
    };
  }
  if (definition.grain === "scalar" && expression.kind === "pairedMeanRatio") {
    requireKeys(
      expression,
      ["kind", "power", "heartRate"],
      "paired session ratio",
    );
    return {
      ...common,
      schemaVersion: 2,
      grain: "scalar",
      expression: {
        kind: "pairedMeanRatio",
        power: parseDefinitionRef(expression.power),
        heartRate: parseDefinitionRef(expression.heartRate),
      },
    };
  }
  throw new Error("Unsupported metric expression or grain");
}

export function metricRefKey(ref: DefinitionRef): string {
  return `${ref.id}@${ref.version}`;
}

interface CompiledMetric {
  readonly definition: MetricDefinition;
  readonly grain: "scalar" | "series";
  readonly closure: readonly DefinitionRef[];
}

export interface CompiledMetricCatalog {
  readonly snapshot: MetricCatalogSnapshot;
  readonly byRef: ReadonlyMap<string, CompiledMetric>;
}

/** Uses one shape, dimension and graph validator for every definition origin. */
export function compileMetricCatalog(value: unknown): CompiledMetricCatalog {
  const input = readObject(value, "metric catalog");
  requireKeys(input, ["revision", "definitions"], "metric catalog");
  if (
    typeof input.revision !== "number" ||
    !Number.isSafeInteger(input.revision) ||
    input.revision < 0
  ) {
    throw new Error("Invalid metric catalog revision");
  }
  if (
    !Array.isArray(input.definitions) ||
    input.definitions.length > MAX_METRIC_CATALOG_DEFINITIONS
  ) {
    throw new Error("Metric catalog exceeds the definition limit");
  }
  const definitions = Array.from(
    input.definitions as readonly unknown[],
    readDefinition,
  );
  const entries = new Map<string, MetricDefinition>();
  for (const definition of definitions) {
    const key = metricRefKey(definition.ref);
    if (entries.has(key))
      throw new Error(`Metric definition version already exists: ${key}`);
    entries.set(key, definition);
  }
  const visiting = new Set<string>();
  const compiled = new Map<string, CompiledMetric>();

  function build(ref: DefinitionRef): CompiledMetric {
    const key = metricRefKey(ref);
    const cached = compiled.get(key);
    if (cached) return cached;
    if (visiting.has(key)) throw new Error(`Metric dependency cycle: ${key}`);
    if (visiting.size >= MAX_CLOSURE)
      throw new Error("Metric dependency closure exceeds the definition limit");
    const definition = entries.get(key);
    if (!definition)
      throw new Error(`Unknown metric definition reference: ${key}`);
    visiting.add(key);
    const closure = new Map([[key, definition.ref]]);

    function dependency(ref: DefinitionRef): CompiledMetric {
      const target = build(ref);
      for (const reference of target.closure) {
        closure.set(metricRefKey(reference), reference);
        if (closure.size > MAX_CLOSURE)
          throw new Error(
            "Metric dependency closure exceeds the definition limit",
          );
      }
      return target;
    }

    function inferUnit(expression: MetricExpression): MetricUnit {
      switch (expression.kind) {
        case "constant":
          return expression.unit;
        case "reduce":
          return reductions[expression.operation].unit;
        case "reference": {
          const target = dependency(expression.ref);
          if (target.grain !== "scalar")
            throw new Error("Scalar arithmetic requires scalar metrics");
          return target.definition.unit;
        }
        default: {
          const left = inferUnit(expression.left);
          const right = inferUnit(expression.right);
          if (left !== right)
            throw new Error("Metric arithmetic requires matching units");
          return expression.kind === "divide" ? "ratio" : left;
        }
      }
    }

    const grain = definition.schemaVersion === 1 ? "scalar" : definition.grain;
    let unit: MetricUnit;
    if (definition.schemaVersion === 1) {
      unit = inferUnit(definition.expression);
    } else if (definition.grain === "series") {
      unit = seriesUnits[definition.expression.field];
    } else {
      const power = dependency(definition.expression.power);
      const heartRate = dependency(definition.expression.heartRate);
      if (
        power.grain !== "series" ||
        power.definition.unit !== "W" ||
        heartRate.grain !== "series" ||
        heartRate.definition.unit !== "bpm"
      )
        throw new Error("Paired ratio requires session series in W and bpm");
      unit = "W/bpm";
    }
    if (unit !== definition.unit) {
      throw new Error(`Declared metric unit does not match expression: ${key}`);
    }
    const dependencies = [...closure.keys()]
      .sort()
      .map((dependency) => closure.get(dependency)!);
    const result = { definition, grain, closure: dependencies };
    visiting.delete(key);
    compiled.set(key, result);
    return result;
  }

  for (const definition of definitions) build(definition.ref);
  return {
    snapshot: { revision: input.revision, definitions },
    byRef: compiled,
  };
}

export function parseMetricCatalogSnapshot(
  value: unknown,
): MetricCatalogSnapshot {
  return compileMetricCatalog(value).snapshot;
}

export function normalizeMetricContext(value: MetricContext): MetricContext {
  const shape = readObject(value, "metric context");
  const fields = ["fromLocalDate", "toLocalDateExclusive", "sport", "tags"];
  if (
    Reflect.ownKeys(shape).some(
      (key) => typeof key !== "string" || !fields.includes(key),
    )
  ) {
    throw new Error("Invalid fields in metric context");
  }
  const { fromLocalDate, toLocalDateExclusive, sport, tags } = value;
  const query = { ...value, limit: METRIC_ROW_LIMIT };
  validateDataQuery(query);
  return {
    fromLocalDate,
    toLocalDateExclusive,
    ...(sport === undefined ? {} : { sport }),
    ...(tags?.length ? { tags: [...new Set(tags)].sort() } : {}),
  };
}

type Calculation =
  | {
      readonly kind: "value";
      readonly value: number;
      readonly used: ReadonlySet<string>;
    }
  | {
      readonly kind: "series";
      readonly points: readonly MetricPoint[];
      readonly used: ReadonlySet<string>;
    }
  | { readonly kind: "missing"; readonly used: ReadonlySet<string> }
  | {
      readonly kind: "invalid";
      readonly used: ReadonlySet<string>;
      readonly reason:
        "division-by-zero" | "non-finite-value" | "invalid-sample";
    };

function sampleKey(sessionId: string, revision: number): string {
  return JSON.stringify([sessionId, revision]);
}

function sessionSeries(
  field: MetricSeriesField,
  rows: readonly SessionSummary[],
): Calculation {
  const used = new Set<string>();
  const points: MetricPoint[] = [];
  for (const row of rows) {
    const value = row[field];
    if (value !== null) {
      if (!Number.isFinite(value) || value < 0)
        return { kind: "invalid", reason: "invalid-sample", used };
      used.add(sampleKey(row.id, row.revision));
    }
    points.push({
      sessionId: row.id,
      revision: row.revision,
      startedAt: new Date(row.startedAt).toISOString(),
      value,
    });
  }
  points.sort(
    (a, b) =>
      Date.parse(a.startedAt) - Date.parse(b.startedAt) ||
      (a.sessionId < b.sessionId
        ? -1
        : a.sessionId > b.sessionId
          ? 1
          : a.revision - b.revision),
  );
  return { kind: "series", points, used };
}

function pairedMeanRatio(
  power: Calculation,
  heartRate: Calculation,
): Calculation {
  if (power.kind === "invalid") return power;
  if (heartRate.kind === "invalid") return heartRate;
  if (power.kind !== "series" || heartRate.kind !== "series")
    throw new Error("Compiled paired ratio requires series");
  const byKey = new Map(
    heartRate.points.map((point) => [
      sampleKey(point.sessionId, point.revision),
      point.value,
    ]),
  );
  const used = new Set<string>();
  let value = 0;
  for (const numerator of power.points) {
    if (numerator.value === null) continue;
    const key = sampleKey(numerator.sessionId, numerator.revision);
    const denominator = byKey.get(key);
    if (denominator === undefined || denominator === null || denominator <= 0)
      continue;
    const ratio = numerator.value / denominator;
    used.add(key);
    value += (ratio - value) / used.size;
    if (!Number.isFinite(value))
      return { kind: "invalid", reason: "non-finite-value", used };
  }
  return used.size ? { kind: "value", value, used } : { kind: "missing", used };
}

function reduce(
  operation: MetricReduction,
  rows: readonly SessionSummary[],
): Calculation {
  const used = new Set<string>();
  if (operation === "countSessions") {
    return {
      kind: "value",
      value: rows.length,
      used: new Set(rows.map((row) => sampleKey(row.id, row.revision))),
    };
  }
  const field =
    operation === "sumDistance"
      ? "distanceMeters"
      : operation === "meanPower"
        ? "averagePowerWatts"
        : "averageHeartRateBpm";
  let amount = 0;
  for (const row of rows) {
    const sample = row[field];
    if (sample === null) continue;
    if (!Number.isFinite(sample) || sample < 0)
      return { kind: "invalid", reason: "invalid-sample", used };
    used.add(sampleKey(row.id, row.revision));
    if (operation === "sumDistance") {
      amount += sample;
    } else {
      amount += (sample - amount) / used.size;
    }
    if (!Number.isFinite(amount))
      return { kind: "invalid", reason: "non-finite-value", used };
  }
  return used.size
    ? { kind: "value", value: amount, used }
    : { kind: "missing", used };
}

export function calculateMetrics(
  catalog: CompiledMetricCatalog,
  refs: readonly DefinitionRef[],
  rows: readonly SessionSummary[],
): readonly Calculation[] {
  const keys = new Set<string>();
  for (const row of rows) {
    const key = sampleKey(row.id, row.revision);
    if (
      typeof row.id !== "string" ||
      !row.id ||
      !Number.isSafeInteger(row.revision) ||
      row.revision < 1 ||
      typeof row.startedAt !== "string" ||
      !Number.isFinite(Date.parse(row.startedAt)) ||
      keys.has(key)
    ) {
      return refs.map(() => ({
        kind: "invalid",
        reason: "invalid-sample",
        used: new Set(),
      }));
    }
    keys.add(key);
  }
  const values = new Map<string, Calculation>();

  function evaluateRef(reference: DefinitionRef): Calculation {
    const key = metricRefKey(reference);
    const previous = values.get(key);
    if (previous) return previous;
    const compiled = catalog.byRef.get(key);
    if (!compiled) throw new Error(`Unknown compiled metric: ${key}`);
    const definition = compiled.definition;
    let result: Calculation;
    if (definition.schemaVersion === 1) {
      result = evaluate(definition.expression);
    } else if (definition.grain === "series") {
      result = sessionSeries(definition.expression.field, rows);
    } else {
      result = pairedMeanRatio(
        evaluateRef(definition.expression.power),
        evaluateRef(definition.expression.heartRate),
      );
    }
    values.set(key, result);
    return result;
  }

  function evaluate(expression: MetricExpression): Calculation {
    switch (expression.kind) {
      case "constant":
        return { kind: "value", value: expression.value, used: new Set() };
      case "reduce":
        return reduce(expression.operation, rows);
      case "reference":
        return evaluateRef(expression.ref);
      default: {
        const left = evaluate(expression.left);
        const right = evaluate(expression.right);
        const used = new Set([...left.used, ...right.used]);
        if (left.kind === "invalid") return { ...left, used };
        if (right.kind === "invalid") return { ...right, used };
        if (left.kind === "missing" || right.kind === "missing")
          return { kind: "missing", used };
        if (left.kind !== "value" || right.kind !== "value")
          throw new Error("Compiled arithmetic requires scalar values");
        if (expression.kind === "divide" && right.value === 0) {
          return { kind: "invalid", reason: "division-by-zero", used };
        }
        const value =
          expression.kind === "add"
            ? left.value + right.value
            : expression.kind === "subtract"
              ? left.value - right.value
              : left.value / right.value;
        return Number.isFinite(value)
          ? { kind: "value", value, used }
          : { kind: "invalid", reason: "non-finite-value", used };
      }
    }
  }

  return refs.map(evaluateRef);
}
