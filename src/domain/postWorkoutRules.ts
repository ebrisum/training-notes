import type { Sport, TrainingSession } from "../contracts";
import type { AutomationChange, AutomationRule } from "../contracts/automation";
import { workoutEvidenceMetrics } from "../contracts/automation";
import type { ThresholdDecision, ThresholdRuleInput } from "../contracts/thresholdRule";
import { compareThreshold } from "./thresholdRule";

export interface CompletedWorkoutContext {
  readonly sport: Sport;
  readonly source: "manual" | "recorded" | "planned";
  readonly tags: readonly string[];
  readonly session?: TrainingSession;
}

export function evaluateWorkoutThreshold(rule: ThresholdRuleInput, session: TrainingSession | undefined, now: string): ThresholdDecision {
  const inputRevision = session ? `session:${session.id}:${session.revision}` : null;
  const metric = workoutEvidenceMetrics.find((candidate) => candidate.id === rule.ref.id);
  if (!metric || rule.ref.version !== 1 || rule.minimumEligibleRows !== 1 || metric.unit !== rule.unit) {
    return { rule, status: "invalid", reason: "evidence-mismatch", inputRevision,
      evaluatedAt: now, eligibleSampleCount: 0, evaluatedSampleCount: 0 };
  }
  const value = session ? workoutMetricValue(metric.id, session) : null;
  if (value === null || !Number.isFinite(value)) {
    return { rule, status: "insufficient", reason: "metric-missing", inputRevision,
      evaluatedAt: now, eligibleSampleCount: 0, evaluatedSampleCount: session ? 1 : 0 };
  }
  const match = compareThreshold(value, rule.operator, rule.threshold);
  return { rule, value, status: match ? "match" : "no-match", reason: match ? "threshold-met" : "threshold-not-met",
    inputRevision, evaluatedAt: now, eligibleSampleCount: 1, evaluatedSampleCount: 1 };
}

function workoutMetricValue(id: string, session: TrainingSession): number | null {
  switch (id) {
    case "workout.avg-heart-rate": return session.averageHeartRateBpm;
    case "workout.avg-power": return session.averagePowerWatts;
    case "workout.duration": return session.durationSeconds;
    case "workout.pace": return session.distanceMeters && session.distanceMeters > 0 && session.durationSeconds > 0
      ? session.durationSeconds * 1000 / session.distanceMeters : null;
    default: return null;
  }
}

const wellnessTags = new Set(["sick", "fatigued", "off_day"]);

export function workoutRuleExclusion(rule: AutomationRule, workout: CompletedWorkoutContext | null) {
  if (workout && rule.deltaWatts > 0 && workout.tags.some((tag) =>
    wellnessTags.has(tag.trim().toLowerCase().replace(/[\s-]+/g, "_")))) {
    return "wellness-suppressed" as const;
  }
  if ((rule.scope?.sport && rule.scope.sport !== workout?.sport) ||
      (rule.scope?.source && rule.scope.source !== workout?.source)) {
    return "scope-not-matched" as const;
  }
  return null;
}

export function workoutRulePriority(left: AutomationRule, right: AutomationRule): number {
  const safety = Number(right.deltaWatts < 0) - Number(left.deltaWatts < 0);
  const specificity = (rule: AutomationRule) => Number(!!rule.scope?.sport) + Number(!!rule.scope?.source);
  return safety || specificity(right) - specificity(left);
}

export function changesOverlap(left: AutomationChange, right: AutomationChange): boolean {
  return left.parameter.id === right.parameter.id || left.workouts.some((workout) =>
    right.workouts.some((other) => other.id === workout.id));
}
