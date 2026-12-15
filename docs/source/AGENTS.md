# Implementation instructions for coding agents

Read README.md and DESIGN.md first. Preserve existing architecture and inspect current code before changing it. Implement in gated increments, with tests per gate. Do not introduce arbitrary executable plugins, new permanent tabs, AI inference backend, public marketplace or raw health-data cloud storage. Use the smallest suitable dependencies; verify current library/platform compatibility separately. Do not advertise unimplemented capabilities.

1. Data adapters and versioned metric registry. Tests for missing values, units, duplicate imports, timezones, weighted aggregations and provenance.
2. Strict schema parser + semantic validator + template compiler. Reject unknown IDs, unsupported combinations, unsafe payloads, invalid layouts, duplicate IDs and incompatible versions. Test fixtures include invalid imports.
3. Local analytics for summaries, then streams only after overlap/coverage tests. Cache and cancellation; benchmark with recording running.
4. Trusted renderers from DESIGN.md. Empty, missing, insufficient, error and ready states; accessible labels and detail views.
5. Grid editor with drag, resize, collision reflow, undo, accessibility actions and atomic persistence. No recalculation on layout-only changes.
6. Manual builder and import/export. Round-trip recipes and test original data unchanged, offline operation, snapshot isolation and migration.
7. Compact runtime manifest and AI copy/paste. Validate output before preview. No raw records for creation.
8. MCP draft tools and local companion. Permission tests and deterministic drafts. Optional bridge only after threat model and privacy review; provider-specific app integration after verifying support.
9. Public SDK, sharing/forking and catalogue later. Advanced joins and analytical pipelines require explicit registry additions and scientific tests.

Definition of done: core works offline without modules; same recipe yields same calculation regardless of AI/manual author; newly imported records refresh locally; no AI needed to resize, move or refresh; unsupported recipes fail safely; no hidden data disclosure; dashboards are portable; no regressions in recording. Update manifest only when a capability passes tests. Existing v1 specs in legacy/ are reference, v2 overrides conflicting dashboard rules. Ask before expanding scope.

## V3 mandatory software boundaries
Read SOFTWARE_ARCHITECTURE.md before implementation. Use class-based orchestration, pure calculation functions, functional UI, typed ports and dependency injection. Enforce dependency directions and public APIs; do not refactor all working code at once. Add tests at every changed boundary, run typecheck and regression suite, report failures and missing checks. Keep recording and user-owned files independent of dashboards, MCP and billing. BUSINESS_STRATEGY.md is a commercial hypothesis, not authorization to implement billing or additional features before the relevant gates. V3 architecture rules supersede conflicting structural guidance; v2 module schemas and design remain in force.
