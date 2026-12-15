# Master mandate continuation — Gate P

Current execution status is in WAVE1_LEDGER.md and WAVE1_REPORT.md. The planning handoff status table below is historical; the integrated implementation is awaiting independent final review and native evidence.

Planning inventory: 3 December 2026. This is a plan, not a claim of implemented capabilities. The new user-supplied master mandate controls this continuation. The original foundation-only scope remains historical; the lead must update active guidance before dispatching implementation.

## Repository inventory and baseline

- Existing app: strict TypeScript, React Native 0.88.1, Expo SDK 58, Expo Router, native StyleSheet, bundled Lora/Inter, SQLite/filesystem adapters and interface injection.
- Existing source has domain/contracts, one JournalService, canonical immutable JSON revision files, readable Markdown and rebuildable SQL projections; Journal/Calendar/Library are functional fixture views.
- Existing contracts are `TrainingSession`, `Note`, `JournalEntry`, `SessionRepository`, `JournalPort`, `Database`, `FileStore`, and `SessionIndex`. Keep these names and working V1 records.
- No Git repository was found (`git -C outputs/training-notes status --short` returns “not a git repository”). Preserve existing files; use disjoint ownership and the lead's source/archive snapshots rather than claiming branches/commits exist.
- No ingestion, durable source import/provenance, data query, event ledger, calculations, shared definitions, planning, rules, package exchange or MCP transport is implemented yet.
- Current production starts empty; development automatically uses a physically separate synthetic namespace. New real records must never be placed in the synthetic store merely because the executable is a development build.
- Existing checks: fresh `npm.cmd run check` completed successfully: strict typecheck, ESLint, boundary checks and all 19 Node unit/integration/regression tests passed. Prior delivery recorded Expo Doctor 20/20, plus successful Android development-client and iOS simulator EAS compilation. Those native results are historical and do not cover newly added adapters or current device behavior.
- No phone/emulator is connected. A development client needs Metro. A standalone Android preview build is distinct work; iPhone installation needs a signed device build. Do not claim either from a simulator artifact.

## Scope and precedence decisions

Use one thin vertical slice through waves 0–5. Do not implement all operations or all source adapters. Choose GPX as the first supported offline ingestion path; defer BLE/GPS/background recording, FIT, health stores and vendor services. Keep optional remote MCP transport, accounts, sync, marketplace, billing and coaching out of scope (Layer 10 and T15).

The master mandate's common calculation DAG and immutable definition references supersede older instructions that would create separate module calculation engines or duplicate mutable definitions in dashboards. Preserve recipe V2 imports as a separately versioned future compatibility concern; do not reinterpret old recipe semantics silently. Definitions, layouts, view contexts and pinned rule contexts are separate records.

The lead approved a bounded first wave: proper native GPX file selection and preview/confirm; immutable original source; duplicate reconciliation; manual note/session creation and note editing; bounded DataReader queries. SDK-compatible `expo-document-picker` and `expo-crypto` adapters are approved implementation dependencies, together with a bounded `fast-xml-parser` parser instead of custom regular-expression XML parsing. No new EAS jobs, paid services, accounts or data uploads without the authorization required by the mandate. The lead will stop before Wave 2 if required native acceptance remains unverified; it must not mark T01 as fully passed from mocks or JavaScript bundling.

## First dispatch: Wave 1, usable local journal and import

The lead solely approves shared interfaces; Build A is their sole implementation/migration writer. Contracts below were frozen before parallel dispatch.

| ID / layer | Owner and allowed paths | Requires | Acceptance and actual check |
|---|---|---|---|
| P-00-001 / all | Lead: active AGENTS/README, shared contract barrels, ledger | Fresh baseline | Record new scope precedence, own contracts/migrations, identify historical results and unverified native behavior. |
| A-01-001 / 01–02 | Build A: owned import parser/pure normalization paths, ingestion application service, import/storage tests | P-00-001, import contract | Parse bounded GPX; reject DTD/entities/malformed/nonfinite/backwards points; preserve source and gaps; HR/power missing remain null. Exact duplicate import is idempotent. Tests use real inputs and invalid fixtures (T01/T02). |
| A-02-001 / 02 | Build A alone: canonical storage adapter/repository/migrations, recovery tests | A-01-001 contract | Source preservation precedes canonical imported record commit; new revision format reads old records without mutation; index rebuild loses no unique record or source (T01–T03). Durable event-ledger implementation is a later prerequisite before rule execution, not an unused event bus in this bounded wave. |
| C-08-001 / 08 | Build C: Journal creation/import/review UI, context/provider, owned presentation tests | Frozen command/import ports (fixtures allowed until A ready) | `+` creates note/manual session or previews supported import; user confirms import, errors remain visible, repeated submit cannot duplicate. Real store stays separate from explicit demo mode. Journal, Calendar and Library remain three tabs (T17). |
| A-02-002 / 02 | Build A: pure query validation/selection plus DataReader application adapter and tests | A-02-001 | Half-open local-date ranges, sport/tag filtering, bounded result count, stable order, explicit input revision and coverage. No arbitrary SQL; missing never coerced to zero (T03/T14). |
| D-07-001 / 07 | Plan documentation only | P-00-001 | Propose parameter units/version references, immutable workout prescription snapshot and plan revision for Wave 2. Do not add unused planner types/services/UI to Wave 1. |
| Q-01-001 / 01–02/08 | QA: new owned end-to-end test paths and gate evidence | Integrated A/C | Import → confirm → reopen fresh repository → query → journal; duplicate, corrupt input, missing HR, interrupted write/index rebuild and concurrent submit. `npm.cmd run check`; platform bundle check if routes/adapters changed. |
| R-01-001 / all | Independent read-only reviewer: gate report only | Q-01-001 | PASS only for evidenced scope; P0/P1 findings return to focused repair owners, max three corrective rounds. Native file-picker/storage and device UI remain BLOCKED/unverified if no target tooling. |

### Frozen Wave 1 contract — approved dispatch

`src/contracts/index.ts` is the executable authority for exact signatures. The lead approves contract changes; Build A is the sole writer of shared contracts, domain persistence semantics and migrations. UI, QA and lead use the same ports.

- `JournalCommandPort.create(NewEntryInput)` returns a durable `JournalEntry`; input is a discriminated note/session command with title, notes, tags, timezone and an optional UTC instant (default: injected clock). Session commands use SI units and nullable readings. `updateNotes(id, expectedRevision, notes)` preserves original source/provenance and uses optimistic concurrency.
- `Clock.now()`, `IdGenerator.next()` and asynchronous `ContentHasher.sha256(content)` are injected ports.
- `SourcePicker.pickGpx()` returns either cancelled or a bounded `{name, content, byteLength}` file. Native filesystem/picker APIs remain infrastructure adapters; screens never read files directly.
- `ImportPort.preview(file, {sport, timeZone})` returns a draft ID, proposed session, immutable source summary, point/segment counts, warnings and optional duplicate entry ID. `commit(draftId)` returns `{status:'imported'|'duplicate', entry:TrainingSession}`. `cancel(draftId)` releases the draft. Preview is not durable activation.
- V1 manual/synthetic entries retain their schema and semantics. V2 imported sessions have imported provenance and embed exact original UTF-8 GPX plus immutable SHA-256/source metadata in the atomic canonical record. The `.gpx` sidecar, Markdown and SQLite projection are rebuildable. No SQL schema change is required for the existing versioned payload column.
- `CommittedWriteError` identifies a durable canonical commit whose projections failed, with known entry ID/revision. Reconciliation or explicit reload prevents blind retry from creating duplicate manual entries. Unknown failures are never reported as success.
- `DataReader.query({fromLocalDate,toLocalDateExclusive,sport?,tags?,limit})` returns bounded session entries, an input revision, truncation state and `coverage:'unknown'`; limit is 1–500. Query dates are half-open and validated before storage reads.
- Runtime ports are `journal`, `commands`, `importer`, `sourcePicker`, `dataReader`, `timeZone`, `synthetic` and `storageLabel`. Personal storage is the default even in development; an explicitly requested development-only demo store is read-only.

No unused training/event contracts are implemented in this wave. A durable event ledger and common analytical DAG remain prerequisites for later rule execution. No native capability passes merely because a mock or bundle compiles.

## Later waves: ready only after dependency gate

| Wave / tasks | Thin implementation | Dependency and acceptance spine |
|---|---|---|
| 2: B-03-001, D-07-002, C-08-002 | One universal immutable metric registry/evaluator; typed scalar/Boolean results; allowlisted fields/constants/aggregation/arithmetic/ratio only. Parameter-linked workout/plan versions and execution snapshots. Contextual Library entry and simple manual definition/parameter forms. | Requires Wave 1 query/revision contract. One evaluator for native/manual/draft origins; units/grain/DAG/resource validation; missing/insufficient/stale/invalid status; no divide-by-zero as valid. T04/T06/T14. |
| 3: B-04-001, C-05-001, D-06-001 | Two modules reference named outputs in the same registry; one optional dashboard with 4-column validated placements and accessible move/size controls; one threshold rule pinned to definition and context. | Requires Wave 2. Scalar ratio uses the same eligible paired observation/context and explicit units. Do not label a ratio of session averages as stream-overlap efficiency. Widget removal never deletes shared definition; view filtering never changes rule context. T05–T08. |
| 4: D-06-002, D-07-003, C-08-003 | Durable rule evaluations and adjustment proposals; preview/reject/approve with optimistic plan version, parameter bounds, cooldown and competing-proposal checks; immutable historical snapshots and audited rollback. | Requires Wave 3. Replay cannot duplicate an action; missing/freshness/coverage means explicit non-action. Synthetic 200→205 W test is not coaching advice. T09/T10/T16. |
| 5: E-09-001, E-08-001, C-08-004 | Local package validator/export/import with dependency closure and redaction review. Shared training rules remain inactive until explicit mapping/activation. Provider-independent local draft/capability services use the same validators; no hosted endpoint or inference. | Requires Waves 2–4. Atomic installation, unsupported versions/units/operations and private-data access fail safely; updates preserve earlier version and require review. T11–T14. Local class/port tests do not establish a working MCP wire transport—label the latter unimplemented unless actually built/tested. |

After each wave, QA runs the repository commands and integrated tests; independent reviewer returns PASS/CHANGES_REQUIRED/BLOCKED; UI source review follows technical fixes. A later wave can begin only when its actual dependencies pass. No final PASS for full platform/recording support without real target-device evidence.

## Known risks and decisions that require evidence

1. Native build or deployment jobs may consume account quota/charges. New mandate restricts these; verify authorization rather than assuming the previous builds authorize unlimited jobs.
2. GPX XML is untrusted. Use a narrowly supported, bounded parser; reject external entities/DTDs, preserve segments and source timestamps, and do not invent missing channels. Comparing exact content alone covers exact duplicate files, not vendor-wide activity reconciliation; label the supported dedupe semantics.
3. Multiple source/config/event records need a recoverable commit point. Prefer immutable snapshots/manifest journal to independent file overwrites. SQLite must not become the only copy of history, configurations, audit or pending idempotency IDs.
4. V1 `provenance` only allows manual/synthetic and V1 validator rejects unknown keys. A source reference cannot simply be added under the old schema with ambiguous compatibility.
5. Existing development behavior routes all app data to the synthetic namespace. Add explicit demo versus personal mode before collecting real records.
6. Global DAG changes require cycle/type/dimension/grain/resource validation atomically before active state changes. Modules publish definitions to that graph; rules consume pinned results through typed ports.
7. No real device is attached. Native sensor/health/background guarantees are outside this thin slice and must remain unclaimed; native import, offline restart and screen-reader acceptance need target-device evidence.

## Status ledger at plan handoff

| Task group | Status | Evidence |
|---|---|---|
| Inventory / P-00-001 proposal | review | Existing code/source documents inspected; fresh baseline passed all 19 tests/typecheck/lint/boundaries. Lead approved bounded Wave 1; final concrete interface naming is lead-owned. |
| Wave 1 A/C | ready after contract freeze | Native GPX import/manual journal/query scope approved by lead; disjoint path ownership required. |
| D-07-001 | planned documentation only | No unused planning contracts added in this wave. |
| Wave 1 QA/review | planned | Requires integrated implementation. |
| Waves 2–5 | planned | Dependency-gated proposals; no capability claim. |
| Waves 6–7 / Layer 10 / T15 | excluded | Connected services, payments and coaching not authorized as part of the chosen thin local slice. |

The lead must replace proposal statuses with actual transitions/evidence; no builder assertion alone marks a task passed.

