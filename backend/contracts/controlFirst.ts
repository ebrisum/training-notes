import { z } from "zod";

/** Phase 1 data contracts only. Parsing never executes expressions, reads records,
 * authorizes an owner, installs a draft, evaluates a rule, or persists a document.
 * Cross-document ownership and protected-field patch checks belong to the later
 * authenticated service; a UUID/reference passing here is not an access grant.
 */
// Canonical UUID spelling keeps membership/ownership checks consistent with PostgreSQL uuid::text.
const Uuid = z.string().uuid().transform((value) => value.toLowerCase());
const Version = z.number().int().min(1).max(2_147_483_647);
const Finite = z.number().finite();
const Nonnegative = Finite.min(0);
const Sport = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/);
/** PostgreSQL text/JSONB cannot store U+0000 or lone UTF-16 surrogates. Preserve
 * legitimate Unicode (including supplementary-plane emoji), not just ASCII.
 */
function isPostgresText(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code === 0) return false;
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(++index);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
    } else if (code >= 0xdc00 && code <= 0xdfff) return false;
  }
  return true;
}
const Label = z.string().trim().min(1).max(100).regex(/^[^\u0000-\u001f\u007f]*$/u)
  .refine(isPostgresText, "Expected well-formed Unicode text without U+0000");
const Metric = z.enum([
  "avg_hr", "avg_power", "pace", "duration", "hr", "power", "cadence",
  "distance", "speed", "elevation",
]);
const Unit = z.enum(["bpm", "W", "s_per_km", "s", "rpm", "m", "m_per_s", "deg", "percent", "count", "unitless", "ms", "C"]);

/** UTC millisecond timestamps; optional .000 is equivalent. Reject normalized
 * invalid dates, offsets and sub-millisecond instants rather than rounding them.
 */
const Instant = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/).refine((value) => {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() ===
    (value.includes(".") ? value : value.replace("Z", ".000Z"));
}, "Expected a valid UTC timestamp with millisecond precision");

const metricUnits = {
  avg_hr: "bpm", avg_power: "W", pace: "s_per_km", duration: "s", hr: "bpm",
  power: "W", cadence: "rpm", distance: "m", speed: "m_per_s", elevation: "m",
} as const;
const metricStreams = {
  avg_hr: "hr", avg_power: "power", pace: "pace", duration: null, hr: "hr",
  power: "power", cadence: "cadence", distance: "distance", speed: "speed", elevation: "elevation",
} as const;
const streamUnits = {
  gps_lat: "deg", gps_lng: "deg", distance: "m", pace: "s_per_km", hr: "bpm",
  power: "W", cadence: "rpm", elevation: "m", speed: "m_per_s",
} as const;
const StreamId = z.string().refine((value) => Object.hasOwn(streamUnits, value) || /^x_[a-z][a-z0-9_]{0,47}$/.test(value),
  "Expected an approved stream or a namespaced x_* extension");

const root = { schema_version: z.literal(1), id: Uuid, owner_id: Uuid, version: Version };
const conditions = {
  operator: z.enum(["lt", "lte", "eq", "gte", "gt"]),
};
const Condition = z.discriminatedUnion("metric", [
  z.strictObject({ ...conditions, metric: z.literal("avg_hr"), unit: z.literal("bpm"), value: Nonnegative }),
  z.strictObject({ ...conditions, metric: z.literal("avg_power"), unit: z.literal("W"), value: z.union([
    Finite, z.strictObject({ parameter: z.literal("target_power") }),
  ]) }),
  z.strictObject({ ...conditions, metric: z.literal("pace"), unit: z.literal("s_per_km"), value: Finite.positive() }),
  z.strictObject({ ...conditions, metric: z.literal("duration"), unit: z.literal("s"), value: Nonnegative }),
]);
const PowerAction = z.strictObject({
  kind: z.literal("adjustment"), target: z.literal("next_session_power"),
  delta: z.strictObject({ value: Finite.refine((value) => value !== 0, "Delta must be nonzero"), unit: z.enum(["W", "percent"]) }),
});
const PaceAction = z.strictObject({
  kind: z.literal("adjustment"), target: z.literal("next_session_pace"),
  delta: z.strictObject({ value: Finite.refine((value) => value !== 0, "Delta must be nonzero"), unit: z.enum(["s_per_km", "percent"]) }),
});
const AdjustmentAction = z.discriminatedUnion("target", [PowerAction, PaceAction]);
const AlertAction = z.strictObject({ kind: z.literal("alert"), target: z.literal("load_alert"), message: Label });
const RuleAction = z.union([AdjustmentAction, AlertAction]);

export const TrainingRuleSchema = z.strictObject({
  ...root,
  title: Label,
  status: z.enum(["draft", "active", "paused", "archived"]),
  sport: Sport,
  match: z.literal("all"),
  conditions: z.array(Condition).min(1).max(8),
  action: RuleAction,
  /** Defaults are a data policy, not execution. Phase 2 must enforce suppression. */
  suppress_on_tags: z.array(z.enum(["sick", "fatigued", "off_day"])).max(3)
    .refine((values) => new Set(values).size === values.length, "Duplicate suppression tag")
    .default(["sick", "fatigued", "off_day"]),
});
export type TrainingRule = z.infer<typeof TrainingRuleSchema>;

/** Interactive controls contain presentation choices only. No rule IDs, targets,
 * thresholds or arbitrary expressions are accepted in this object.
 */
export const InteractiveControlsSchema = z.strictObject({
  timeframe: z.enum(["7d", "30d", "90d"]).optional(),
  sport_filter: z.union([z.literal("all"), Sport]).optional(),
  metric_overlay: z.union([z.literal("none"), Metric]).optional(),
  smoothing: z.enum(["none", "moving_average_3", "moving_average_7"]).optional(),
});
export type InteractiveControls = z.infer<typeof InteractiveControlsSchema>;

/** Binding output is frozen; changing a reference requires the protected service
 * workflow. There is intentionally no editable threshold/value in a binding.
 */
export const RuleBindingSchema = z.strictObject({
  rule_id: Uuid,
  metric: z.enum(["avg_hr", "avg_power", "pace", "duration"]),
  unit: Unit,
  display: z.enum(["reference_line", "annotation"]),
}).superRefine((value, context) => {
  if (value.unit !== metricUnits[value.metric]) context.addIssue({ code: "custom", path: ["unit"], message: "Rule binding metric and unit differ" });
}).readonly();
export type RuleBinding = z.infer<typeof RuleBindingSchema>;

const Position = z.strictObject({
  x: z.number().int().min(0).max(11),
  y: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 4),
  width: z.number().int(),
  height: z.number().int(),
}).superRefine((value, context) => {
  const supported = (value.height === 2 && (value.width === 3 || value.width === 4)) ||
    (value.width === 6 && value.height === 3) || (value.width === 12 && value.height === 4);
  if (!supported) context.addIssue({ code: "custom", message: "Unsupported widget size; use 3x2, 4x2, 6x3 or 12x4" });
  if (value.x + value.width > 12) context.addIssue({ code: "custom", path: ["x"], message: "Widget is outside the 12-column grid" });
});
const widget = {
  id: Uuid,
  title: Label,
  is_locked: z.boolean().default(false),
  position: Position,
  required_streams: z.array(StreamId).max(32).refine((values) => new Set(values).size === values.length, "Duplicate required stream").default([]),
  interactive_controls: InteractiveControlsSchema.default({}),
  rule_bindings: z.array(RuleBindingSchema).max(16).refine((values) => new Set(values.map((value) => `${value.rule_id}:${value.metric}:${value.display}`)).size === values.length,
    "Duplicate rule binding").default([]).readonly(),
};
export const DashboardWidgetSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...widget, kind: z.literal("rule_proposal_card") }),
  z.strictObject({ ...widget, kind: z.literal("editable_schedule") }),
  z.strictObject({ ...widget, kind: z.literal("metric_trend_chart"), metric: Metric, unit: Unit }),
  z.strictObject({ ...widget, kind: z.literal("kpi_card"), metric: Metric, unit: Unit }),
  z.strictObject({ ...widget, kind: z.literal("sensor_correlation_chart"), x_metric: Metric, x_unit: Unit, y_metric: Metric, y_unit: Unit }),
  z.strictObject({ ...widget, kind: z.literal("zone_breakdown"), metric: z.enum(["hr", "power", "pace"]), unit: Unit, boundaries: z.array(Finite).min(2).max(12) }),
]).superRefine((value, context) => {
  const metrics = value.kind === "sensor_correlation_chart"
    ? [{ metric: value.x_metric, unit: value.x_unit, path: "x_unit" }, { metric: value.y_metric, unit: value.y_unit, path: "y_unit" }]
    : "metric" in value ? [{ metric: value.metric, unit: value.unit, path: "unit" }] : [];
  for (const item of metrics) {
    if (item.unit !== metricUnits[item.metric]) context.addIssue({ code: "custom", path: [item.path], message: "Widget metric and unit differ" });
    const stream = metricStreams[item.metric];
    if (stream !== null && !value.required_streams.includes(stream)) context.addIssue({ code: "custom", path: ["required_streams"], message: `Metric requires stream ${stream}` });
  }
  if (value.kind === "sensor_correlation_chart" && value.x_metric === value.y_metric)
    context.addIssue({ code: "custom", path: ["y_metric"], message: "Choose two distinct correlation metrics" });
  if (value.kind === "zone_breakdown" && value.boundaries.some((boundary, index) =>
    boundary < 0 || (index > 0 && boundary <= value.boundaries[index - 1]!)))
    context.addIssue({ code: "custom", path: ["boundaries"], message: "Zone boundaries must be nonnegative and strictly increasing" });
});
export type DashboardWidget = z.infer<typeof DashboardWidgetSchema>;

export const DashboardModuleSchema = z.strictObject({
  ...root,
  title: Label,
  status: z.enum(["draft", "active", "archived"]),
  visibility: z.enum(["private", "coach_template"]),
  widgets: z.array(DashboardWidgetSchema).max(12),
  locked_widget_ids: z.array(Uuid).max(12),
  /** An exact permutation of widget IDs; single-column rendering uses this order. */
  mobile_order: z.array(Uuid).max(12),
}).superRefine((value, context) => {
  const ids = new Set(value.widgets.map((item) => item.id));
  if (ids.size !== value.widgets.length) context.addIssue({ code: "custom", path: ["widgets"], message: "Duplicate widget ID" });
  const locked = new Set(value.locked_widget_ids);
  if (locked.size !== value.locked_widget_ids.length || [...locked].some((id) => !ids.has(id)) ||
    value.widgets.some((item) => item.is_locked !== locked.has(item.id)))
    context.addIssue({ code: "custom", path: ["locked_widget_ids"], message: "Locked references must exactly match locked widgets" });
  if (value.mobile_order.length !== ids.size || new Set(value.mobile_order).size !== ids.size || value.mobile_order.some((id) => !ids.has(id)))
    context.addIssue({ code: "custom", path: ["mobile_order"], message: "Mobile order must contain each widget ID exactly once" });
  for (let left = 0; left < value.widgets.length; left++) {
    const a = value.widgets[left]!.position;
    for (let right = left + 1; right < value.widgets.length; right++) {
      const b = value.widgets[right]!.position;
      if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height)
        context.addIssue({ code: "custom", path: ["widgets", right, "position"], message: "Widget placements overlap" });
    }
  }
});
export type DashboardModule = z.infer<typeof DashboardModuleSchema>;

const proposal = {
  ...root,
  rule_id: Uuid,
  rule_version: Version,
  workout_id: Uuid,
  workout_version: Version,
  proposed_at: Instant,
};
const ApprovedValue = z.discriminatedUnion("unit", [
  z.strictObject({ value: Nonnegative, unit: z.literal("W") }),
  z.strictObject({ value: Finite.positive(), unit: z.literal("s_per_km") }),
]);
const Keep = z.strictObject({ decision: z.literal("keep") });
const SetValue = z.strictObject({ decision: z.literal("set_value"), value: Finite, unit: z.enum(["W", "s_per_km"]) });

/** Status-specific objects prohibit approval fields on pending/overridden documents
 * and require explicit accepted values for adjustment approvals, but not alerts.
 */
export const RuleProposalSchema = z.union([
  z.strictObject({ ...proposal, status: z.literal("pending"), action: RuleAction }),
  z.strictObject({ ...proposal, status: z.literal("approved"), action: AdjustmentAction, approved_at: Instant, approved_by: Uuid, approved_value: ApprovedValue }),
  z.strictObject({ ...proposal, status: z.literal("approved"), action: AlertAction, approved_at: Instant, approved_by: Uuid }),
  z.strictObject({ ...proposal, status: z.literal("overridden"), action: AdjustmentAction, overridden_at: Instant, overridden_by: Uuid, override: z.union([Keep, SetValue]) }),
  z.strictObject({ ...proposal, status: z.literal("overridden"), action: AlertAction, overridden_at: Instant, overridden_by: Uuid, override: Keep }),
]).superRefine((value, context) => {
  if (value.status === "approved") {
    if (value.approved_by !== value.owner_id) context.addIssue({ code: "custom", path: ["approved_by"], message: "The owner must approve their proposal" });
    if (Date.parse(value.approved_at) < Date.parse(value.proposed_at)) context.addIssue({ code: "custom", path: ["approved_at"], message: "Approval predates proposal" });
    if (value.action.kind === "adjustment" && "approved_value" in value &&
      value.approved_value.unit !== (value.action.target === "next_session_power" ? "W" : "s_per_km"))
      context.addIssue({ code: "custom", path: ["approved_value", "unit"], message: "Approval value has the wrong target unit" });
  }
  if (value.status === "overridden") {
    if (value.overridden_by !== value.owner_id) context.addIssue({ code: "custom", path: ["overridden_by"], message: "The owner must override their proposal" });
    if (Date.parse(value.overridden_at) < Date.parse(value.proposed_at)) context.addIssue({ code: "custom", path: ["overridden_at"], message: "Override predates proposal" });
    if (value.override.decision === "set_value" && (value.action.kind !== "adjustment" ||
      value.override.unit !== (value.action.target === "next_session_power" ? "W" : "s_per_km") ||
      (value.override.unit === "W" ? value.override.value < 0 : value.override.value <= 0)))
      context.addIssue({ code: "custom", path: ["override"], message: "Override requires a valid value in the target unit" });
  }
});
export type RuleProposal = z.infer<typeof RuleProposalSchema>;

/** Telemetry policy:
 * - One explicit UTC timestamp axis, strictly ascending, within [started_at, ended_at].
 * - Every stream has exactly one number|null per timestamp. Missing is null, never 0;
 *   no interpolation, carry-forward or resampling occurs while parsing.
 * - Standard streams use canonical units; x_* numeric streams require declared units.
 * - GPS coordinates must exist as a pair with matching null masks.
 * - Empty timestamps/streams allow manual or sensor-free completed workouts.
 * - The sample/stream caps bound document resources, not workout duration.
 */
export const WorkoutTelemetrySchema = z.strictObject({
  ...root,
  status: z.literal("completed"),
  sport: Sport,
  started_at: Instant,
  ended_at: Instant,
  time_zone: z.string().min(1).max(100).refine((value) => {
    try { new Intl.DateTimeFormat("en", { timeZone: value }).format(0); return true; }
    catch { return false; }
  }, "Expected an IANA timezone"),
  timestamps: z.array(Instant).max(200_000),
  streams: z.record(StreamId, z.array(Finite.nullable()).max(200_000)),
  stream_units: z.record(StreamId, Unit),
  tags: z.array(z.string().trim().min(1).max(80).refine(isPostgresText, "Expected well-formed Unicode tag without U+0000"))
    .max(20).refine((values) => new Set(values).size === values.length, "Duplicate tag").default([]),
  notes: z.string().max(100_000).refine(isPostgresText, "Expected well-formed Unicode notes without U+0000").default(""),
}).superRefine((value, context) => {
  const start = Date.parse(value.started_at);
  const end = Date.parse(value.ended_at);
  if (end < start) context.addIssue({ code: "custom", path: ["ended_at"], message: "Workout ends before it starts" });
  let previous = -Infinity;
  value.timestamps.forEach((instant, index) => {
    const current = Date.parse(instant);
    if (current < start || current > end || current <= previous)
      context.addIssue({ code: "custom", path: ["timestamps", index], message: "Timestamps must be strictly ascending within the workout" });
    previous = current;
  });
  const streams = Object.keys(value.streams);
  const units = Object.keys(value.stream_units);
  if (streams.length > 32 || units.length !== streams.length || units.some((key) => !Object.hasOwn(value.streams, key)))
    context.addIssue({ code: "custom", path: ["stream_units"], message: "Declare exactly one unit for each of at most 32 streams" });
  for (const id of streams) {
    const samples = value.streams[id]!;
    if (samples.length !== value.timestamps.length) context.addIssue({ code: "custom", path: ["streams", id], message: "Stream is not aligned to the timestamp axis" });
    if (Object.hasOwn(streamUnits, id) && value.stream_units[id] !== streamUnits[id as keyof typeof streamUnits])
      context.addIssue({ code: "custom", path: ["stream_units", id], message: "Standard stream has a noncanonical unit" });
    for (let index = 0; index < samples.length; index++) {
      const sample = samples[index];
      if (sample === null || sample === undefined) continue;
      if ((id === "gps_lat" && Math.abs(sample) > 90) || (id === "gps_lng" && Math.abs(sample) > 180) ||
        (["distance", "hr", "cadence", "speed"].includes(id) && sample < 0) || (id === "pace" && sample <= 0))
        context.addIssue({ code: "custom", path: ["streams", id, index], message: "Invalid standard stream sample" });
    }
  }
  const latitude = value.streams.gps_lat;
  const longitude = value.streams.gps_lng;
  if (!!latitude !== !!longitude || (latitude && longitude && latitude.some((sample, index) => (sample === null) !== (longitude[index] === null))))
    context.addIssue({ code: "custom", path: ["streams"], message: "GPS latitude/longitude must be paired with matching null masks" });
});
export type WorkoutTelemetry = z.infer<typeof WorkoutTelemetrySchema>;
