/** Activity profile (SPEC §4). Metric ids come from the shared metric registry (src/domain/metricRegistry.ts). */
export type ProfilePageType = "main" | "lap" | "workout" | "map";
export type SummarySection = "map" | "notes" | "chart" | "moments" | "laps" | "plan";

export interface ProfilePage {
  readonly type: ProfilePageType;
  readonly slots: readonly string[];
}

export interface ActivityProfile {
  readonly id: string;
  readonly sport: string;
  readonly environment: "indoor" | "outdoor";
  readonly pages: readonly ProfilePage[];
  readonly autoPause: boolean;
  readonly autoLap: { readonly by: "distance" | "time" | "off"; readonly value?: number };
  readonly keepScreenOn: boolean;
  readonly alerts: "vibrate" | "sound" | "off";
  readonly summary: { readonly metrics: readonly string[]; readonly sections: readonly SummarySection[] };
}

export interface ActivityProfileSet {
  readonly version: 1;
  readonly revision: number;
  readonly profiles: readonly ActivityProfile[];
}

export interface ActivityProfilePort {
  load(): Promise<ActivityProfileSet>;
  /** Replaces one profile; throws a revision conflict when the set changed since `revision`. */
  saveProfile(profile: ActivityProfile, revision: number): Promise<ActivityProfileSet>;
  reset(id: string, revision: number): Promise<ActivityProfileSet>;
}
