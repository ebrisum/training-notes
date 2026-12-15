/**
 * Modular dashboard designer contracts (docs/dashboard-designer/SPEC.md §2, §5, §6, §10).
 * A dashboard is an ordered list of modules with size keys. Order is the layout: no x/y anywhere.
 */
export type SizeKey = "S" | "W" | "T" | "L" | "XL";
export const sizeKeys: readonly SizeKey[] = ["S", "W", "T", "L", "XL"];

export type VisualId =
  | "stat" | "stat_change" | "stat_trend" | "goal_ring" | "compare" | "line" | "bars"
  | "rolling_mean" | "cumulative" | "zones" | "histogram" | "range" | "scatter" | "calendar"
  | "session_story" | "best_efforts" | "route_map" | "table" | "notes_tags" | "small_multiples";

export type DataShape =
  | "value" | "period_series" | "distribution" | "pair_per_session" | "session_streams"
  | "best_per_duration" | "track" | "categorical";

export type MeasureFn =
  | "sum" | "mean" | "time_weighted_mean" | "median" | "min" | "max" | "count" | "percentile"
  | "rolling_mean" | "change_vs_previous" | "ratio" | "decoupling" | "time_in_range"
  | "time_in_zones" | "distribution" | "best_effort" | "latest";

export type GroupBy = "day" | "week" | "month" | "session" | "tag" | "sport";
export type EmptyBehaviour = "gap" | "explain" | "hide";
export type ColorBy = "none" | "month" | "zone" | "tag";

export interface Recipe {
  readonly schema: "module.recipe/1";
  readonly title: string;
  readonly data: {
    readonly metric: string;
    readonly metric2?: string;
    readonly sessions?: {
      readonly sport?: string;
      readonly environment?: "indoor" | "outdoor" | "any";
      readonly minDuration?: string;
      readonly tags?: readonly string[];
      readonly id?: string;
    };
    readonly where?: {
      readonly metric: string;
      readonly between?: readonly [number, number];
      readonly zone?: number;
      readonly minDwell?: string;
    };
  };
  readonly measure: {
    readonly fn: MeasureFn;
    readonly p?: number;
    readonly window?: "P7D" | "P28D" | "P42D";
    readonly bins?: number;
    readonly durations?: readonly string[];
  };
  readonly group?: { readonly by?: GroupBy; readonly range?: string };
  readonly compare?: "previous_window" | "goal" | "plan";
  readonly goal?: number;
  readonly visual: {
    readonly type: VisualId;
    readonly size: SizeKey;
    readonly colorBy?: ColorBy;
    readonly trendLine?: boolean;
    readonly axisFromZero?: boolean;
  };
  readonly empty?: EmptyBehaviour;
  readonly placement?: Placement;
}

export interface Placement {
  readonly after?: string;
  readonly before?: string;
  readonly replace?: string;
}

export interface SandboxModule {
  readonly title: string;
  readonly code: string;
  /** Description of the approved dataset (what the code receives). */
  readonly dataset: string;
  readonly shareable: boolean;
  readonly lookCheck?: LookCheckResult;
}

export interface LookCheckResult {
  readonly passed: number;
  readonly total: 5;
  readonly items: readonly { readonly id: "contrast" | "palette" | "type" | "bounds" | "readable"; readonly ok: boolean; readonly note: string }[];
}

export type ModuleOrigin = "user" | "template" | "ai";

export interface ModuleRef {
  readonly id: string;
  readonly size: SizeKey;
  readonly tier: "recipe" | "sandbox";
  readonly recipe?: Recipe;
  readonly sandbox?: SandboxModule;
  readonly emphasis?: "normal" | "highlight";
  readonly origin: ModuleOrigin;
  readonly originDetail?: string;
}

export interface DashboardScope {
  readonly sport?: string;
  /** ISO 8601 duration, e.g. P90D */
  readonly range: string;
  readonly devices?: readonly string[];
}

export interface DesignerDashboard {
  readonly id: string;
  readonly name: string;
  readonly scope: DashboardScope;
  readonly modules: readonly ModuleRef[];
  readonly pinnedInJournal: boolean;
  readonly version: number;
  readonly updatedAt: string;
}

export type LayoutOp =
  | { readonly op: "move"; readonly id: string; readonly after?: string; readonly before?: string }
  | { readonly op: "resize"; readonly id: string; readonly size: SizeKey }
  | { readonly op: "remove"; readonly id: string };

export type ValidationCode =
  | "SCHEMA_UNKNOWN_VERSION" | "UNKNOWN_KEY" | "SCHEMA_INVALID"
  | "METRIC_NOT_FOUND" | "METRIC_TYPE_MISMATCH" | "CALC_NOT_ALLOWED" | "VISUAL_SHAPE_MISMATCH"
  | "SIZE_NOT_ALLOWED" | "REQUIREMENT_MISSING" | "TOO_MANY_SERIES" | "TITLE_TOO_LONG"
  | "STYLE_KEY_FORBIDDEN" | "PLACEMENT_INVALID" | "DRAFT_LIMIT_REACHED" | "FIX_ATTEMPTS_EXCEEDED"
  | "LAYOUT_LIMIT";

export type ValidationResult =
  | { readonly ok: true; readonly shape: DataShape }
  | {
      readonly ok: false;
      readonly code: ValidationCode;
      readonly path: string;
      readonly message: string;
      readonly hint?: Readonly<Record<string, unknown>>;
    };

export interface Draft {
  readonly id: string;
  readonly dashboardId: string;
  readonly kind: "module" | "layout";
  readonly source: string;
  readonly prompt?: string;
  readonly module?: ModuleRef;
  readonly layoutDiff?: readonly LayoutOp[];
  readonly placement?: Placement;
  readonly validation: ValidationResult;
  readonly fixAttempts: number;
  readonly receivedAt: string;
  readonly expiresAt: string;
  /** A level-1 request the AI made for this draft (e.g. preview_stats), waiting for the user. */
  readonly pendingRequest?: { readonly tool: "preview_stats"; readonly reason: string };
}

export type CapabilityType = "number_series" | "category_series" | "event" | "text" | "track" | "daily_value";

export interface Capability {
  readonly metric: string;
  readonly label?: string;
  readonly unit?: string;
  readonly type: CapabilityType;
  readonly sampleRate?: string;
  readonly sources: readonly string[];
  readonly zones?: readonly number[];
  readonly aggregation?: "any" | "mean_only";
}

export interface MetricSetting {
  readonly metric: string;
  readonly label?: string;
  readonly unit?: string;
  readonly zones?: readonly number[];
}

export type PermissionLevel = 0 | 1 | 2;

export interface ActivityEntry {
  readonly at: string;
  readonly client: string;
  readonly tool: string;
  readonly level: PermissionLevel;
  readonly outcome: "allowed" | "asked" | "denied" | "draft";
  readonly detail?: string;
}

/** What an AI may see (SPEC §9). Metrics, units and dashboards are always visible. */
export interface AiAccess {
  readonly totals: "ask" | "always" | "never";
  readonly sessions: "ask" | "never";
  readonly notes: "ask" | "never";
}

export interface AiClientGrant {
  readonly client: string;
  /** Standing permission level ("Always for this AI"). Level 2 is never standing. */
  readonly level: 0 | 1;
}

/** Everything the designer persists, in one revisioned file. */
export interface DesignerSnapshot {
  readonly schemaVersion: 2;
  readonly revision: number;
  /** When and by which app version this revision was written (null for files migrated from v1). */
  readonly savedAt: string | null;
  readonly appVersion: string | null;
  readonly dashboards: readonly DesignerDashboard[];
  /** Previous versions per dashboard (newest last), used for Undo. */
  readonly history: Readonly<Record<string, readonly DesignerDashboard[]>>;
  readonly drafts: readonly Draft[];
  /** User-given names/units for unknown fields and zone thresholds for any metric (SPEC §9). */
  readonly metricSettings: readonly MetricSetting[];
  readonly grants: readonly AiClientGrant[];
  readonly activity: readonly ActivityEntry[];
  readonly preferences: { readonly sandboxEnabled: boolean; readonly aiAccess?: AiAccess };
  /** Answers the user allowed (aggregates only), for the desktop MCP companion to pick up. */
  readonly outbox: readonly OutboxEntry[];
}

export interface OutboxEntry {
  readonly draftId: string;
  readonly tool: "preview_stats";
  readonly at: string;
  readonly values: readonly { readonly label: string; readonly value: number | null }[];
}

/** File exchange with the desktop MCP companion (share sheet / document picker). */
export interface DesignerFilePort {
  pickJson(maxBytes: number): Promise<string | null>;
  shareJson(fileName: string, content: string, title: string): Promise<void>;
}

/** One per-session record the on-device engine computes from. Gaps are null, never 0. */
export interface EngineSession {
  readonly id: string;
  readonly sport: string;
  readonly localDate: string;
  readonly startedAt: string;
  readonly durationSeconds: number;
  readonly environment: "indoor" | "outdoor" | "unknown";
  readonly tags: readonly string[];
  readonly notes: string;
  readonly hasTrack: boolean;
  readonly values: Readonly<Record<string, number | null>>;
}

export interface SeriesPoint {
  readonly key: string;
  readonly label: string;
  readonly value: number | null;
  readonly partial?: boolean;
}

export type ModuleData =
  | { readonly shape: "value"; readonly value: number | null; readonly unit?: string; readonly previous?: number | null; readonly goal?: number; readonly trend?: readonly SeriesPoint[] }
  | { readonly shape: "period_series"; readonly unit?: string; readonly series: readonly (readonly SeriesPoint[])[]; readonly goal?: number; readonly headline?: number | null; readonly previous?: number | null }
  | { readonly shape: "distribution"; readonly unit?: string; readonly bins: readonly { readonly label: string; readonly value: number }[]; readonly zoned: boolean; readonly summary?: { readonly min: number; readonly q1: number; readonly median: number; readonly q3: number; readonly max: number } }
  | { readonly shape: "pair_per_session"; readonly xUnit?: string; readonly yUnit?: string; readonly points: readonly { readonly x: number; readonly y: number; readonly month: number }[] }
  | { readonly shape: "categorical"; readonly rows: readonly { readonly label: string; readonly value: number }[]; readonly days?: readonly SeriesPoint[] }
  | { readonly shape: "unsupported"; readonly reason: string };

export type ModuleState =
  | { readonly kind: "ready"; readonly data: ModuleData; readonly caveat: string; readonly subtitle: string }
  | { readonly kind: "no_data"; readonly message: string; readonly subtitle: string }
  | { readonly kind: "device_missing"; readonly metric: string; readonly message: string; readonly subtitle: string }
  | { readonly kind: "broken"; readonly message: string; readonly subtitle: string };

/** "sample": a labelled, generated journal kept in its own files, for trying the designer and the AI connection. */
export type DesignerMode = "personal" | "sample";

/** Pairing with the desktop MCP companion. The key never leaves the phone except when the user copies it. */
export interface DesignerPairing {
  readonly key: string;
  readonly keyId: string;
  readonly createdAt: string;
}

/** Device-level designer settings, shared by personal and sample mode. */
export interface DesignerDevice {
  readonly revision: number;
  readonly mode: DesignerMode;
  readonly pairing: DesignerPairing | null;
  /** Ids of draft files already imported (newest last), so a copied file cannot be replayed. */
  readonly imported: readonly string[];
}

/** One stored revision of the designer file, for "Restore an earlier save". */
export interface DesignerSave {
  readonly revision: number;
  readonly savedAt: string | null;
  readonly appVersion: string | null;
  readonly schemaVersion: number;
  readonly dashboards: number;
  readonly modules: number;
}

export interface DesignerPort {
  mode(): Promise<DesignerMode>;
  setMode(mode: DesignerMode): Promise<void>;
  load(): Promise<DesignerSnapshot>;
  capabilities(): Promise<readonly Capability[]>;
  sessions(): Promise<readonly EngineSession[]>;
  save(next: DesignerSnapshot): Promise<DesignerSnapshot>;
  /** The app version written into saves and shared with the companion. */
  readonly appVersion: string;
  device(): Promise<DesignerDevice>;
  pair(): Promise<DesignerPairing>;
  unpair(): Promise<void>;
  /** Records an imported draft file id; false when it was imported before. */
  markImported(id: string): Promise<boolean>;
  /** Earlier saves of the current file (newest first), each still readable. */
  saves(): Promise<readonly DesignerSave[]>;
  /** Writes an earlier save back as the newest revision. The save it replaces stays in the list. */
  restore(revision: number): Promise<DesignerSnapshot>;
}
