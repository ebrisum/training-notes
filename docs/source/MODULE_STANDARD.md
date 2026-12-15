# Training Notes Module Standard (TNMS) — v2 proposal

## Product boundary
Core recording, importing, notes and owned files operate independently of extensions. A renderer is trusted app code; a module is a declarative analytical recipe; a dashboard is a set of module snapshots plus a layout. Open the schema, registry definitions, examples and validator SDK, not necessarily the entire application. No third-party executable code, remote fonts, URLs, custom CSS, arbitrary SQL, scripts or network access in recipes. AI authors configuration only; rendering and refresh never require AI.

## Two authoring paths
Templates compile through trusted, versioned functions into the canonical recipe. Composable modules select a typed source, bounded filters, measures, grouping and renderer. Advanced cross-dataset pipelines are deferred; introduce explicitly versioned operations, not a generic expression evaluator. Manual editor and MCP both use the same validator and store.

## Canonical execution
1. Parse strict JSON, enforce schema/version and 64 KiB limit. Reject duplicate keys at parse time, unknown properties, nonfinite values and unsafe strings; treat all text as plain text.
2. Resolve registry IDs against installed capabilities. Validate field grain, sport, units, operations, renderer, supported sizes and data coverage; reject unsupported combinations. No guessing substitutions.
3. Compile to parameterised read-only queries or trusted local functions. Never use recipe text as executable SQL.
4. Read the rebuildable SQLite index or canonical files via adapters. Preserve all originals. Reconcile duplicate imports and health sources first.
5. Calculate at full eligible resolution; downsample only for display. Return value, unit, date window, eligible/excluded count, coverage, metric version and provenance.
6. Render using DESIGN.md only. Cache on canonical recipe + data revision + formula version + timezone. Invalidate on import/edit; cancel stale work. No queries on the recording hot path.

## Grain and semantics
Sessions: one activity; daily: one reconciled local day; streams: timestamped sensor values within a session. MVP summary operations use sessions/daily only. Stream analysis is opt-in once validated. Date windows use local calendar days, Monday weeks, half-open ranges. Last N days includes today; mark partial buckets. Compare equal elapsed time or explicitly label mismatched periods. Null is missing, not zero. Count and volume are zero only when coverage establishes absence. Unit conversions are trusted code. Do not average unlike sports' pace or distance without explicit semantics.

Measures: count uses session.count; sum only additive metrics; mean is equal weight per eligible row unless registry explicitly allows weighted_mean. Session efficiency is mean power / mean HR over overlapping valid samples, positive denominator; never substitute normalized power. For paired scatter use same eligible row, not separately sorted arrays. Cross-source joins are future: aggregate to day/week first and align explicit lag; no many-to-many joins. Observational associations are not causal effects. No automated coaching or diagnosis.

Stream power-at-HR example: filter indoor bike sessions >=45 min; align HR and power by timestamp within each session, with bounded freshness (proposal: 2 s maximum age for HR/power); no interpolation across gaps. Select intervals with HR 135–145 bpm inclusive and valid power; time-weight by valid overlapping interval duration, excluding pauses, gaps and invalid readings. Cap interval contribution at 2 s; require at least 60 s eligible duration per session and report coverage. Group by session start month and pool eligible duration; show missing months as gaps. These thresholds are provisional and must be tested with real devices. Never derive this from session-average HR.

## Renderers and limits
Initial metric, trend, bars, scatter, comparison, table and note_list. Later distribution, timeline, zone breakdown and progress. A module selects a renderer; styling, units, chart scales, legends, empty/error states and detail interactions remain host-controlled. Trend and bars need grouped numeric data; scatter requires exactly two same-grain numeric measures with no aggregation (raw paired rows); metric/comparison need one aggregate without grouping; tables use a bounded set of unaggregated fields; note_list uses session rows and no numeric measures. Only one series initially in trends/bars. Comparison uses equal preceding window; explicitly label baseline and current. No positive/negative colour based on presumed desirability.

Provisional limits: 12 installed modules/dashboard; AI defaults to <=6; 365-day window; <=8 filters, <=4 measures, 200 table rows, 1000 displayed scatter points, 500 displayed trend points. Bound stream processing, cancel and report timeout rather than silently truncate calculation. Query execution must not block recording or UI. All limits can be revised after benchmarks.

## Versioning
schemaVersion identifies format, registryVersion identifies metric contract. Persist immutable metric definitions or explicit versions. Unknown versions: reject without modifying originals. Import legacy template recipes through a deterministic migration (weekly_volume -> weekly bars, endurance_efficiency -> session efficiency trend, power_vs_hr -> paired scatter). Preserve original file and preview migration. If semantics cannot be preserved, require manual review.
