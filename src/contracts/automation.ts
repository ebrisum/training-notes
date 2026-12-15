import type { ThresholdDecision, ThresholdRuleInput } from "./thresholdRule";
import type { PlanSnapshot } from "./training";
import type { PlanAdjustmentPreview, PlanRollbackPreview } from "./proposalPlan";
import type { Sport } from "./index";

export const workoutEvidenceMetrics = [
  { id: "workout.avg-heart-rate", label: "Workout average heart rate", unit: "bpm" },
  { id: "workout.avg-power", label: "Workout average power", unit: "W" },
  { id: "workout.duration", label: "Workout duration", unit: "s" },
  { id: "workout.pace", label: "Workout pace", unit: "s/km" },
] as const;

export interface AutomationRuleRef {
  readonly id: string;
  readonly version: number;
}

export interface AutomationRule extends AutomationRuleRef {
  readonly schemaVersion: 1;
  readonly threshold: ThresholdRuleInput;
  readonly parameterId: string;
  readonly deltaWatts: number;
  readonly maxDeltaWatts: number;
  readonly throughLocalDate: string;
  readonly minWatts: number;
  readonly maxWatts: number;
  readonly cooldownMinutes: number;
  readonly maxEventAgeMinutes: number;
  readonly scope?: {
    readonly sport?: Sport;
    readonly source?: "manual" | "recorded" | "planned";
  };
}

export type AutomationEvent = {
  readonly id: string;
  readonly createdAt: string;
  readonly rules: readonly AutomationRuleRef[];
} & (
  | { readonly kind: "manual" }
  | { readonly kind: "session-completed"; readonly sessionId: string; readonly sessionRevision: number }
  | {
      readonly kind: "workout-completed";
      readonly workoutId: string;
      readonly workoutRevision: number;
    }
);

export interface AutomationEvaluation {
  readonly eventId: string;
  readonly rule: AutomationRuleRef;
  readonly evaluatedAt: string;
  readonly decision: ThresholdDecision | null;
  readonly outcome:
    | "proposed"
    | "threshold-not-met"
    | "insufficient-evidence"
    | "invalid-evidence"
    | "stale-evidence"
    | "event-expired"
    | "cooldown"
    | "wellness-suppressed"
    | "scope-not-matched"
    | "competing-proposal"
    | "proposal-history-full"
    | "change-unavailable";
  readonly proposalId: string | null;
  readonly competingProposalId?: string;
}

export type AutomationChange = PlanAdjustmentPreview;

export interface AutomationProposal {
  readonly id: string;
  readonly eventId: string;
  readonly rule: AutomationRuleRef;
  readonly createdAt: string;
  readonly change: AutomationChange;
  readonly status: "pending" | "approved" | "declined" | "overridden" | "stale" | "rolled-back";
}

export interface AutomationAudit {
  readonly proposalId: string;
  readonly operationId?: string;
  readonly action: "approved" | "declined" | "overridden" | "stale" | "rolled-back";
  readonly occurredAt: string;
  readonly change: PlanAdjustmentPreview | PlanRollbackPreview | null;
}

export interface AutomationSnapshot {
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly plan: PlanSnapshot;
  readonly rules: readonly AutomationRule[];
  readonly events: readonly AutomationEvent[];
  readonly evaluations: readonly AutomationEvaluation[];
  readonly proposals: readonly AutomationProposal[];
  readonly audit: readonly AutomationAudit[];
  readonly queueLimit?: {
    readonly reason: "events" | "evaluations" | "proposals";
    readonly lastSkippedAt: string;
    readonly skippedCompletions: number;
  };
}

export interface AutomationStore {
  load(): Promise<AutomationSnapshot | null>;
  save(next: AutomationSnapshot, expectedRevision: number): Promise<void>;
}

export interface AutomationRollbackPreview {
  readonly proposalId: string;
  readonly expectedRevision: number;
  readonly change: PlanRollbackPreview;
}

export interface AutomationOverridePreview {
  readonly proposalId: string;
  readonly expectedRevision: number;
  readonly change: PlanAdjustmentPreview;
}

export interface AutomationPort {
  getState(): Promise<AutomationSnapshot>;
  createOperationId(): string;
  registerRule(rule: AutomationRule, expectedRevision: number, expectedParameterVersion?: number): Promise<void>;
  queueManual(ruleId: string, requestId?: string): Promise<string>;
  queueSessionCompleted(id: string, revision: number): Promise<void>;
  evaluatePending(): Promise<void>;
  approve(id: string, expectedRevision: number, operationId?: string): Promise<void>;
  decline(id: string, expectedRevision: number, operationId?: string): Promise<void>;
  keep(id: string, expectedRevision: number, operationId?: string): Promise<void>;
  previewOverride(id: string, expectedRevision: number, targetWatts: number): Promise<AutomationOverridePreview>;
  override(preview: AutomationOverridePreview, operationId?: string): Promise<void>;
  previewRollback(id: string): Promise<AutomationRollbackPreview>;
  rollback(preview: AutomationRollbackPreview, operationId?: string): Promise<void>;
}
