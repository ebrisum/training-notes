import type { DefinitionRef, MetricContext, MetricUnit } from "./metrics";

export type ThresholdOperator = "lt" | "lte" | "gt" | "gte";

export interface ThresholdRuleInput {
  readonly ref: DefinitionRef;
  readonly context: MetricContext;
  readonly operator: ThresholdOperator;
  readonly threshold: number;
  readonly unit: MetricUnit;
  readonly minimumEligibleRows: number;
}

interface ThresholdEvidence {
  readonly rule: ThresholdRuleInput;
  readonly inputRevision: string | null;
  readonly evaluatedAt: string | null;
  readonly eligibleSampleCount: number;
  readonly evaluatedSampleCount: number;
}

export type ThresholdDecision = ThresholdEvidence &
  (
    | {
        readonly status: "match" | "no-match";
        readonly reason: "threshold-met" | "threshold-not-met";
        readonly value: number;
      }
    | {
        readonly status: "insufficient";
        readonly reason:
          | "metric-unavailable"
          | "metric-missing"
          | "metric-insufficient"
          | "metric-stale"
          | "minimum-evidence";
      }
    | {
        readonly status: "invalid";
        readonly reason:
          "metric-invalid" | "evidence-mismatch" | "unit-mismatch";
      }
  );

export interface ThresholdRulePort {
  evaluate(rule: ThresholdRuleInput): Promise<ThresholdDecision>;
}
