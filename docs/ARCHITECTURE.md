# Foundation architecture

**Current continuation:** the master mandate in source/MASTER_MANDATE.txt supersedes the historical foundation-only scope below. Wave 1 adds source ingestion, explicit V2 imported sessions, manual command services and bounded DataReader queries through the same ports/composition boundaries. See WAVE_PLAN.md and WAVE1_REPORT.md for active scope and gate evidence. Personal storage now opens by default; explicit development-only demo mode is read-only.

Training Notes is a local-first modular monolith. This phase implements a journal foundation, three navigation destinations, local persistence and design primitives. The supplied specifications describe later capabilities; their presence does not authorize their implementation. The user's explicit foundation scope takes precedence. V3 software boundaries govern structure; DESIGN.md and the supplied HTML/PNG references govern Modern Analog styling. Legacy documents are reference material where newer contracts supersede them.

## Ownership and dependencies

| Owner | Responsibility | Allowed application dependencies |
| --- | --- | --- |
| `contracts` | Immutable entries and typed repository, database, file and journal ports | Its own contracts |
| `domain` | Entry validation, serialization, filtering, grouping and display transformations | Domain and contracts |
| `application` | `JournalService` orchestrates journal operations through its repository port | Application, domain and contracts |
| `infrastructure` | File repository, SQLite projection, Expo filesystem/database adapters and migrations | Infrastructure, domain and contracts |
| `design-system` | Central light/dark tokens and reusable functional native primitives | Design system and platform UI libraries |
| `presentation` | Injected runtime context, asynchronous loading and retry state | Public application/domain/contracts and UI APIs |
| `features/journal` | Journal and entry presentation | Public contracts and shared presentation/design APIs |
| `features/calendar` | Historical calendar presentation | Public contracts and shared presentation/design APIs |
| `features/library` | Local storage information and preferences presentation | Public contracts and shared presentation/design APIs |
| `composition` | Instantiates concrete adapters and injects typed ports | All required public APIs |
| Expo Router routes | Navigation and screen mounting | Public feature APIs and composition |

Feature consumers import `index.ts` public APIs. Concrete infrastructure enters the application through composition only. No global service locator or DI framework is required. Class responsibilities are explicit: the repository owns canonical revision consistency, the index owns SQL projection, each Expo adapter owns one platform API, and the application service owns journal orchestration. Calculations and transformations remain independent functions. Screen components must not implement persistence or training policy.

`scripts/check-boundaries.mjs` scans both source modules and Expo Router routes and parses TypeScript syntax, including reexports, import types, dynamic imports and require calls. It rejects forbidden layer edges, deep cross-feature imports, computed loading and dependency cycles. Deliberately invalid graphs exercise the checker itself. TypeScript verifies the actual contracts in addition to this structural check.

## Local records and consistency

Canonical records are immutable, versioned JSON revision files inside app-owned local storage. Matching Markdown is a human-readable projection. SQLite is a disposable index, not a second source of truth. A filename includes the safe entry ID and revision; raw caller paths are never accepted. Each entry stores its UTC instant, original timezone and explicit local calendar date. Durations use seconds and distances use meters. Missing observations remain null.

JSON revision creation is the persistence commit point. Markdown and SQL follow it. An interruption after JSON succeeds may return an explicit projection error while leaving the committed record intact. Repository initialization reads the latest valid revision of each canonical record, regenerates Markdown and rebuilds the SQL projection. Writes are serialized within the repository instance and require optimistic expected revisions. One composition-owned repository instance owns each storage namespace; independent writers or externally edited files are outside this foundation's concurrency contract.

Files use same-directory temporary staging followed by a move. Temporary files are ignored during recovery. This provides recoverable application-level commits; filesystem crash durability must still be tested on actual iOS and Android devices. Unsupported or malformed canonical records fail visibly rather than being silently discarded. Future database versions are rejected before migration. A migration and its version advance share one SQL transaction. Current listing reads canonical files directly, favoring correctness at foundation scale; large-history indexed queries require a later measured optimization.

## Future extension seams

Recording and health adapters can produce validated entry contracts without depending on UI, dashboards or AI. Later source-file formats and richer provenance require explicit versioned contracts and migrations. Analytics consumes a separate read port; its computation must never enter a recording hot path. Declarative module snapshots and dashboard placements remain separate optional feature modules. Layout edits must not mutate training files or recalculate metrics. MCP will be an optional adapter with draft-only, consent-controlled interfaces; no MCP SDK or network requirement belongs in this core.

The schema examples and registries under the supplied specification are target contracts, not implemented runtime capabilities. No Bluetooth, health integration, recipe engine, movable dashboard, AI connection, subscription or social feature is advertised by this phase.
