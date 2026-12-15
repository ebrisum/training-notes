import type { WorkoutPrescription } from "./training";

export interface PlanAdjustmentRequest {
  readonly parameterId: string;
  readonly deltaWatts: number;
  readonly maxDeltaWatts: number;
  readonly minWatts: number;
  readonly maxWatts: number;
  readonly throughLocalDate: string;
}

export interface ReviewedParameterChange {
  readonly id: string;
  readonly version: number;
  readonly beforeWatts: number;
  readonly afterWatts: number;
}

export interface ReviewedWorkoutChange {
  readonly id: string;
  readonly revision: number;
  readonly title: string;
  readonly localDate: string;
  readonly timeZone: string;
  readonly blockIndexes: readonly number[];
  readonly before: WorkoutPrescription;
  readonly after: WorkoutPrescription;
}

interface ReviewedPlanScope {
  readonly planRevision: number;
  readonly reviewedAt: string;
  readonly parameter: ReviewedParameterChange;
  readonly workouts: readonly ReviewedWorkoutChange[];
}

export interface PlanAdjustmentPreview extends ReviewedPlanScope {
  readonly kind: "adjustment";
  readonly request: PlanAdjustmentRequest;
}

export interface PlanRollbackPreview extends ReviewedPlanScope {
  readonly kind: "rollback";
  readonly original: PlanAdjustmentPreview;
}
