# Wave 4 software evidence

The local adjustment flow can queue a manual check, capture a completed workout, evaluate a pinned metric and show a bounded proposal for future workouts. Applying or rolling back a proposal requires a separate athlete confirmation. The proposal shows the original and revised watts, affected workout blocks, pinned metric version, date window and supporting sample count. Journal, Calendar and Library remain the permanent destinations.

## Implementation

| Area | Paths | Evidence |
|---|---|---|
| Composition and storage | `src/composition/index.ts`, `src/infrastructure/FileRevisionStore.ts` | One canonical revision store owns the plan and adjustment ledger together. Before the first bundle commit it can load a validated legacy plan. After that commit it reads the bundle and preserves the legacy files. Older app versions read the retained legacy plan and lack writes made after migration. |
| Event and audit semantics | `src/application/AutomationService.ts`, `src/contracts/automation.ts`, `src/domain/automationSnapshot.ts`, `src/domain/automationRule.ts` | Deterministic completion identity and processing order, replayable command IDs, one terminal decision per event and rule, same-target reservation and cooldown, strict provenance checks, stale proposal expiry and bounded history. A completion at the automation limit still saves the workout and records that no check was queued. |
| Adjustments and UI | `src/domain/proposalPlan.ts`, `src/features/rules/RulesScreen.tsx`, `src/presentation/AppProvider.tsx` | Exact future scope and CAS checks before writes, explicit apply and rollback, preservation of old revisions and execution snapshots, and pending check resume on launch or foreground. Synthetic storage is separately labeled and read-only. Timing is app-driven. |

## Acceptance evidence

| ID | Automated evidence | Result |
|---|---|---|
| T09 | Concurrent workers and repeated operation IDs, one reservation, explicit competition and cooldown, stale approval after plan edits | Passed |
| T10 | Synthetic 200 to 205 W adjustment and compensating rollback, unchanged decline, exact multi-block scope, preserved completed work and old prescriptions, rollback conflict after later edits | Passed |
| T16 | Real temporary file store reopened after queue, interrupted metric read, failed write before rename, lost terminal decision acknowledgement and lost approval acknowledgement. Replay found one canonical applied revision. A separate disk-backed test filled the event ledger and proved completion and later plan writes still work. | Passed in Node. Device lifecycle remains open. |

`node --import tsx --test tests/wave4-automation.test.ts tests/wave4-proposal-plan.test.ts` passed all 10 tests. The standalone architecture boundary check passed after the replay and provenance corrections. The lead records the project-wide checks and current build status in `docs/VALIDATION.md`.

## Review verdict

Independent technical source review passed after two corrective rounds. The first corrected foreground processing, idempotent commands, persisted cross-links and disk restart coverage. The second corrected the full-ledger case that could previously prevent normal training writes. The independent re-review reran the 10 focused tests successfully.

The UI source review confirmed accessible section labels, exact before and after values, separate confirmation and preserved Modern Analog controls. Native install and launch, foreground process behavior, platform keyboard behavior, large text, VoiceOver and TalkBack still require device verification. Wave 5 can consume the reviewed read-only rule definitions and named outputs through existing ports.
