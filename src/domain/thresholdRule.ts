import type {
  MetricContext,
  MetricResult,
  MetricUnit,
} from "../contracts/metrics";
import type {
  ThresholdDecision,
  ThresholdOperator,
  ThresholdRuleInput,
} from "../contracts/thresholdRule";
import {
  METRIC_ROW_LIMIT,
  normalizeMetricContext,
  parseDefinitionRef,
} from "./metrics";

function isOperator(value: unknown): value is ThresholdOperator {
  return value === "lt" || value === "lte" || value === "gt" || value === "gte";
}

function isUnit(value: unknown): value is MetricUnit {
  return (
    value === "count" ||
    value === "m" ||
    value === "W" ||
    value === "bpm" ||
    value === "ratio" ||
    value === "W/bpm" ||
    value === "s" ||
    value === "s/km"
  );
}

export function parseThresholdRule(value: unknown): ThresholdRuleInput {
  const keys = [
    "ref",
    "context",
    "operator",
    "threshold",
    "unit",
    "minimumEligibleRows",
  ];
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    ![null, Object.prototype].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== keys.length ||
    keys.some((key) => !Object.prototype.hasOwnProperty.call(value, key))
  ) {
    throw new Error("Invalid threshold rule fields");
  }
  const rule = value as Record<string, unknown>;
  const { operator, threshold, unit, minimumEligibleRows } = rule;
  if (
    !isOperator(operator) ||
    !isUnit(unit) ||
    typeof threshold !== "number" ||
    !Number.isFinite(threshold)
  ) {
    throw new Error("Invalid threshold comparison");
  }
  if (
    typeof minimumEligibleRows !== "number" ||
    !Number.isSafeInteger(minimumEligibleRows) ||
    minimumEligibleRows < 1 ||
    minimumEligibleRows > METRIC_ROW_LIMIT
  ) {
    throw new Error("Invalid minimum contributing sessions");
  }
  return {
    ref: parseDefinitionRef(rule.ref),
    context: normalizeMetricContext(rule.context as MetricContext),
    operator,
    threshold,
    unit,
    minimumEligibleRows,
  };
}

export function compareThreshold(
  value: number,
  operator: ThresholdOperator,
  threshold: number,
): boolean {
  switch (operator) {
    case "lt":
      return value < threshold;
    case "lte":
      return value <= threshold;
    case "gt":
      return value > threshold;
    case "gte":
      return value >= threshold;
  }
}

function matchesRequest(
  rule: ThresholdRuleInput,
  result: MetricResult,
): boolean {
  try {
    const ref = parseDefinitionRef(result.ref);
    const context = normalizeMetricContext(result.context);
    return (
      ref.id === rule.ref.id &&
      ref.version === rule.ref.version &&
      JSON.stringify(context) === JSON.stringify(rule.context)
    );
  } catch {
    return false;
  }
}

export function decideThreshold(
  rule: ThresholdRuleInput,
  result: MetricResult | null,
): ThresholdDecision {
  const blank = {
    rule,
    inputRevision: null,
    evaluatedAt: null,
    eligibleSampleCount: 0,
    evaluatedSampleCount: 0,
  };
  if (result === null)
    return { ...blank, status: "insufficient", reason: "metric-unavailable" };
  if (!result || typeof result !== "object")
    return { ...blank, status: "invalid", reason: "evidence-mismatch" };
  const {
    evaluatedAt,
    eligibleSampleCount,
    evaluatedSampleCount,
    inputRevision,
  } = result;
  if (
    !matchesRequest(rule, result) ||
    typeof evaluatedAt !== "string" ||
    !Number.isFinite(Date.parse(evaluatedAt)) ||
    (inputRevision !== null &&
      (typeof inputRevision !== "string" || !inputRevision.length)) ||
    !Number.isSafeInteger(eligibleSampleCount) ||
    !Number.isSafeInteger(evaluatedSampleCount) ||
    eligibleSampleCount < 0 ||
    evaluatedSampleCount < eligibleSampleCount
  ) {
    return { ...blank, status: "invalid", reason: "evidence-mismatch" };
  }
  const evidence = {
    rule,
    inputRevision,
    evaluatedAt,
    eligibleSampleCount,
    evaluatedSampleCount,
  };
  switch (result.status) {
    case "missing":
      return { ...evidence, status: "insufficient", reason: "metric-missing" };
    case "insufficient":
      return {
        ...evidence,
        status: "insufficient",
        reason: "metric-insufficient",
      };
    case "stale":
      return { ...evidence, status: "insufficient", reason: "metric-stale" };
    case "invalid":
      return { ...evidence, status: "invalid", reason: "metric-invalid" };
    case "ready":
      if (
        !Number.isFinite(result.value) ||
        inputRevision === null ||
        evaluatedSampleCount > METRIC_ROW_LIMIT
      ) {
        return { ...evidence, status: "invalid", reason: "evidence-mismatch" };
      }
      if (result.unit !== rule.unit)
        return { ...evidence, status: "invalid", reason: "unit-mismatch" };
      if (eligibleSampleCount < rule.minimumEligibleRows) {
        return {
          ...evidence,
          status: "insufficient",
          reason: "minimum-evidence",
        };
      }
      return compareThreshold(result.value, rule.operator, rule.threshold)
        ? {
            ...evidence,
            status: "match",
            reason: "threshold-met",
            value: result.value,
          }
        : {
            ...evidence,
            status: "no-match",
            reason: "threshold-not-met",
            value: result.value,
          };
    default:
      return { ...blank, status: "invalid", reason: "evidence-mismatch" };
  }
}
