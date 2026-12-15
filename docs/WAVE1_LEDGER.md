# Wave 1 status ledger

Controlling scope: `source/MASTER_MANDATE.txt`, supplied by the user on 3 December 2026. Lead-approved plan: WAVE_PLAN.md. Technical and UI source reviews passed. Native acceptance remains pending.

| Task | Layers | Status | Evidence / dependency |
|---|---|---|---|
| P-00-001 inventory and contracts | all | passed | Actual planning-agent inventory, frozen lead-approved ports; baseline 19 tests/typecheck/lint/boundaries passed. Source ZIP and hash inventory preserve baseline; no Git commits claimed. |
| A-01-001 GPX adapter/import | 01–02 | review | Source implemented; 40 tests passed. Independent software review passed. |
| A-02-001 canonical source/recovery | 02 | review | Explicit V2 canonical source, V1 compatibility and real disk/SQLite restart/rebuild tests pass. Native evidence missing. |
| A-02-002 typed data query | 02 | review | Half-open date/tag/sport/limit/revision tests pass; Independent software review passed. |
| C-08-001 creation/import/review UI | 08 | review | Implemented against ports; pure form/preview tests pass. Independent UI source review passed. Device accessibility is pending. |
| I-01-001 composition/personal/demo/build profiles | 02/08 | review | Guarded demo/personal wiring, preview profiles, typecheck/lint/boundaries and both platform bundles pass. Included Expo previews compiled. |
| Q-01-001 independent QA | 01–02/08 | review | Independent agent authored/executed six real-file/SQLite scenarios; lead reran after integration as part of 40 passing tests. Agent final report interrupted by usage limit; native portion incomplete. |
| R-01-001 independent technical review | all changed | passed | Reviewed repaired software and independently passed 40 tests, typecheck, lint and boundaries. |
| U-01-001 final UI/UX review | 08 | passed | Source review passed after two corrective passes. Device interactions and accessibility remain pending under N-01-001. |
| N-01-001 current native build/install/offline restart | 01–02/08 | blocked | Android and iOS simulator previews finished. Install and offline device evidence still require a test device. |
| Wave 2 software | 03/07/08 | passed | See WAVE2_REPORT.md. |
| Waves 3–5 | 04–09 | review | See the current wave reports and VALIDATION.md. |
| Layer 10 / T15 | 10 | excluded | Connected services, payments and coaching not in this bounded local wave. |

Review findings and repairs are recorded in WAVE1_REPORT.md.

