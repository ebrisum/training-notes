# Wave 1 independent QA

Date: 3 December 2026. This report covers the software acceptance slice only. Native picker, Expo filesystem/SQLite bridge, actual phone restart, offline launch and accessibility behavior need separate target-device evidence.

## Owned paths and independence

QA owns `tests/wave1-qa.test.ts`, `tests/fixtures/wave1/` and this report. It does not implement or modify production services, shared contracts, migrations, dependencies or another builder's tests. All source observations and locations are clearly synthetic. The actual existing repository, application services, XML adapter and SQLite index are exercised through frozen ports.

The integration adapter uses a real generated temporary directory, actual UTF-8 filesystem reads/writes/renames, disk-backed Node SQLite, closed/reopened database connections and deletion/rebuilding of the index. It is a separate test adapter, not proof of the Expo native adapter or OS crash durability.

## Acceptance coverage

| Requirement | Independent scenario | Evidence status |
| --- | --- | --- |
| T01 software portion | GPX preview creates no record; confirmation creates V2 provenance/source; fresh repository and disk database restart retain the activity, local date and exact source content | PASS in software scenarios; native acceptance unverified |
| T02 | Lexically different XML with the same observations reconciles to one activity; absent heart rate/power remain null; concurrent confirmations create one canonical activity | PASS in software scenarios |
| T03 | Delete SQL index, construct a fresh repository/index, rebuild and compare bounded query/result revision and source hash; earlier note revisions remain | PASS in software scenarios |
| T17 software/source portion | Manual creation and optimistic note editing use typed commands; query filters preserve local calendar day; basic UI flows inspected after integration | Software tests pass; source observations only, native UI unverified |
| Input integrity | External DTD/entity, malformed XML, excessive depth/points and unsafe filename metadata cannot alter active records | PASS in software scenarios |
| Draft safety | Cancellation, expiry, replacing the one outstanding preview, duplicate confirmation and independent concurrent duplicate requests | PASS in software scenarios |
| Recovery | Failure before canonical JSON commit installs nothing; failure writing the source projection leaves recoverable canonical source and regenerates original GPX after restart/index rebuild | PASS in software scenarios |

The query tests assert half-open original local dates, AND tag/sport filtering, bounded output, explicit unknown coverage, stable ordering and an input revision that changes when an eligible record outside the first page changes. They do not equate absent recordings with known rest days.

## Gate status — lead integration addendum

The QA agent reported 6/6 independent real-disk/SQLite scenarios passing before its usage-limit failure interrupted its final report. The lead reran the entire integrated suite after repairs: all 39 tests passed, including those six QA scenarios. This addendum records execution evidence; it is not an independent final reviewer verdict.

QA found a concurrent independent-import race and requested a typed conflict/re-read repair; the data owner implemented it and the regression passes. QA also identified stale note conflict refresh; UI added an explicit discard/review-latest action. The lead subsequently added namespace, null-distance and elapsed-duration regressions. Native T01/T17 portions remain unverified. Overall wave is BLOCKED pending independent final review and native evidence; no full scenario PASS is asserted from Node adapters.
