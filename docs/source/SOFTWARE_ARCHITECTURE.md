# Software architecture — v3

## Decision
Use a modular monolith in TypeScript: classes for stateful services, adapters and orchestration; pure functions for mathematics, transformations and validation; functional React Native components for presentation. Prefer composition and dependency injection over inheritance. No microservices or mandatory DI framework. Logical packages may initially be folders. Split only when justified. Existing working code must be inspected before migration.

## Dependency rules
Presentation -> application use cases -> domain contracts and pure logic. Infrastructure implements domain ports; only the composition root imports concrete infrastructure to wire dependencies. Domain code must not import React Native, SQLite, Bluetooth or MCP SDKs. Public feature barrels expose explicit interfaces; no deep imports, circular dependencies or shared mutable globals. Cross-feature interactions use typed ports or typed events; critical persistence uses awaited calls, not fire-and-forget events. The recorder is independent of dashboards, AI, entitlements and connectivity. No analytical workload on the recording hot path.

## Logical packages and responsibilities
| Boundary | Classes / public methods | Pure functions / contracts |
|---|---|---|
| contracts | none required | Session, Sample, SensorParser, SessionRepository, Clock, EventPublisher, AnalyticsReader, ModuleRecipe, DashboardLayout |
| recording | SessionRecorder.start/pause/resume/recordSample/finish; RecordingService.recover | recording state transition, sample validation |
| sensors | SensorManager.scan/connect/disconnect/getCapabilities; individual parsers.parse | packet decoding, timestamp normalization |
| storage | FileSessionRepository.save/getById/find/updateMetadata; SQLiteIndex.rebuild/query | paths, serialization, migrations, deduplication |
| journal | JournalService.create/edit/list/get | Markdown serialization and search filters |
| imports | ImportService.importFile; FitImporter.parse; GpxImporter.parse | normalization, fingerprinting |
| health | HealthImportService.sync | daily reconciliation, source priority |
| metrics | MetricRegistry.get/list/validateCompatibility; MetricEngine.calculate/calculateSeries/getCoverage | weightedMean, efficiency, unit conversion, coverage |
| analytics | QueryEngine.compile/execute/cancel | typed query planning, grouping, filtering |
| modules | ModuleValidator.validateSchema/validateSemantics/validateRequirements; ModuleCompiler.compileTemplate/compileRecipe; ModuleRuntime.evaluate/refresh/invalidate | canonicalization, template compilation, cache keys |
| dashboards | DashboardService.create/addModule/removeModule/save; LayoutEngine.move/resize/resolveCollisions/validate | deterministic placement, responsive breakpoints |
| rules | RuleEngine.evaluate | allowlisted predicates |
| planning (later) | PlanStore.schedule/move/copyWeek; SessionMatcher.match/link/unlink | workout parser, estimator |
| integrations | ConnectionManager.connect/revoke/getStatus; adapter per provider | authorization scopes, mapping |
| sharing | SharingService.export/import/fork/validatePackage | redaction, migration, licence metadata |
| MCP | McpModuleService.getCapabilities/createDraft/validateDraft | tool schemas, authorization checks |
| design-system | no business services | functional UI renderers, tokens, accessibility |
| billing (optional) | EntitlementService.get/refresh | pure feature entitlement policy; never gate access to owned raw files |

Use interfaces for repositories; concrete classes implement interfaces. Public operations above are proposed contracts, not promises of existing implementations. Each feature owns its tests. Avoid a generic base class and unrelated utility dumping grounds.

## Example contracts
```ts
export interface WeightedSample { value: number; weight: number }
export function weightedMean(samples: readonly WeightedSample[]): number | null {
  let sum = 0, weight = 0;
  for (const s of samples) {
    if (!Number.isFinite(s.value) || !Number.isFinite(s.weight) || s.weight <= 0) continue;
    sum += s.value * s.weight; weight += s.weight;
  }
  return weight > 0 ? sum / weight : null;
}
export interface AnalyticsReader { read(plan: QueryPlan, signal: AbortSignal): Promise<ReadonlyArray<AnalyticsRow>> }
export class ModuleRuntime {
  constructor(private readonly reader: AnalyticsReader, private readonly compiler: ModuleCompilerPort) {}
  async evaluate(recipe: ValidatedRecipe, signal: AbortSignal): Promise<ModuleResult> {
    const plan = this.compiler.compile(recipe);
    const rows = await this.reader.read(plan, signal);
    return calculateModule(plan, rows);
  }
}
```
Illustrative signatures; QueryPlan, AnalyticsRow, ModuleCompilerPort, ValidatedRecipe, ModuleResult and calculateModule must be defined in the actual implementation. Use a discriminated result type for ready/missing/insufficient/error/cancelled states; no silent fallback.

## Events and persistence
Typed events: SessionSaved, SessionMetadataChanged, DailyDataChanged, ModuleRecipeChanged, DashboardLayoutChanged. Publish only after durable commit; include revision, entity ID and event version. Consumers are idempotent; rebuild caches from canonical data after missed events. Layout changes do not invalidate metric caches. Use atomic writes or recoverable journal for multi-file commits; SQLite index is rebuildable. Recording recovery must not depend on event delivery. Keep credentials separate from domain files.

## Testing and change protocol
1. Inspect current public contracts and dependency graph; define acceptance test before editing.
2. Change the smallest owning feature; add unit tests for pure functions, contract tests for every adapter, integration tests for persistence and event routing.
3. Test malformed inputs, absent streams, NaN, zero denominators, time zones, duplicate files, cancellations, interrupted writes and offline mode.
4. Run typecheck, lint, dependency-boundary checks and impacted tests, then full regression suite before merge. No claiming success without running checks; report unavailable checks.
5. Version incompatible schema/metric changes and supply reversible or non-destructive migrations. Never reinterpret old recipes silently.
6. E2E gates: record/import with dashboards disabled; add/resize/remove widgets without modifying training files; import same recipe twice safely; refresh offline; reconnect sensors during recording; reject malicious recipe; verify cross-user MCP isolation.
7. Profile on real target devices with recording active. Use bounded queries and cache; avoid premature threading or dependency additions.

## Definition of done
A new adapter or metric is added with a local implementation, registry entry, fixtures and tests; unrelated modules remain unchanged unless a documented contract extension is necessary. Runtime manifest exposes implemented, tested capabilities only. No arbitrary executable user plugins. Existing v2 design and module standards still govern rendering and declarative recipes.
