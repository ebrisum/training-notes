import type { Sport } from "./index";

export interface DefinitionRef {
  readonly id: string;
  readonly version: number;
}

export type MetricUnit = "count" | "m" | "W" | "bpm" | "ratio" | "W/bpm" | "s" | "s/km";
export type MetricOrigin = "native" | "manual" | "imported" | "draft";
export type MetricReduction =
  "countSessions" | "sumDistance" | "meanPower" | "meanHeartRate";

export type MetricExpression =
  | {
      readonly kind: "constant";
      readonly unit: MetricUnit;
      readonly value: number;
    }
  | { readonly kind: "reduce"; readonly operation: MetricReduction }
  | { readonly kind: "reference"; readonly ref: DefinitionRef }
  | {
      readonly kind: "add" | "subtract" | "divide";
      readonly left: MetricExpression;
      readonly right: MetricExpression;
    };

interface DefinitionFields {
  readonly ref: DefinitionRef;
  readonly label: string;
  readonly origin: MetricOrigin;
  readonly unit: MetricUnit;
}

export type MetricSeriesField = "averagePowerWatts" | "averageHeartRateBpm";

export type MetricDefinition = DefinitionFields &
  (
    | { readonly schemaVersion: 1; readonly expression: MetricExpression }
    | {
        readonly schemaVersion: 2;
        readonly grain: "series";
        readonly expression: {
          readonly kind: "series";
          readonly field: MetricSeriesField;
        };
      }
    | {
        readonly schemaVersion: 2;
        readonly grain: "scalar";
        readonly expression: {
          readonly kind: "pairedMeanRatio";
          readonly power: DefinitionRef;
          readonly heartRate: DefinitionRef;
        };
      }
  );

export interface MetricContext {
  readonly fromLocalDate: string;
  readonly toLocalDateExclusive: string;
  readonly sport?: Sport;
  readonly tags?: readonly string[];
}

export interface MetricCatalogSnapshot {
  readonly revision: number;
  readonly definitions: readonly MetricDefinition[];
}

export interface MetricCatalogPort {
  load(): Promise<MetricCatalogSnapshot>;
  /** Persist a complete snapshot atomically if its predecessor remains current. */
  save(
    snapshot: MetricCatalogSnapshot,
    expectedRevision: number,
  ): Promise<void>;
}

interface MetricEvidence {
  readonly ref: DefinitionRef;
  readonly context: MetricContext;
  readonly unit: MetricUnit | null;
  readonly origin: MetricOrigin | null;
  readonly definitionClosure: readonly DefinitionRef[];
  readonly catalogRevision: number;
  readonly inputRevision: string | null;
  readonly evaluatedAt: string;
  readonly coverage: "unknown";
  readonly evaluatedSampleCount: number;
  /** Number of distinct rows that contributed to the expression. */
  readonly eligibleSampleCount: number;
}

export type MetricResult = MetricEvidence &
  (
    | { readonly status: "ready"; readonly value: number }
    | { readonly status: "missing"; readonly reason: "no-eligible-samples" }
    | { readonly status: "insufficient"; readonly reason: "truncated-input" }
    | { readonly status: "stale"; readonly reason: "input-revision-changed" }
    | {
        readonly status: "invalid";
        readonly reason:
          | "unknown-definition"
          | "incompatible-grain"
          | "division-by-zero"
          | "non-finite-value"
          | "invalid-sample";
      }
  );

export interface MetricPoint {
  readonly sessionId: string;
  readonly revision: number;
  readonly startedAt: string;
  readonly value: number | null;
}

export type MetricOutputResult =
  | MetricResult
  | (MetricEvidence & {
      readonly status: "ready";
      readonly grain: "series";
      readonly points: readonly MetricPoint[];
    });

export interface MetricOutputPort {
  evaluateOutputs(
    refs: readonly DefinitionRef[],
    context: MetricContext,
    expectedInputRevision?: string,
  ): Promise<readonly MetricOutputResult[]>;
}

export interface MetricPort {
  list(): Promise<MetricCatalogSnapshot>;
  install(
    expectedRevision: number,
    definitions: readonly MetricDefinition[],
  ): Promise<MetricCatalogSnapshot>;
  evaluate(
    ref: DefinitionRef,
    context: MetricContext,
    expectedInputRevision?: string,
  ): Promise<MetricResult>;
}
