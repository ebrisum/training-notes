# Wave 1 implementation and gate evidence

3 December 2026. Controlling instruction: source/MASTER_MANDATE.txt. Scope: Wave 1 from WAVE_PLAN.md. **Independent technical and UI source gates passed. Native acceptance is pending.** Waves 2–5 remain gated by this device evidence.

## Scope completed in source

- Layers 01–02: bounded local GPX file selection, strict UTF-8 decoding, GPX 1.1 validation, preview/confirm/cancel, original source metadata, SHA-256 content/activity identity and duplicate reconciliation. No BLE, FIT, health or vendor path is advertised.
- Layer 02: manual entry commands, optimistic note editing and a typed, bounded session query. Half-open local dates, AND tag/sport filters, deterministic ordering, input revisions across the full matching set, truncation and explicitly unknown coverage.
- Layer 08: actual creation choices, manual form, import review and notes editor; local loading/error/retry/conflict states; Journal/Calendar/Library remain the only permanent tabs. Personal storage is default even in development. An explicit development-only demo namespace is read-only and isolated from personal records.
- Configuration: existing development profiles preserved; standalone Android `preview` and iOS `preview-simulator` profiles prepared. No new external build or paid simulator job was submitted.

## Acceptance traceability

| ID | Evidence | Limit |
|---|---|---|
| T01 | Software import → confirmation → new repository/database connection → query round-trip using real temporary disk files and disk-backed SQLite | Full native file-picker/import/offline phone restart unverified; not PASS for full scenario |
| T02 | Lexically different GPX with identical normalized observations/segments reconciles one activity; concurrent independent import services return imported/duplicate; HR/power remain null | GPX-only identity semantics, no vendor-wide matching |
| T03 | Delete/rebuild SQLite from canonical files, preserving exact source bytes/hash, journal values, revisions and query results | Configurations/audit layers do not exist yet; no claim that their future cases passed |
| T14 | Local services operate without account/network dependencies in tests | Network-disabled native launch not exercised; future installed calculation and subscription cases deferred |
| T17 | Three-tab source flow, pure form/preview tests, read-only demo guards and command-based mutations | Device rendering, keyboard/focus and VoiceOver/TalkBack remain unverified |
| T04–T13/T16 | Planned in dependency-aware later waves | Not implemented or passed |
| T15 | Excluded | Connected coaching is out of scope |

## Actual checks

- Fresh baseline `npm.cmd run check`: PASS, 19 tests plus strict TypeScript, ESLint and architecture checks.
- Integrated `npm.cmd run check`: PASS, all 40 tests plus strict TypeScript, ESLint and architecture checks. The independent technical reviewer reran this check. Tests include six independent real-file/SQLite QA scenarios and a regression for mixed timestamp precision.
- `npx.cmd expo export --platform android --platform ios --max-workers 2`: PASS after the final UI repair. Both Hermes bundles compiled with the three intended Lora/Inter weights. Native compilation and device launch remain pending.
- `npx.cmd --yes expo-doctor@latest --verbose`: PASS, 20/20 checks on retry. The first run had passed 19 checks but the React Native Directory metadata service returned an unexpected server response; the successful retry resolved that external failure without disabling a check.
- `npx.cmd expo install --check`: installed SDK dependencies match the local Expo compatibility map; this invocation reported offline fallback, so it is supporting local evidence rather than an independent online check.

During integration, one test initially failed because the coordinate validation error wording no longer matched its expected diagnostic. The diagnostic was made consistent and the relevant nine tests and full 39-test gate passed afterward. This failure was not suppressed.

## Agent execution and review status

Actual agents performed read-only planning, data/application implementation, UI implementation and independent QA test authoring/execution under disjoint file ownership. QA reported six passing real-file/SQLite scenarios and caught an independent-import concurrency conflict; the data owner repaired it with a typed conflict and verified re-read. UI/QA identified stale edit refresh and commit-aware retry issues, which were addressed before integration.

An initial usage limit interrupted the builder handoffs. On resumption, a new independent technical reviewer identified the picker staging and timestamp sort issues. The reviewer passed the repaired software and found no outstanding P0/P1 issue. The independent UI/UX reviewer then passed the status, draft release and note conflict dismissal repairs on source inspection. The UI review used two corrective passes. Device interaction and screen-reader checks remain pending.

The local DataReader now returns an allowlisted session summary. Its independent review passed, including real-file SQLite regressions that verify private notes and source GPX never enter the result. Internal entry IDs and revisions remain local. An external adapter will require a separate identity and permission policy.

## Focused integration repairs

1. Two independently created import services can race the same activity: a typed revision conflict now re-reads and verifies the canonical identity before reporting a duplicate. Generic persistence failures still propagate.
2. Canonical commit followed by projection failure can otherwise cause a blind duplicate manual retry: `CommittedWriteError` exposes known ID/revision; services attempt recovery, and UI retains the committed ID instead of resubmitting creation.
3. XML child elements could redefine their default namespace: consumed track/segment/point elements now reject foreign namespaces, with regressions.
4. No within-segment edge is not measured zero distance: distance is null when all observations are isolated; observed stationary edges can correctly yield zero.
5. Imported V2 records explicitly pin `durationBasis:'elapsed'`; summaries label it, avoiding an unsupported active-duration claim. V1 semantics stay unchanged.
6. Duplicate preview shows the retained entry and warns that its sport, timezone, notes and original source will remain unchanged.
7. Optimistic edit conflicts use a typed error and a discard/review-latest action that refreshes the entry before closing, preserving unsaved text until the user chooses that action.
8. Journal and query sorting now compare UTC instants within each local day, including V1 records without milliseconds. The file picker uses capped reads and closes its handle on every path. Expo's extra cache copy is disabled. The iOS system picker can still make its own import copy, and Android providers that return nonseekable handles may be unreadable. Verify local providers on target devices.
9. Import confirmation displays the known save status during recovery and releases the preview source after a committed result. Conflicted note edits have a visible confirmed exit that works even when refreshing fails. Hardware Back requests the same confirmation.

## Persistence, limits and rollback

V1 records are read without rewriting their schema or introducing new text limits retroactively. Imported sessions use schema V2 and contain exact original UTF-8 GPX in their canonical JSON revision; this is the atomic commit point. GPX and Markdown sidecars plus SQLite are projections rebuilt from those records. Original BOM/line endings are preserved. Revisions remain immutable. Existing SQL schema version 1 already stores versioned payloads, so no gratuitous SQL migration was introduced.

The bounded MVP trades storage space for a simple recoverable commit: editing imported notes duplicates the embedded original in a new revision. Immutable source references/compaction are future non-destructive work. Do not downgrade to an app that cannot read V2 while opening a store containing V2; preserve that directory and use a compatible app. Backups precede any future format migration. Old personal/demo namespaces and source files are not moved or deleted.

Limits are explicit: 2 MiB valid UTF-8, 20,000 timed points, XML depth 32 and 100,000 nodes; DTD/entity declarations rejected before the trusted XML validator/parser. Only unprefixed GPX 1.1 tracks in the supported namespace are consumed. Qualified timestamps must increase strictly across all segments. Distance uses a versioned adapter's within-segment coordinate calculation, with no bridge across gaps; HR/power/extensions stay null. One in-memory preview expires after ten minutes; confirmation is explicit and repeated confirmation reconciles identity. GPX import does not infer sport or original timezone—UI supplies an explicit activity choice and displays the selected device timezone.

No claim is made of native performance at these limits, OS power-loss durability, multi-process writers, tamper-proof storage, complete recording coverage, stream analytics or external Markdown editing. Source digests identify imported content; this is not a cryptographic authentication system. The existing Expo tooling audit reports three moderate findings in the inherited Expo/fingerprint/minimatch chain; no forced incompatible SDK downgrade was applied.

## Changed paths and next ready work

Changes are concentrated in `src/contracts`, `src/domain`, `src/application`, `src/infrastructure`, `src/composition`, Journal/presentation/design primitives and Library copy; new tests are `tests/wave1-*.test.ts` and explicitly synthetic `tests/fixtures/wave1`. Configuration/dependency changes are package.json/lockfile and eas.json. Root AGENTS, README, current wave reports and scope annotations were updated. No Git repository exists; no commits are claimed. A foundation ZIP and pre-change hash inventory were preserved outside deliverables.

The Wave 1 [Android preview](https://expo.dev/accounts/ebrisum/projects/training-notes/builds/4933a9f1-edf3-4a27-b345-310c75624c0b) and [iOS simulator preview](https://expo.dev/accounts/ebrisum/projects/training-notes/builds/f0dc2ab6-6fc2-4f02-866a-512b4a77a51c) finished using the verified Free plan build allowance. Installation, GPX selection, offline restart and accessibility still require a target device. The Android preview uses an embedded bundle. Physical iOS installation requires a signed device build.

The user requested progress across all waves. Independent Wave 2 software tasks began against the tested local interface while native acceptance stayed open.

For device acceptance, install the current preview and turn off connectivity before launch. Create a note and a manual session. Preview the synthetic GPX fixture, cancel, and verify there is no new journal row. Pick it again, confirm, and check elapsed time, distance and source. Import it again and verify the existing session opens without a second row. Force-close and reopen offline, then verify all three entries and the edited note persist. On both platforms, also check the picker from local storage, large text, modal dismissal and screen-reader navigation.
