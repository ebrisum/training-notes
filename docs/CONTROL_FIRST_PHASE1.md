# Control-first backend Phase 1

The [control-first specification](source/CONTROL_FIRST_SPEC.md) defines the target architecture. This gate adds a PostgreSQL migration and versioned TypeScript contracts. Training Notes continues to use its existing offline mobile runtime and SQLite schema. The backend has no mobile imports or runtime entry point.

| Decision | Implementation |
| --- | --- |
| Database | `backend/migrations/001_control_first.sql` creates `users`, `coach_links`, `workouts`, `scheduled_workouts`, `training_rules`, `rule_proposals`, `dashboard_modules` and `dashboard_versions` in one transaction. |
| Contracts | `backend/contracts/controlFirst.ts` defines strict Zod contracts for dashboard modules, training rules, proposals and workout telemetry. Zod aligns with the existing TypeScript stack. |
| Ownership | Composite foreign keys bind proposals to the owner's workout and rule and snapshots to the owner's dashboard. Read and write authorization belongs to the future service boundary. |
| Dashboard data | Each module describes one dashboard tab with up to 12 widgets, a 12-column grid, named widget kinds, size buckets, mobile ordering and lock flags. Display controls and rule references are separate fields. Existing mobile dashboards retain their own layout model. |
| Rules and decisions | Rules describe post-workout conditions and proposed changes. Proposal records distinguish pending, approved and overridden values. Evaluation, conflict resolution and applying decisions are later service operations. |
| Telemetry | Every stream shares one explicit timestamp axis. `null` represents missing readings, and zero remains a measurement. Custom streams use namespaced keys. |
| Snapshot storage | Each dashboard snapshot has a unique version under its owner and dashboard ID. The future writer is responsible for taking snapshots and retaining the five latest versions transactionally. |

Run `npm run check` from the project root. The integration tests apply the SQL to a disposable, in-memory PostgreSQL engine using PGlite. They verify transaction rollback, owner boundaries and JSONB round trips for all four contracts. A future deployment should apply migration `001` once to the backend database through a migration runner that records applied versions. The migration is self-transactional and expects an empty Phase 1 target. Back up and review any existing backend schema before deployment.

The future persistence service must parse each typed document and resolve rule bindings against data owned by the authenticated actor. SQL constraints cover document envelopes and relational consistency. The service will own request authorization, draft-only external AI writes, activation, locked-widget edits and proposal decisions. Hosted MCP, OAuth, imports, coach publishing, dashboard rendering and the rule evaluator remain outside this review gate.
