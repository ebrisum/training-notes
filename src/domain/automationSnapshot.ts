import type {
  AutomationSnapshot,
  AutomationRuleRef,
  AutomationChange,
} from "../contracts/automation";
import { automationLimits as limits, parseAutomationRule } from "./automationRule";
import { isCalendarDate, localDateAt } from "./data";
import { parseThresholdRule } from "./thresholdRule";
import {
  validatePlanSnapshot,
  validatePrescription,
  validateTrainingId,
  validateTrainingInstant,
  validateTrainingRevision,
} from "./training";

type Fields = Record<string, unknown>;

function fields(value: unknown, keys: readonly string[]): Fields {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid adjustment record");
  const record = value as Fields;
  if (
    Object.keys(record).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(record, key))
  ) {
    throw new Error("Invalid adjustment fields");
  }
  return record;
}

function list(value: unknown, max: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > max)
    throw new Error("Adjustment history exceeds its supported size");
  return value;
}

function finite(value: unknown): asserts value is number {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new Error("Invalid adjustment number");
}

function revision(value: unknown) {
  if (value !== 0) validateTrainingRevision(value);
}

function ref(value: unknown): AutomationRuleRef {
  const item = fields(value, ["id", "version"]);
  validateTrainingId(item.id);
  validateTrainingRevision(item.version);
  return { id: item.id, version: item.version };
}

function key(item: AutomationRuleRef): string {
  return `${item.id}@${item.version}`;
}

function addUnique(keys: Set<string>, value: string) {
  if (keys.has(value)) throw new Error("Duplicate adjustment record");
  keys.add(value);
}

function validateChange(value: unknown, expected: "adjustment" | "rollback") {
  const change = fields(value, [
    "kind",
    "parameter",
    "workouts",
    "planRevision",
    "reviewedAt",
    expected === "adjustment" ? "request" : "original",
  ]);
  if (change.kind !== expected) throw new Error("Unexpected proposal change");
  revision(change.planRevision);
  validateTrainingInstant(change.reviewedAt);
  const parameter = fields(change.parameter, [
    "id",
    "version",
    "beforeWatts",
    "afterWatts",
  ]);
  validateTrainingId(parameter.id);
  validateTrainingRevision(parameter.version);
  finite(parameter.beforeWatts);
  finite(parameter.afterWatts);
  if (
    parameter.beforeWatts <= 0 ||
    parameter.afterWatts <= 0 ||
    parameter.beforeWatts > 5000 ||
    parameter.afterWatts > 5000
  )
    throw new Error("Invalid proposal power range");

  const workouts = list(change.workouts, 500);
  const ids = new Set<string>();
  for (const raw of workouts) {
    const item = fields(raw, [
      "id",
      "revision",
      "title",
      "localDate",
      "timeZone",
      "blockIndexes",
      "before",
      "after",
    ]);
    validateTrainingId(item.id);
    addUnique(ids, item.id);
    validateTrainingRevision(item.revision);
    if (
      typeof item.title !== "string" ||
      !item.title.trim() ||
      item.title.length > 120 ||
      !isCalendarDate(item.localDate) ||
      typeof item.timeZone !== "string" ||
      item.timeZone.length > 100
    )
      throw new Error("Invalid proposal workout");
    new Intl.DateTimeFormat("en", { timeZone: item.timeZone });
    validatePrescription(item.before);
    validatePrescription(item.after);
    const indices = list(item.blockIndexes, 8);
    if (
      !indices.length ||
      new Set(indices).size !== indices.length ||
      item.before.blocks.length !== item.after.blocks.length
    )
      throw new Error("Invalid proposal block scope");
    for (const index of indices) {
      if (
        typeof index !== "number" ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= item.before.blocks.length
      ) {
        throw new Error("Invalid proposal block index");
      }
    }
  }
  if (!workouts.length)
    throw new Error("A proposal must include a future workout");
  if (expected === "rollback") {
    validateChange(change.original, "adjustment");
  } else {
    const request = fields(change.request, [
      "parameterId",
      "deltaWatts",
      "maxDeltaWatts",
      "minWatts",
      "maxWatts",
      "throughLocalDate",
    ]);
    if (
      request.parameterId !== parameter.id ||
      !isCalendarDate(request.throughLocalDate)
    )
      throw new Error("Invalid proposal request");
    for (const name of ["deltaWatts", "maxDeltaWatts", "minWatts", "maxWatts"])
      finite(request[name]);
  }
}

function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left)) return Array.isArray(right) && left.length === right.length && left.every((item, index) => sameValue(item, right[index]));
  if (Array.isArray(right)) return false;
  const a = left as Fields, b = right as Fields;
  return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(name => Object.hasOwn(b, name) && sameValue(a[name], b[name]));
}

/** An override can choose a different bounded target, never a different reviewed scope. */
export function validateReviewedOverride(original: AutomationChange, value: unknown): asserts value is AutomationChange {
  validateChange(value, "adjustment");
  const change = value as AutomationChange;
  const parameter = change.parameter;
  if (change.planRevision !== original.planRevision ||
      Date.parse(change.reviewedAt) < Date.parse(original.reviewedAt) ||
      parameter.id !== original.parameter.id || parameter.version !== original.parameter.version ||
      parameter.beforeWatts !== original.parameter.beforeWatts ||
      parameter.afterWatts === original.parameter.afterWatts || parameter.afterWatts === parameter.beforeWatts ||
      !sameValue({ ...change.request, deltaWatts: original.request.deltaWatts }, original.request) ||
      parameter.afterWatts !== parameter.beforeWatts + change.request.deltaWatts ||
      Math.abs(change.request.deltaWatts) > change.request.maxDeltaWatts ||
      parameter.afterWatts < change.request.minWatts || parameter.afterWatts > change.request.maxWatts ||
      change.workouts.length !== original.workouts.length)
    throw new Error("Override changes the reviewed parameter, bounds or scope");
  for (const [index, workout] of change.workouts.entries()) {
    const prior = original.workouts[index]!;
    if (!sameValue({ ...workout, after: prior.after }, prior) ||
        workout.localDate <= localDateAt(change.reviewedAt, workout.timeZone) ||
        workout.localDate > change.request.throughLocalDate)
      throw new Error("Override changes the reviewed workout scope");
    const selected = new Set(workout.blockIndexes);
    for (const [blockIndex, before] of workout.before.blocks.entries()) {
      const after = workout.after.blocks[blockIndex]!;
      if (selected.has(blockIndex)) {
        if (before.parameter?.id !== parameter.id || before.parameter.version !== parameter.version ||
            before.watts !== parameter.beforeWatts || !sameValue(after, {
              durationSeconds: before.durationSeconds, watts: parameter.afterWatts,
              parameter: { id: parameter.id, version: parameter.version + 1 },
            })) throw new Error("Override changes an unreviewed workout target");
      } else if (!sameValue(before, after)) {
        throw new Error("Override changes an unselected workout block");
      }
    }
  }
}

function validateDecision(value: unknown) {
  if (value === null) return;
  const status = (value as { status?: unknown } | null)?.status;
  const compared = status === "match" || status === "no-match";
  const item = fields(value, [
    "status",
    "reason",
    "rule",
    "inputRevision",
    "evaluatedAt",
    "eligibleSampleCount",
    "evaluatedSampleCount",
    ...(compared ? ["value"] : []),
  ]);
  const reasons =
    status === "match"
      ? ["threshold-met"]
      : status === "no-match"
        ? ["threshold-not-met"]
        : status === "insufficient"
          ? [
              "metric-unavailable",
              "metric-missing",
              "metric-insufficient",
              "metric-stale",
              "minimum-evidence",
            ]
          : status === "invalid"
            ? ["metric-invalid", "evidence-mismatch", "unit-mismatch"]
            : [];
  if (
    typeof item.reason !== "string" ||
    !reasons.includes(item.reason) ||
    (item.inputRevision !== null &&
      (typeof item.inputRevision !== "string" ||
        item.inputRevision.length > 100_000))
  )
    throw new Error("Invalid threshold decision");
  if (item.evaluatedAt !== null) validateTrainingInstant(item.evaluatedAt);
  revision(item.eligibleSampleCount);
  revision(item.evaluatedSampleCount);
  parseThresholdRule(item.rule);
  if (compared) finite(item.value);
}

export function parseAutomationSnapshot(value: unknown): AutomationSnapshot {
  const hasQueueLimit = !!value && typeof value === "object" && Object.hasOwn(value, "queueLimit");
  const state = fields(value, [
    "schemaVersion",
    "revision",
    "plan",
    "rules",
    "events",
    "evaluations",
    "proposals",
    "audit",
    ...(hasQueueLimit ? ["queueLimit"] : []),
  ]);
  if (state.schemaVersion !== 1)
    throw new Error("Unsupported adjustment schema");
  revision(state.revision);
  validatePlanSnapshot(state.plan);
  if (hasQueueLimit) {
    const queueLimit = fields(state.queueLimit, ["reason", "lastSkippedAt", "skippedCompletions"]);
    if (queueLimit.reason !== "events" && queueLimit.reason !== "evaluations" && queueLimit.reason !== "proposals")
      throw new Error("Invalid adjustment queue limit");
    validateTrainingInstant(queueLimit.lastSkippedAt);
    validateTrainingRevision(queueLimit.skippedCompletions);
  }
  const rules = list(state.rules, limits.rules).map(parseAutomationRule);
  const rulesByKey = new Map<string, AutomationSnapshot["rules"][number]>();
  const ruleVersions = new Map<string, number>();
  for (const rule of rules) {
    if (rule.version !== (ruleVersions.get(rule.id) ?? 0) + 1)
      throw new Error("Invalid adjustment rule version history");
    rulesByKey.set(key(rule), rule);
    ruleVersions.set(rule.id, rule.version);
  }
  const eventRulesById = new Map<string, Set<string>>();
  const completedRevisions = new Set<string>();
  const events = list(state.events, limits.events);
  for (const value of events) {
    const kind = (value as { kind?: unknown } | null)?.kind;
    const event = fields(value, [
      "id",
      "createdAt",
      "kind",
      "rules",
      ...(kind === "workout-completed" ? ["workoutId", "workoutRevision"] : []),
      ...(kind === "session-completed" ? ["sessionId", "sessionRevision"] : []),
    ]);
    validateTrainingId(event.id);
    validateTrainingInstant(event.createdAt);
    if (eventRulesById.has(event.id)) throw new Error("Duplicate adjustment event");
    const eventRules = new Set<string>();
    for (const item of list(event.rules, limits.rules)) {
      const ruleKey = key(ref(item));
      if (!rulesByKey.has(ruleKey))
        throw new Error("Missing adjustment event rule");
      addUnique(eventRules, ruleKey);
    }
    if (kind === "workout-completed") {
      validateTrainingId(event.workoutId);
      validateTrainingRevision(event.workoutRevision);
      addUnique(completedRevisions, `workout:${event.workoutId}:${event.workoutRevision}`);
      if (!state.plan.workouts.some((workout) => workout.id === event.workoutId &&
          workout.revision === event.workoutRevision && workout.status === "completed" &&
          workout.execution.completedAt === event.createdAt))
        throw new Error("Missing completed workout for adjustment event");
    } else if (kind === "session-completed") {
      // Canonical journal ownership/existence is checked by the event producer, not the plan snapshot.
      validateTrainingId(event.sessionId);
      validateTrainingRevision(event.sessionRevision);
      addUnique(completedRevisions, `session:${event.sessionId}`);
    } else if (kind !== "manual" || eventRules.size !== 1) {
      throw new Error("Invalid manual adjustment event");
    }
    if (!eventRules.size) throw new Error("Missing adjustment event rules");
    eventRulesById.set(event.id, eventRules);
  }
  const proposalsById = new Map<string, { eventId: string; ruleKey: string; status: unknown; change: unknown }>();
  const proposals = list(state.proposals, limits.proposals);
  for (const value of proposals) {
    const proposal = fields(value, [
      "id",
      "eventId",
      "rule",
      "createdAt",
      "change",
      "status",
    ]);
    validateTrainingId(proposal.id);
    validateTrainingId(proposal.eventId);
    validateTrainingInstant(proposal.createdAt);
    const ruleKey = key(ref(proposal.rule));
    if (
      !eventRulesById.get(proposal.eventId)?.has(ruleKey) ||
      typeof proposal.status !== "string" ||
      !["pending", "approved", "overridden", "declined", "stale", "rolled-back"].includes(proposal.status)
    )
      throw new Error("Invalid adjustment proposal");
    if (proposalsById.has(proposal.id)) throw new Error("Duplicate adjustment proposal");
    validateChange(proposal.change, "adjustment");
    const change = proposal.change as AutomationChange;
    const rule = rulesByKey.get(ruleKey)!;
    const request = change.request;
    if (proposal.createdAt !== change.reviewedAt ||
        change.planRevision > state.plan.revision ||
        request.parameterId !== rule.parameterId ||
        request.deltaWatts !== rule.deltaWatts ||
        request.maxDeltaWatts !== rule.maxDeltaWatts ||
        request.minWatts !== rule.minWatts ||
        request.maxWatts !== rule.maxWatts ||
        request.throughLocalDate !== rule.throughLocalDate ||
        change.parameter.afterWatts !== change.parameter.beforeWatts + rule.deltaWatts ||
        change.parameter.afterWatts < rule.minWatts ||
        change.parameter.afterWatts > rule.maxWatts)
      throw new Error("Adjustment scope does not match its stored rule");
    proposalsById.set(proposal.id, {
      eventId: proposal.eventId, ruleKey, status: proposal.status, change: proposal.change,
    });
  }
  const outcomes = [
    "proposed",
    "threshold-not-met",
    "insufficient-evidence",
    "invalid-evidence",
    "stale-evidence",
    "event-expired",
    "cooldown",
    "competing-proposal",
    "proposal-history-full",
    "change-unavailable",
    "wellness-suppressed",
    "scope-not-matched",
  ];
  const evaluations = list(state.evaluations, limits.evaluations);
  const evaluationKeys = new Set<string>();
  const evaluatedProposals = new Set<string>();
  for (const value of evaluations) {
    const hasWinner = !!value && typeof value === "object" && Object.hasOwn(value, "competingProposalId");
    const evaluation = fields(value, [
      "eventId",
      "rule",
      "evaluatedAt",
      "decision",
      "outcome",
      "proposalId",
      ...(hasWinner ? ["competingProposalId"] : []),
    ]);
    validateTrainingId(evaluation.eventId);
    validateTrainingInstant(evaluation.evaluatedAt);
    const ruleKey = key(ref(evaluation.rule));
    if (
      !eventRulesById.get(evaluation.eventId)?.has(ruleKey) ||
      typeof evaluation.outcome !== "string" ||
      !outcomes.includes(evaluation.outcome)
    )
      throw new Error("Invalid adjustment evaluation");
    addUnique(evaluationKeys, `${evaluation.eventId}:${ruleKey}`);
    validateDecision(evaluation.decision);
    if ((evaluation.outcome === "wellness-suppressed" || evaluation.outcome === "scope-not-matched") && evaluation.decision !== null)
      throw new Error("A skipped adjustment cannot contain a threshold decision");
    if (hasWinner) {
      validateTrainingId(evaluation.competingProposalId);
      if (evaluation.outcome !== "competing-proposal" || !evaluatedProposals.has(evaluation.competingProposalId))
        throw new Error("Missing winning adjustment proposal");
    }
    if (evaluation.outcome === "proposed") {
      validateTrainingId(evaluation.proposalId);
      const proposal = proposalsById.get(evaluation.proposalId);
      const decision = evaluation.decision as AutomationSnapshot["evaluations"][number]["decision"];
      const rule = rulesByKey.get(ruleKey)!;
      if (proposal?.eventId !== evaluation.eventId || proposal.ruleKey !== ruleKey ||
          decision?.status !== "match" ||
          JSON.stringify(parseThresholdRule(decision.rule)) !== JSON.stringify(rule.threshold))
        throw new Error("Adjustment proposal does not match its evaluation");
      addUnique(evaluatedProposals, evaluation.proposalId);
    } else if (evaluation.proposalId !== null) {
      throw new Error("Unexpected proposal for adjustment outcome");
    }
  }
  if (evaluatedProposals.size !== proposalsById.size)
    throw new Error("Missing evaluation for adjustment proposal");
  const auditedStatus = new Map<string, string>();
  const appliedChanges = new Map<string, unknown>();
  const operationIds = new Set<string>();
  for (const value of list(state.audit, limits.audit)) {
    const hasOperationId = !!value && typeof value === "object" && Object.hasOwn(value, "operationId");
    const action = fields(value, [
      "proposalId",
      ...(hasOperationId ? ["operationId"] : []),
      "action",
      "occurredAt",
      "change",
    ]);
    validateTrainingId(action.proposalId);
    validateTrainingInstant(action.occurredAt);
    const proposal = proposalsById.get(action.proposalId);
    if (!proposal) throw new Error("Missing audited proposal");
    if (hasOperationId) {
      validateTrainingId(action.operationId);
      addUnique(operationIds, action.operationId);
    }
    const previous = auditedStatus.get(action.proposalId) ?? "pending";
    if (action.action === "approved" && previous === "pending") {
      validateChange(action.change, "adjustment");
      if (JSON.stringify(action.change) !== JSON.stringify(proposal.change))
        throw new Error("Approval audit does not match the reviewed proposal");
      appliedChanges.set(action.proposalId, action.change);
    } else if (action.action === "overridden" && previous === "pending") {
      validateReviewedOverride(proposal.change as AutomationChange, action.change);
      if (Date.parse(action.occurredAt) < Date.parse(action.change.reviewedAt))
        throw new Error("Override audit predates its review");
      appliedChanges.set(action.proposalId, action.change);
    } else if (action.action === "rolled-back" && (previous === "approved" || previous === "overridden")) {
      validateChange(action.change, "rollback");
      if (!sameValue((action.change as Fields).original, appliedChanges.get(action.proposalId)))
        throw new Error("Rollback audit does not match the approved proposal");
    } else if ((action.action !== "declined" && action.action !== "stale") ||
        action.change !== null || previous !== "pending") {
      throw new Error("Invalid adjustment audit action");
    }
    auditedStatus.set(action.proposalId, action.action);
  }
  for (const [id, proposal] of proposalsById)
    if (proposal.status !== (auditedStatus.get(id) ?? "pending"))
      throw new Error("Adjustment proposal status does not match its audit");
  return { ...(state as unknown as AutomationSnapshot), rules };
}
