import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  DashboardModuleSchema,
  RuleProposalSchema,
  TrainingRuleSchema,
  WorkoutTelemetrySchema,
} from "../backend/contracts/controlFirst";

const ids = {
  athlete: "00000000-0000-4000-8000-000000000001",
  coach: "00000000-0000-4000-8000-000000000002",
  workout: "00000000-0000-4000-8000-000000000003",
  rule: "00000000-0000-4000-8000-000000000004",
  proposal: "00000000-0000-4000-8000-000000000005",
  dashboard: "00000000-0000-4000-8000-000000000006",
  history: "00000000-0000-4000-8000-000000000007",
  coachLink: "00000000-0000-4000-8000-000000000008",
  schedule: "00000000-0000-4000-8000-000000000009",
  coachWorkout: "00000000-0000-4000-8000-00000000000a",
  chart: "00000000-0000-4000-8000-00000000000b",
  scheduleWidget: "00000000-0000-4000-8000-00000000000c",
};

function envelope(id: string, status: string, owner_id = ids.athlete) {
  return { id, owner_id, schema_version: 1, version: 1, status };
}

const start = "2026-12-14T10:00:00Z";
const end = "2026-12-14T11:00:00Z";
const workoutInput = {
  ...envelope(ids.workout, "completed"),
  sport: "cycling",
  started_at: start,
  ended_at: end,
  time_zone: "Europe/Amsterdam",
  timestamps: [start, "2026-12-14T10:30:00Z", end],
  streams: { power: [0, null, 225] },
  stream_units: { power: "W" },
};
const ruleInput = {
  ...envelope(ids.rule, "draft"),
  title: "Cycling target progression",
  sport: "cycling",
  match: "all",
  conditions: [
    { metric: "avg_hr", operator: "lt", unit: "bpm", value: 130 },
    { metric: "avg_power", operator: "gte", unit: "W", value: { parameter: "target_power" } },
  ],
  action: { kind: "adjustment", target: "next_session_power", delta: { value: 5, unit: "W" } },
};
const proposalInput = {
  ...envelope(ids.proposal, "pending"),
  rule_id: ids.rule,
  rule_version: 1,
  workout_id: ids.workout,
  workout_version: 1,
  proposed_at: end,
  action: ruleInput.action,
};
const chart = {
  id: ids.chart,
  title: "Heart rate",
  kind: "metric_trend_chart",
  metric: "avg_hr",
  unit: "bpm",
  is_locked: true,
  position: { x: 0, y: 0, width: 6, height: 3 },
  required_streams: ["hr"],
  interactive_controls: { timeframe: "30d" },
  rule_bindings: [{ rule_id: ids.rule, metric: "avg_hr", unit: "bpm", display: "reference_line" }],
};
const scheduleWidget = {
  id: ids.scheduleWidget,
  title: "Schedule",
  kind: "editable_schedule",
  position: { x: 6, y: 0, width: 6, height: 3 },
};
const dashboardInput = {
  ...envelope(ids.dashboard, "draft"),
  title: "My cycling dashboard",
  visibility: "private",
  widgets: [chart, scheduleWidget],
  locked_widget_ids: [ids.chart],
  mobile_order: [ids.scheduleWidget, ids.chart],
};

test("dashboard contracts keep reviewable layout, rule references and interactive controls separate", () => {
  const dashboard = DashboardModuleSchema.parse(dashboardInput);
  assert.deepEqual(dashboard.mobile_order, [ids.scheduleWidget, ids.chart]);
  assert.equal(dashboard.widgets[0]?.rule_bindings[0]?.rule_id, ids.rule);
  assert.equal(Object.isFrozen(dashboard.widgets[0]?.rule_bindings[0]), true);
  assert.equal(Object.isFrozen(dashboard.widgets[1]?.rule_bindings), true);
  const badDashboards = [
    { ...dashboardInput, widgets: [{ ...chart, html: "<h1>Unsafe</h1>" }, scheduleWidget] },
    { ...dashboardInput, widgets: [{ ...chart, interactive_controls: { rule_id: ids.rule } }, scheduleWidget] },
    { ...dashboardInput, widgets: [{ ...chart, rule_bindings: [{ ...chart.rule_bindings[0], value: 140 }] }, scheduleWidget] },
    { ...dashboardInput, widgets: [chart, { ...scheduleWidget, position: { ...scheduleWidget.position, x: 5 } }] },
    { ...dashboardInput, widgets: [chart, { ...scheduleWidget, position: { ...scheduleWidget.position, x: 7 } }] },
    { ...dashboardInput, widgets: [chart, { ...scheduleWidget, position: { ...scheduleWidget.position, width: 5 } }] },
    { ...dashboardInput, widgets: [chart, { ...scheduleWidget, id: ids.chart.toUpperCase() }] },
    { ...dashboardInput, locked_widget_ids: [] },
    { ...dashboardInput, mobile_order: [ids.chart, ids.chart] },
  ];
  for (const candidate of badDashboards) assert.equal(DashboardModuleSchema.safeParse(candidate).success, false);
  assert.deepEqual(DashboardModuleSchema.parse({ ...dashboardInput, locked_widget_ids: [ids.chart.toUpperCase()] }).locked_widget_ids, [ids.chart]);
});

test("training rules and proposal decisions require eligible actions, target units and explicit owner approval", () => {
  assert.deepEqual(TrainingRuleSchema.parse(ruleInput).suppress_on_tags, ["sick", "fatigued", "off_day"]);
  assert.equal(TrainingRuleSchema.safeParse({ ...ruleInput, version: 2_147_483_648 }).success, false);
  assert.equal(TrainingRuleSchema.safeParse({ ...ruleInput, action: { ...ruleInput.action, delta: { value: 5, unit: "bpm" } } }).success, false);
  assert.equal(RuleProposalSchema.parse(proposalInput).status, "pending");
  assert.equal(RuleProposalSchema.safeParse({ ...proposalInput, approved_by: ids.athlete }).success, false);
  const approved = { ...proposalInput, status: "approved", approved_by: ids.athlete, approved_at: end, approved_value: { value: 205, unit: "W" } };
  assert.equal(RuleProposalSchema.parse(approved).status, "approved");
  assert.equal(RuleProposalSchema.safeParse({ ...approved, approved_by: ids.coach }).success, false);
  assert.equal(RuleProposalSchema.safeParse({ ...approved, approved_value: { value: 205, unit: "s_per_km" } }).success, false);
  const overridden = { ...proposalInput, status: "overridden", overridden_by: ids.athlete, overridden_at: end, override: { decision: "keep" } };
  assert.equal(RuleProposalSchema.parse(overridden).status, "overridden");
  assert.equal(RuleProposalSchema.safeParse({ ...overridden, override: { decision: "set_value", value: -5, unit: "W" } }).success, false);
});

test("workout telemetry preserves zero and missing values and validates alignment and units", () => {
  assert.deepEqual(WorkoutTelemetrySchema.parse(workoutInput).streams, workoutInput.streams);
  assert.equal(WorkoutTelemetrySchema.safeParse({ ...workoutInput, timestamps: [], streams: {}, stream_units: {} }).success, true);
  assert.equal(WorkoutTelemetrySchema.safeParse({ ...workoutInput, timestamps: [start, start, end] }).success, false);
  assert.equal(WorkoutTelemetrySchema.safeParse({ ...workoutInput, streams: { power: [0, NaN, 225] } }).success, false);
  assert.equal(WorkoutTelemetrySchema.safeParse({ ...workoutInput, streams: { power: [0, null] } }).success, false);
  assert.equal(WorkoutTelemetrySchema.safeParse({ ...workoutInput, stream_units: { power: "rpm" } }).success, false);
  assert.equal(WorkoutTelemetrySchema.safeParse({ ...workoutInput, notes: "bad\u0000text" }).success, false);
  assert.equal(WorkoutTelemetrySchema.safeParse({ ...workoutInput, tags: ["bad\uD800text"] }).success, false);
  assert.equal(WorkoutTelemetrySchema.safeParse({ ...workoutInput, notes: "Cycling 🚲" }).success, true);
  assert.equal(WorkoutTelemetrySchema.safeParse({
    ...workoutInput, streams: { gps_lat: [0, null, 1] }, stream_units: { gps_lat: "deg" },
  }).success, false);
  assert.equal(WorkoutTelemetrySchema.safeParse({
    ...workoutInput, streams: { x_temperature: [20, 21, null] }, stream_units: { x_temperature: "C" },
  }).success, true);
});

test("a failed migration leaves the target database untouched after rollback", async (context) => {
  const sql = await readFile("backend/migrations/001_control_first.sql", "utf8");
  const db = new PGlite();
  context.after(() => db.close());
  await assert.rejects(db.exec(sql.replace("COMMIT;", "SELECT 1 / 0; COMMIT;")), { code: "22012" });
  await db.exec("ROLLBACK");
  assert.deepEqual((await db.query("SELECT to_regclass('public.users') AS users")).rows, [{ users: null }]);
  await db.exec(sql);
});

test("PostgreSQL applies all eight Phase 1 tables and preserves owner boundaries", async (context) => {
  const sql = await readFile("backend/migrations/001_control_first.sql", "utf8");
  const db = new PGlite();
  context.after(() => db.close());
  await db.exec(sql);

  const { rows } = await db.query<{ table_name: string }>(`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name
  `);
  assert.deepEqual(rows.map((row) => row.table_name), [
    "coach_links", "dashboard_modules", "dashboard_versions", "rule_proposals",
    "scheduled_workouts", "training_rules", "users", "workouts",
  ]);
  await db.query("INSERT INTO users (id) VALUES ($1), ($2)", [ids.athlete, ids.coach]);
  const link = "INSERT INTO coach_links (id, coach_id, athlete_id) VALUES ($1, $2, $3)";
  await assert.rejects(db.query(link, [ids.coachLink, ids.athlete, ids.athlete]), { code: "23514" });
  await db.query(link, [ids.coachLink, ids.coach, ids.athlete]);

  const workoutInsert = `INSERT INTO workouts (id, owner_id, version, streams, document)
    VALUES ($1, $2, 1, $3, $4)`;
  for (const invalid of [{ power: { x: 5 } }, { power: [[5]] }, { power: ["5"] }]) {
    await assert.rejects(db.query(workoutInsert, [
      ids.workout, ids.athlete, invalid, { ...envelope(ids.workout, "completed"), streams: invalid },
    ]), { code: "23514" });
  }
  const workout = WorkoutTelemetrySchema.parse(workoutInput);
  const { streams } = workout;
  await assert.rejects(db.query(workoutInsert, [
    ids.workout, ids.athlete, streams, { ...workout, owner_id: null },
  ]), { code: "23514" });
  await db.query(workoutInsert, [ids.workout, ids.athlete, streams, workout]);
  assert.deepEqual((await db.query("SELECT streams FROM workouts")).rows, [{ streams }]);
  await db.query(workoutInsert, [
    ids.coachWorkout, ids.coach, {}, { ...envelope(ids.coachWorkout, "completed", ids.coach), streams: {} },
  ]);

  await db.query("INSERT INTO scheduled_workouts (id, owner_id, version, document) VALUES ($1, $2, 1, $3)", [
    ids.schedule, ids.athlete, envelope(ids.schedule, "draft"),
  ]);
  const rule = TrainingRuleSchema.parse(ruleInput);
  await db.query("INSERT INTO training_rules (id, owner_id, version, document) VALUES ($1, $2, 1, $3)", [
    ids.rule, ids.athlete, rule,
  ]);
  const proposalInsert = `INSERT INTO rule_proposals (id, owner_id, rule_id, workout_id, version, document)
    VALUES ($1, $2, $3, $4, 1, $5)`;
  const proposal = RuleProposalSchema.parse(proposalInput);
  await assert.rejects(db.query(proposalInsert, [
    ids.proposal, ids.coach, ids.rule, ids.coachWorkout,
    { ...proposal, owner_id: ids.coach, workout_id: ids.coachWorkout },
  ]), { code: "23503", constraint: "rule_proposals_owned_rule" });
  await assert.rejects(db.query(proposalInsert, [
    ids.proposal, ids.athlete, ids.rule, ids.coachWorkout,
    { ...proposal, workout_id: ids.coachWorkout },
  ]), { code: "23503", constraint: "rule_proposals_owned_workout" });
  await db.query(proposalInsert, [ids.proposal, ids.athlete, ids.rule, ids.workout, proposal]);

  const dashboard = DashboardModuleSchema.parse(dashboardInput);
  await db.query("INSERT INTO dashboard_modules (id, owner_id, version, locked_widget_ids, document) VALUES ($1, $2, 1, $3, $4)", [
    ids.dashboard, ids.athlete, dashboard.locked_widget_ids, dashboard,
  ]);
  const versionInsert = `INSERT INTO dashboard_versions (id, owner_id, dashboard_id, version, document)
    VALUES ($1, $2, $3, 1, $4)`;
  await assert.rejects(db.query(versionInsert, [
    ids.history, ids.coach, ids.dashboard, { ...dashboard, owner_id: ids.coach },
  ]), { code: "23503" });
  await assert.rejects(db.query(versionInsert, [
    ids.history, ids.athlete, ids.dashboard, { ...dashboard, visibility: null },
  ]), { code: "23514" });
  await db.query(versionInsert, [ids.history, ids.athlete, ids.dashboard, dashboard]);
  const result = await db.query(`SELECT
    (SELECT document FROM workouts WHERE id = $1) AS workout,
    (SELECT document FROM training_rules WHERE id = $2) AS rule,
    (SELECT document FROM rule_proposals WHERE id = $3) AS proposal,
    (SELECT document FROM dashboard_modules WHERE id = $4) AS dashboard,
    (SELECT document FROM dashboard_versions WHERE id = $5) AS snapshot`,
  [ids.workout, ids.rule, ids.proposal, ids.dashboard, ids.history]);
  assert.deepEqual(result.rows, [{ workout, rule, proposal, dashboard, snapshot: dashboard }]);
  await assert.rejects(db.query(versionInsert, [ids.coachLink, ids.athlete, ids.dashboard, dashboard]), { code: "23505" });
  await assert.rejects(db.query("DELETE FROM users WHERE id = $1", [ids.athlete]), { code: "23001" });
});
