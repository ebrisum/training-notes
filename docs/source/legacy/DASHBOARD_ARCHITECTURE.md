# Training Notes — Modular Dashboard Architecture
Version 0.1 · Proposed implementation specification

## 1. Product contract
The journal remains the default. Dashboards are optional named collections of modules, opened from Journal > Dashboards. Users can create, duplicate, reorder, resize, pin, export and delete dashboards without changing source data. An optional pinned dashboard shortcut is not a new permanent tab. Modules are declarative configurations, never generated code. AI is optional and used at authoring time only; all subsequent calculations and rendering run locally, offline. The core recording engine never depends on dashboard state.

## 2. Architecture
Source files (Markdown/FIT/CSV and daily notes) → existing rebuildable SQLite index → typed data adapter → metric registry → validated query planner → local calculation engine → module renderer → dashboard. Use the existing index and add versioned derived caches or typed views only where measured necessary. No second source of truth. A metric definition is trusted application code, not a user-supplied expression. Separate visualization from query semantics. All modules use DESIGN.md tokens.

Suggested directories:
```
src/features/dashboards/
  schema/{dashboard,module,query}.ts
  registry/{metrics,dimensions,operations,templates}.ts
  engine/{validate,plan,execute,aggregate,join,cache}.ts
  renderers/{Metric,Trend,Bars,Scatter,Distribution,Table,Timeline,ZoneBreakdown,NoteList,Progress}.tsx
  editor/{DashboardEditor,ModuleEditor,TemplatePicker,ImportPreview}.tsx
  store/{DashboardStore,Migration}.ts
  mcp/{manifest,tools}.ts
```
Store in `TrainingNotes/dashboards/<uuid>.json`; optional `modules/<uuid>.json` for reusable exports. Dashboard modules are embedded snapshots in v1, not live references, to avoid accidental edits across dashboards. Atomic writes; schema versions and migrations; unknown versions rejected without modifying originals.

## 3. Data grains and join rules
| Dataset | Grain | Fields (examples) |
|---|---|---|
| sessions | one session | id, sport, setting, start, duration, distance, avg HR, avg power, pace, tags, RPE |
| daily | one local calendar day | sleep minutes, resting HR, HRV RMSSD, mood, source |
| laps | one lap within session | duration, average HR/power, speed, distance |
| streams | timestamped samples per session/channel | HR, power, cadence, speed, GPS, altitude |
| moments | detected event within session | type, elapsed time, detail, algorithm version |
| plans (later) | planned workout | targets, duration, linked session id |

MVP queries use session and daily summaries. Laps/streams and advanced metrics are a later capability unless already implemented reliably. Join daily to sessions by explicit local session date or signed day offset, after daily source reconciliation; never many-to-many join raw streams to daily records. For daily training volume versus sleep, aggregate sessions to day first, then join daily. Distinguish previous night (sleep end date), same-day and next-day outcomes. Timezone stored with session; date grouping uses dashboard timezone defaulting to local zone. Weeks start Monday by default; calendar windows are half-open. Missing is null, never zero except known zero counts/volume. Do not imply missing days are rest days unless coverage is known.

## 4. Metric registry (initial candidates)
Each entry declares `id`, label, unit, grain, sports, dependencies, aggregation allowlist, weighting rule, precision, formula version, minimum coverage, and availability. Publish only implemented metrics; the AI must use returned IDs. Registry examples:
| ID | Unit | Grain | Allowed aggregation / meaning |
|---|---|---|---|
| session.count | count | session | count |
| session.duration | min | session | sum, mean, median |
| session.distance | km | session | sum, mean, median; compatible sport filter |
| session.hr_avg | bpm | session | mean, median, weighted_mean by valid HR duration |
| session.power_avg | W | session | mean, median, weighted_mean by valid power duration; cycling initially |
| session.speed_avg | km/h | session | mean, median; cycling initially |
| session.pace_avg | s/km | session | median, mean, weighted_mean by distance; running; display min/km |
| session.cadence_avg | rpm | session | mean, median; cycling initially |
| session.rpe | 1–10 | session | mean, median |
| session.efficiency | W/bpm | session | mean, median; avg power / avg HR from valid overlapping samples; cycling |
| session.decoupling | % | session | mean, median; only eligible steady segments; later |
| daily.sleep | min | day | mean, median, sum |
| daily.hrv | ms | day | mean, median |
| daily.rest_hr | bpm | day | mean, median |

Registry is authoritative. Example IDs/formulas above are proposed, not a claim they are currently implemented. Never compute a combined cycling/running pace, sum HR, average averages without specifying semantics, or silently substitute speed for power. Derived ratios require positive denominator and valid overlap. Distinguish normalized power efficiency from average-power efficiency with different metric IDs. Record sensor source and formula version. No invented proprietary training load score; duration and frequency are direct volume metrics. Later load metrics require explicit definitions and user opt-in.

## 5. Bounded query grammar
Fixed datasets, metric IDs, typed filters, time ranges, aggregation and grouping. No raw SQL, JS, Python, HTML, arbitrary formulas, URLs, remote calls or arbitrary styling. Supported filters: sport, setting, tags, duration range, selected metric numeric range, date range. Operators: eq, in, gte, lte, contains_tag. Combine filters with AND in v1. Supported windows: last_7_days, last_28_days, last_90_days, last_365_days, this_week, this_month, custom. Grouping: none, day, week, month, sport, session. Supported operations: count, sum, mean, median, min, max, weighted_mean (registry-defined only), percent_change (baseline nonzero), rolling_mean (fixed 7/28 daily or 4 weekly periods), paired_points, distribution (fixed or registered bins), compare_periods. Operations are enumerated IDs with typed parameters. A scatter pairs metrics from the same eligible row, or a supported explicit cross-grain join; never align unrelated arrays by index. Baseline period comparisons use equal-length preceding periods unless explicitly labelled otherwise. Do not compare partial current weeks with full previous weeks without clear labelling or matched elapsed time.

## 6. Module renderers
| ID | Input contract | Output |
|---|---|---|
| metric | one metric, aggregate, time window | value + unit + optional previous period delta |
| trend | one or two compatible-unit series, time grouping | line chart; separate panels for incompatible units |
| bars | one metric, category/time grouping | bar chart |
| scatter | x and y numeric metrics, same grain or allowed join | paired points + optional descriptive correlation |
| distribution | one numeric metric, bounded bins | histogram |
| comparison | metric, baseline and current windows or two disjoint filters | values and absolute/percent difference |
| table | bounded set of columns and rows | sortable records |
| zone_breakdown | duration by user-defined zone model | stacked bar; later, requires zones and sufficient streams |
| timeline | session/moment events | chronological rows |
| note_list | date and tag filters | excerpts linking back to notes |
| progress | one metric and explicit user target | progress bar; no automatic target |

MVP: metric, trend, bars, scatter, comparison, table, note_list. All renderer inputs typed; module title max 80 chars. Chart axes units, date range and coverage always accessible. Each module has loading, empty, insufficient data, unavailable metric, error and ready states. No fabricated zero or invented interpretation. Tap expands detail with filters, definitions and included sessions; no AI dependency. Modules are flat sections with dividers, not colourful floating cards. Mobile full width for charts, half width only for compatible compact metrics if space permits; tablet two-column grid. Stable order, span small/full, accessible move up/down alternatives to drag.

## 7. Template registry
Templates are semantic shortcuts with typed slots; they compile into modules using trusted app logic. They are not new renderer implementations. Initial IDs:
- weekly_volume: sport, duration/distance/count, window; weekly bars + total.
- endurance_efficiency: cycling setting, minimum duration, optional HR range; session efficiency trend and comparison.
- power_vs_hr: cycling setting, duration range; scatter x=HR y=power.
- recovery_trend: sleep/HRV/resting HR; trend, individual metric panels.
- sleep_vs_performance: prior-night sleep vs next eligible session output (explicit day alignment, sport and setting); scatter, sample count, later if join not implemented.
- training_consistency: weekly count and duration; bars.
- sport_split: duration by sport; bars.
- comparable_sessions: sport, setting, duration range, optional tags; table and comparison.
- recent_notes: tag and window; note list.
- personal_target: selected supported additive metric, positive user-defined target and period; progress, later if renderer not implemented.
Templates declare requirements and version. A manifest exposes only those available on installed app/version and data capabilities.

## 8. Example dashboard recipe
```json
{
  "schemaVersion": 1,
  "title": "Cycling endurance",
  "modules": [
    {"id":"volume","template":"weekly_volume","params":{"sport":"bike","metric":"session.duration","window":"last_90_days"},"span":"full"},
    {"id":"efficiency","template":"endurance_efficiency","params":{"setting":"indoor","minDurationMin":45,"window":"last_90_days"},"span":"full"},
    {"id":"relationship","template":"power_vs_hr","params":{"setting":"indoor","minDurationMin":45,"window":"last_90_days"},"span":"full"}
  ]
}
```
This is illustrative recipe syntax. The concrete schema in dashboard.schema.json validates this initial set structurally; trusted registry validation must additionally check template-specific slots, available data, compatible units and resource limits. Importer assigns dashboard UUID if absent; module IDs unique within dashboard. Template defaults and compiled queries are shown before confirmation. Store template version or freeze compiled canonical config to preserve semantics across updates.

## 9. AI interaction: configuration only
Primary path: external AI through user-owned client and supported MCP connection. Desktop MVP uses local companion reading synced notes; phone-only remote MCP is a later decision, not assumed. Manual fallback: copy compact manifest + question into any AI chat, paste returned JSON into app, preview, confirm. No provider credentials required in Training Notes; do not collect ChatGPT/Claude passwords or assume subscriptions provide API access. External AI usage limits and connector support vary by provider/plan.

Tools (proposed):
- `get_dashboard_manifest()` → version, available template IDs/slots, metric IDs, units, supported operations; no personal records by default.
- `get_dashboard_capabilities()` → optional sport types, available fields, coverage bands; explicit user approval for disclosure.
- `validate_dashboard(recipe)` → bounded deterministic validation errors, missing requirements, normalized preview summary; no persistence.
- `create_dashboard_draft(recipe)` → stores pending draft only; no automatic install. User confirms in app (desktop sync must not overwrite existing files).
- `list_dashboards()` / `get_dashboard(id)` / `update_dashboard_draft(id, recipe)` optional later; explicit confirmation and version conflict checks.

AI instruction: Translate the question into 1–6 modules selected exclusively from manifest templates. Return only schema-valid JSON. Prefer templates over custom query; no invented metrics or styling. If a request cannot be represented, return unsupported reason and nearest supported option, not arbitrary code. Ask only when missing information changes the meaning (e.g. cycling speed vs power). Do not infer causal effects from correlation. Never request raw personal data to construct a recipe. Validation corrections should be concise; max one automatic repair retry if implemented, then manual preview/error.

Example: 'Am I cycling at higher power for the same HR?' → power_vs_hr scatter, endurance_efficiency trend, comparable_sessions table; choose comparable indoor rides or label all rides and confounding. The chart is updated locally after new sessions. No AI call on open, refresh, date filter change or new recording. Token usage depends on provider and manifest size; aim for compact template manifests, not guaranteed credit amounts.

## 10. Local analytics quality
Report sample count, date range, exclusions, missing coverage and formula definitions. Descriptive Pearson correlation optional with n≥10 paired observations and nonzero variance; show scatter regardless when useful and label small samples. No p-value or causal claim by default. Repeated sessions are not independent experimental evidence. Compare similar sport/setting/duration and optionally tags/intensity. HR affected by heat, hydration, fatigue and sensor errors. Speed also affected by wind/terrain; prefer cycling power when available. For training volume versus later performance, aggregate prior-week minutes and align with next-week comparable session outcomes; label lag and missing periods. No claim of a training effect from observational data. These lagged joins are v2, not available until implemented.

## 11. Validation/security/performance
Treat imported JSON, titles, notes and MCP outputs as untrusted. Strict JSON schema, reject unknown keys, duplicate module IDs, incompatible parameters, unsupported versions, invalid ranges and nonfinite values. Never eval. Compile to parameterised SQL or typed local functions, not user SQL; read-only DB access. Cap initial dashboard at 12 modules, AI suggested 6; recipe 64 KB, table 200 rows, scatter 1000 displayed points, chart 500 displayed points, query window 365 days unless explicit supported custom range max 5 years. These are provisional tuning defaults. Preserve full-data calculations; display downsampling deterministic, report sampling. Avoid fetching raw streams for summary views. Cache by canonical query, source revision, metric version, timezone; invalidate on imports/edits. Run expensive work away from recording/UI hot path; cancel stale queries; lazy render below fold. Benchmark on representative phones, set actual budgets from measurements. Privacy: recipes contain intent/config not raw training data; preview before sharing; titles/filters may still reveal personal details. Export/share recipe only by default, no training data or credentials. Sanitize filenames, no paths from AI. Keep optional dashboard MCP separate from existing broad analysis tools; enforce permissions and draft-only writes.

## 12. Implementation sequence
1. Registry + data adapter; fixtures for missing values, multiple sensors, timezone boundaries, duplicate imports and incompatible units.
2. Strict recipe schema + semantic validator + template compiler; unit tests for every registered combination.
3. Local query engine for summaries: aggregation, filtering, time buckets, same-grain paired points, previous-period comparison; test against known fixtures.
4. Seven initial renderers using existing design system; accessibility, error/empty states, responsive layouts.
5. Dashboard store/editor: add from templates, edit slots, reorder, preview, save, duplicate, export/import, delete; no AI required.
6. Compact manifest and AI draft workflow; copy/paste first, MCP after local flow works. Confirm before saving.
7. Later: daily/session joins, lagged volume vs performance, zones, advanced stream analysis, plan-vs-actual, community recipe sharing. No arbitrary plug-in code.

Acceptance: app still records offline without dashboards; AI-free manual dashboard creation works; imported recipe produces same results as manual configuration; new sessions refresh local results with no external call; invalid recipes cannot run; no unsupported metric is fabricated; sharing recipe does not include source records; raw data unchanged; tests verify weighting, units, missing values, date bucketing, joins, version migrations and accessibility.

## 13. Decisions and limits
Proposed, not implemented. File format JSON, embedded modules, template-first approach, seven initial renderer types, and resource caps are deliberate defaults awaiting validation. The original architecture's optional analytical/rule/plan layers remain separate. No claim of provider-specific MCP access, credit consumption or actual medical/training effectiveness. The accompanying schema is a starter structural contract for three templates only, not the full registry; expand it as templates are implemented.
