import type { AutomationRule } from "../contracts/automation";
import { workoutEvidenceMetrics } from "../contracts/automation";
import { isCalendarDate } from "./data";
import { parseThresholdRule } from "./thresholdRule";
import { validateTrainingId, validateTrainingRevision } from "./training";

const proposalLimit = 256;
export const automationLimits = {
  rules: 64,
  events: 512,
  evaluations: 1024,
  proposals: proposalLimit,
  // Only an approval followed by a rollback can consume two entries for a proposal.
  audit: 2 * proposalLimit,
} as const;

const ruleFields = [
  "schemaVersion", "id", "version", "threshold", "parameterId", "deltaWatts",
  "minWatts", "maxWatts", "maxDeltaWatts", "throughLocalDate", "cooldownMinutes", "maxEventAgeMinutes",
] as const;

export function parseAutomationRule(input: unknown): AutomationRule {
  const hasScope = !!input && typeof input === "object" && Object.hasOwn(input, "scope");
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      ![null, Object.prototype].includes(Object.getPrototypeOf(input)) ||
      Reflect.ownKeys(input).length !== ruleFields.length + Number(hasScope) ||
      ruleFields.some((key) => !Object.prototype.hasOwnProperty.call(input, key))) {
    throw new Error("Invalid automation rule fields");
  }
  const rule = input as AutomationRule;
  const scope = rule.scope;
  if (hasScope && (!scope || typeof scope !== "object" || Array.isArray(scope) ||
      ![null, Object.prototype].includes(Object.getPrototypeOf(scope)) ||
      !Reflect.ownKeys(scope).every((key) => key === "sport" || key === "source") ||
      (Object.hasOwn(scope, "sport") && !["bike", "run", "swim", "strength", "other"].includes(scope.sport ?? "")) ||
      (Object.hasOwn(scope, "source") && !["manual", "recorded", "planned"].includes(scope.source ?? "")))) {
    throw new Error("Invalid workout rule scope");
  }
  validateTrainingId(rule.id);
  validateTrainingId(rule.parameterId);
  validateTrainingRevision(rule.version);
  if (rule.schemaVersion !== 1 || !isCalendarDate(rule.throughLocalDate) ||
      ![rule.deltaWatts, rule.minWatts, rule.maxWatts, rule.maxDeltaWatts].every(Number.isFinite) ||
      !rule.deltaWatts || rule.maxDeltaWatts <= 0 ||
      Math.abs(rule.deltaWatts) > rule.maxDeltaWatts ||
      rule.minWatts <= 0 || rule.maxWatts < rule.minWatts || rule.maxWatts > 2_500 ||
      !Number.isSafeInteger(rule.cooldownMinutes) || rule.cooldownMinutes < 0 || rule.cooldownMinutes > 10_080 ||
      !Number.isSafeInteger(rule.maxEventAgeMinutes) || rule.maxEventAgeMinutes < 1 || rule.maxEventAgeMinutes > 10_080) {
    throw new Error("Invalid automation bounds or timing");
  }
  const threshold = parseThresholdRule(rule.threshold);
  if (threshold.ref.id.startsWith("workout.")) {
    const metric = workoutEvidenceMetrics.find((candidate) => candidate.id === threshold.ref.id);
    if (!metric || threshold.ref.version !== 1 || threshold.minimumEligibleRows !== 1 || threshold.unit !== metric.unit)
      throw new Error("Invalid completed-workout metric");
  }
  return {
    schemaVersion: 1, id: rule.id, version: rule.version,
    threshold, parameterId: rule.parameterId,
    deltaWatts: rule.deltaWatts, minWatts: rule.minWatts, maxWatts: rule.maxWatts,
    maxDeltaWatts: rule.maxDeltaWatts, throughLocalDate: rule.throughLocalDate,
    cooldownMinutes: rule.cooldownMinutes, maxEventAgeMinutes: rule.maxEventAgeMinutes,
    ...(scope ? { scope: { ...scope } } : {}),
  };
}
