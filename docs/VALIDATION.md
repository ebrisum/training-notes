# Foundation validation — 3 December 2026

The first section records the original foundation. The current [local MVP evidence](#local-mvp-continuation) appears below.

## Automated checks

- `npm run check`: PASS. Strict TypeScript, ESLint, architecture checks and all 19 unit/integration/regression tests passed after final code integration.
- The boundary scanner covers `src/` and Expo Router `app/`, including reexports, dynamic/type imports, route bypasses, deep feature imports and cycles. Invalid-graph regression fixtures pass.
- Real Node SQLite tests cover migration idempotency, future-version rejection, schema/version transaction rollback and the repository projection. Repository tests cover canonical recovery after interrupted projections, optimistic concurrency and malformed files. Application-port replacement and persistence-error propagation are tested independently.
- Calendar/journal tests cover leap years, Monday weeks, original local dates across UTC midnight, month ordering across zones, search and nullable measurements.
- `npx expo export --platform android --platform ios --max-workers 2`: PASS for final source. Hermes bundles compiled for both platforms. Export inventory confirms only the three intended font files: Inter Regular, Inter Medium and Lora Regular.
- `npx expo-doctor@latest`: PASS, all 20 compatibility/configuration checks.

## Agent gates

Planning handed off to domain/storage and presentation section owners. Integration added boundary enforcement, documented decisions and resolved contracts. Independent technical review returned initialization, loading/navigation and route-check coverage findings; owners resolved them. The final UI/UX source review followed technical review. See TECHNICAL_REVIEW.md and UI_REVIEW.md.

## Native builds

EAS project: https://expo.dev/accounts/ebrisum/projects/training-notes

- Android development-client APK: **FINISHED successfully**. https://expo.dev/accounts/ebrisum/projects/training-notes/builds/173349c0-a79d-4e38-bd78-6cfe64c11310
- iOS simulator development-client build: **FINISHED successfully**. https://expo.dev/accounts/ebrisum/projects/training-notes/builds/cabc2eee-48d7-49ad-813d-74dc58c232f0

Both native EAS compilations completed successfully. These development clients load the current application from `npm start`; they are not store releases. A simulator build cannot be installed on a physical iPhone. A physical iOS build requires Apple signing and registered devices. Builds were submitted before the final JavaScript font-import optimization and formatting; those changes require no native rebuild and are loaded through Metro. The final local source passed the automated gate again after formatting.

The first EAS upload failed certificate-chain validation on this network. Retrying with `NODE_EXTRA_CA_CERTS` set to a PEM export of the existing Windows trusted root certificates succeeded; TLS verification remained enabled. That environment-specific PEM stays outside the project/archive. No credentials or signing keys are included in the source package; EAS manages Android signing remotely.

## Remaining verification and known limits

No emulator or physical phone is connected in this Windows environment. Native installation/launch, Expo filesystem/SQLite bridge behavior, offline restart, VoiceOver/TalkBack, large-text rendering, keyboard/focus behavior and OS power-loss durability have not been verified. Successful bundling/native compilation does not establish those outcomes.

`npm audit` reports three moderate findings in the Expo → @expo/fingerprint → minimatch tooling chain. No high or critical findings were reported. npm's proposed fix downgrades Expo to SDK 52; this incompatible change was not applied. Recheck upstream tooling before release. Application code has no remote runtime data service.

The file repository is single-process/single-writer, scans canonical revisions, and uses the SQLite index as a rebuildable projection. Paging, multi-process writers, external Markdown editing/import, sync-folder selection and large-history performance are deferred. Production starts empty; only development uses the separate, explicitly labeled synthetic store.
## Local MVP continuation

The local implementation runs through Wave 5. The review and test evidence for each part is recorded in [Wave 1](WAVE1_REPORT.md), [Wave 2](WAVE2_REPORT.md), [Wave 3](WAVE3_REPORT.md), [Wave 4](WAVE4_REPORT.md) and [Wave 5](WAVE5_REPORT.md).

The integrated `npm run check` passed strict TypeScript, ESLint, architecture boundaries, and all 89 automated tests. Production Hermes bundles exported successfully for Android and iOS. The local Expo Go manifest and both platform-specific launch JavaScript bundles returned successfully from Metro.

The Expo Go LAN route uses the SDK 58 Metro manifest and the supported Expo modules. The QR serves the source running on the development computer. Use the same Wi-Fi and keep Metro running while opening the preview. An Android internal APK is a separate embedded-bundle artifact. iOS simulator previews require a Mac and simulator. Data persistence after force-quit in airplane mode, system file picker/share behavior, VoiceOver/TalkBack and large-text layout are outstanding acceptance items.

- The [iOS simulator build](https://expo.dev/accounts/ebrisum/projects/training-notes/builds/4628b031-fc3d-4079-8b25-b88c0ded7500) completed successfully.
- The [Android APK build](https://expo.dev/accounts/ebrisum/projects/training-notes/builds/dca39629-481d-4269-ac26-29f911dfee22) completed successfully through the included EAS allowance. The [standalone APK](https://expo.dev/artifacts/eas/V7zN2whxTu8oHmPi1M3kwbO_k6T0-nUEWgNABmT24FI.apk) targets the same integrated local MVP.
- The project owner confirmed Training Notes opened on their Android phone after receiving the standalone APK instructions. This is a user-reported launch. The exact device and OS version, offline restart, and post-launch flows have yet to be captured. The Expo Go attempt reported an Android preview download error.

See the [device acceptance procedure](DEVICE_ACCEPTANCE.md) for remaining interactions to verify.

## Included offline catalogue

Wave 6A adds local starter recipes and routes their installation through the existing review. See [Wave 6A evidence](WAVE6_REPORT.md). The project owner selected offline catalogue operation. Hosted delivery and coaching are separate gates, and T15 applies when coaching is in scope.

The final integrated gate passed 98 automated tests, TypeScript, lint and architecture boundaries after the full-screen review change. Android and iOS Hermes exports contain the final collection and review screens. Technical and UI source reviewers found no unresolved blocking issues. Native keyboard, screen-reader focus, insets and actual offline installation remain unverified for this version.

The [final Wave 6A Android build](https://expo.dev/accounts/ebrisum/projects/training-notes/builds/1ba65df7-fb03-4a81-8829-60313d806780) finished on 11 December 2026. The [APK update](https://expo.dev/artifacts/eas/5E4qSaSYVkaZz2OKcRRV7Cr4Moe0ALIf5jk5kCRfMyQ.apk) uses Android version code 3 and the existing application ID and signing credentials. The earlier version code 2 preview predates the full-screen review change.

## Startup speed follow-up

The project owner asked for shorter loading and update waits. The old cold-start path scanned canonical revisions twice and rebuilt SQLite on every launch. The new path validates canonical history once with bounded concurrency, reuses the latest-entry snapshot, and repairs missing projections or a stale SQLite index. In the regression test a healthy populated journal with 24 entries and 48 revisions performs one listing, 48 reads, no projection writes, and no SQLite rebuild. Existing real-disk recovery and concurrent save tests pass. No native startup timing has been captured.

The Dashboard tab supports named personal dashboards, preserves the previous saved layout, and offers creation and recipe import when empty. Journal remains the starting screen. Settings includes the client-neutral AI recipe guide and the existing import review. [Offline dashboard and recording roadmap](OFFLINE_DASHBOARD_ROADMAP.md)

Technical source review found no blocking issue. Its storage check confirmed the fast path does not detect same-revision corruption confined to the SQLite payload. Journal reads still use canonical files, and missing or stale projection metadata triggers a rebuild. Restore payload verification before using the index payload as a trusted read path.

The final integrated check passed 101 tests, strict TypeScript, lint and architecture boundaries. Android and iOS Hermes bundle exports succeeded. The [Android update build](https://expo.dev/accounts/ebrisum/projects/training-notes/builds/d1003659-7893-47f1-96ef-0bf0a00b84c4) finished. Its [verified APK](https://expo.dev/artifacts/eas/q39xUR-A13gTc_FxS5MonFmpR5Thw-wKU-hRvk0UA_0.apk) uses Android version code 4. Check an in-place update with a populated journal and confirm the older dashboard appears under Dashboard. Physical-device launch timings remain open.

## Personal dashboard gestures

`npm run check` passed 109 tests, strict TypeScript, ESLint and dependency boundaries. The eight focused tests cover grid bounds, snapping to renderer sizes, ties, padding against grid edges, and preview reflow. Independent source review checked the long-press and resize responders, pinned previews, explicit save, and cancellation when navigation or the app loses focus.

Android and iOS Hermes exports succeeded. The [Android gesture build](https://expo.dev/accounts/ebrisum/projects/training-notes/builds/04b42b51-a30a-4427-bc82-57a43b9358eb) finished on 14 December 2026. Its [verified APK](https://expo.dev/artifacts/eas/vkPOowzuCgPXNjPttf-4F8u-mqIdl6_ko_jwEnFgD4U.apk) uses version code 5 and contains the gesture UI. Native touch and scroll arbitration, corner dragging, interruption and edge scrolling still need device checks. Large text and accessible move/size controls are covered by the [device procedure](DEVICE_ACCEPTANCE.md).

UI source review identified a possible edit-mode overlap between the resize grip and wrapped text on narrow tiles. It also flagged guidance that can appear before all the described controls are available. Check both on a physical phone before the next grouped UI update.

## Native recording preview

The final source gate passed 142 automated tests, strict TypeScript, lint and architecture boundaries. This includes durable recording lifecycle cases and packet fixtures for standards-based sports sensors. Native config introspection shows the Android location foreground service, background location and BLE permissions and the iOS location background mode and Bluetooth permission text. The initial recorder slice targets the [Android version-code-6 preview](https://expo.dev/accounts/ebrisum/projects/training-notes/builds/b0f8d25a-20ff-4e87-a928-1b9eef10deeb). Device acceptance remains open for locked-screen GPS, actual Polar H10 and indoor trainer notifications, and recovery after an OS interruption. [Recording guide](RECORDING.md)

Android and iOS release bundles exported successfully. The Android build finished on 14 December 2026. The [APK](https://expo.dev/artifacts/eas/-p1krsBzcwPnHdM8e9obeuq_LTYNcH7iKKW7VNViHXU.apk) was downloaded and its embedded recorder and background task markers were verified.

Source review found no remaining blocking defect. Before a wider release, clarify the Android background-permission handoff in outdoor setup, explain interrupted GPS pauses in the status area, and check the large live digits at maximum system font sizes. Earlier app builds cannot read the new recorded-session schema.

## Control-first backend Phase 1

`npm run check` passed strict TypeScript, ESLint, architecture boundaries and all 148 tests. The PostgreSQL integration tests verified atomic rollback, owner-scoped references and successful round trips for all four Zod contracts. Independent technical review verified the follow-up corrections for integer limits, UUID normalization, JSONB-compatible text and immutable binding defaults. The installed mobile preview uses its existing offline SQLite store. [Phase 1 decisions](CONTROL_FIRST_PHASE1.md)

## Offline post-workout proposals

`npm run check` passed strict TypeScript, ESLint, architecture boundaries and all 163 tests. The focused tests cover canonical save before queueing, recovery and deduplication, off-day recording and planned completion, current-session evidence, competing alternatives, stale proposals, replay-safe approval and override, and rollback. Independent review verified the completion deduplication fix and current-session measurement path. [Phase 2 guide and device checks](CONTROL_FIRST_PHASE2.md)

Android and iOS Hermes bundle exports succeeded. Both bundles include the Accept, Keep, Override and off-day controls. Physical-device installation, interaction and offline-restart checks remain open.

The [Expo Android preview](https://expo.dev/accounts/ebrisum/projects/training-notes/builds/49749486-a9dc-4538-b1bc-42b32ff499cf) finished with version code 7. The [standalone APK](https://expo.dev/artifacts/eas/RdQcB0-n3-bExoFFY79TyEYQ5t3DiOfRbAT-d8l9is4.apk) was downloaded and opened as an archive to verify its manifest, embedded bundle and proposal control labels.

## Calendar, session maps and Settings

`npm run check` passed strict TypeScript, ESLint, architecture boundaries and all 185 tests. Calendar tests exercise the dedicated-provider contract against a test double, including opt-in import sharing, conservative deletion using Google’s whole-event version, timing changes, conflicts, expired authorization and stale reviews after pausing import sharing. Map tests check recorded route data, gaps, geometry and timeline selection. Independent review checked the Calendar, Journal and Settings entry points and default-off online maps.

Live Google authorization and sync require project registration and an approved test account. See [Google Calendar setup](GOOGLE_CALENDAR_SETUP.md). Physical-device map loading, gestures and external account sign-in remain open.

Android and iOS Hermes bundle exports succeeded. Both include calendar review, street-map and Settings controls. The public OpenFreeMap style endpoint returned a valid style in a request containing no athlete data.

The [Expo Android preview](https://expo.dev/accounts/ebrisum/projects/training-notes/builds/b7ed405c-da98-4dd4-a498-7e47ecea0540) finished with version code 8. The [standalone APK](https://expo.dev/artifacts/eas/TpvS3pO6r3AnE2C84mPuVFgUKpOagOtPzS0U1cO617c.apk) was downloaded and verified for its manifest, embedded controls, native MapLibre library and the same public signing fingerprint as the previous preview.

## Session Studio

`npm run check` passed strict TypeScript, ESLint, architecture boundaries and all 202 tests. Focused cases cover plan and imported agenda selection, personal effort estimates, manual rate fallback, explicit online requests, GPS gap preservation, independent field layouts, recording recovery, and local saving of recorded and planned routes. Both foot and bicycle provider endpoints returned geometry for public test waypoints. A public foot-route calibration smoke test returned a 4.685 km closed loop for a 4.5 km target. These requests contained no athlete data. [Session Studio workflow and phone checks](SESSION_STUDIO.md)

Android and iOS Hermes bundle exports succeeded. The embedded bundles contain agenda selection, route generation, planned-route saving and independent review metrics. On-device location consent, recording while locked, map/chart gestures and Bluetooth field behavior remain device checks.

The [Expo Android preview](https://expo.dev/accounts/ebrisum/projects/training-notes/builds/a1bf9e54-4d3b-400a-b907-ac604ea94834) finished with version code 9. The [standalone APK](https://expo.dev/artifacts/eas/OQa7HYpj02ggXKe2yOh09-9tINUUp5WB9LmDgHgFfD4.apk) was downloaded and verified for its manifest, native MapLibre library, embedded setup, live and review controls, and the same public signing fingerprint as the previous preview.

## Calendar and recording foundation

The integrated gate passed 216 automated tests, TypeScript, lint and architecture boundaries. Focused additions cover named-plan snapshots and visibility, calendar metadata and editable imports, combined ICS export, legacy dashboard defaults, recoverable Journal removal, raw SQLite packet capture, and the timing boundary between packet receipt and pause. Android and iOS Hermes bundle exports succeeded.

Independent technical review checked ordering of writes around recording transitions, persistence of capture-loss markers and Calendar-to-recording validation limits. Focused SQLite and session setup checks passed after corrections. The visual review compared the shared Record action and navigation with the supplied Modern Analog reference. The Journal uses labeled Record and Add actions. Native large-text layout, screen-reader announcements and touch handling remain device checks.

Google setup still needs an Android OAuth client for the preview certificate. Physical record, Bluetooth and calendar sync checks require the signed app, compatible devices and a configured test Google account. [Foundation workflows](FOUNDATION_WORKFLOWS.md) · [Google Calendar setup](GOOGLE_CALENDAR_SETUP.md)

The [Expo Android preview](https://expo.dev/accounts/ebrisum/projects/training-notes/builds/0842ab30-3743-44c1-8f83-4d581b0e5c66) finished with version code 10. The [signed APK](https://expo.dev/artifacts/eas/5L3hS_u0soY0Iq5a5RIwTJJtSo1V1C4lrz1iTg4Aijc.apk) contains the Android manifest, native MapLibre and the updated embedded workflow controls. Its signing certificate matches the previous preview and the OAuth setup checklist. The APK has not been installed on a physical device in this workspace.
## Android launch recovery

The version-code-10 custom tab bar passed a hook-using component directly to the Expo Router tab rendering callback. The router invokes that callback from its safe-area context consumer before a component mounts, which triggers the React Native invalid-hook error at startup. The version-code-11 adapter returns a React element so the component mounts under React. This repair increments the Android package version and preserves the existing package ID, storage paths and migrations.

The focused regression invokes the real layout's tab bar callback directly, matching Expo Router's call pattern. It reproduced the hook call on the earlier wiring and passed with the adapter. A launch on the affected Galaxy A54 remains the device confirmation.

The source gate passed TypeScript, lint, dependency boundaries and all 217 tests. An Android Hermes release bundle exported successfully.

The [version-code-11 Android repair](https://expo.dev/accounts/ebrisum/projects/training-notes/builds/457a68d3-4a89-4042-a002-c36a018f6a97) finished. Its [APK](https://expo.dev/artifacts/eas/BlY_3sKMLvh8bgVPRxePwnl28CymMxvfP_xnAckmwbM.apk) includes the release bundle. Manifest inspection verified the package and version code, and certificate extraction confirmed the signature matches version 10. The repair can be installed as an in-place update.
