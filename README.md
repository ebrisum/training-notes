# Training Notes

A lightweight local-first endurance journal for iOS and Android, built with React Native, Expo Development Builds, Expo Router and strict TypeScript. The Modern Analog visual system follows the supplied design references.

Training Notes opens on Journal. The bottom tabs are Journal, Dashboard, Calendar and Settings. The local app includes notes and completed sessions, GPX import, metrics, workout planning, personal dashboards, approval-based adjustments and portable recipes. Settings → Recipes offers included starter dashboards that can be reviewed and installed offline. [Validation](docs/VALIDATION.md) records tested capabilities and device checks. The desktop [MCP draft server](docs/WAVE5_MCP.md) validates and drafts the same recipes for review in the app. The Dashboard tab is the [dashboard designer](docs/DASHBOARD_DESIGNER.md): ordered module lists, templates, a manual builder and AI drafts that never install without a tap.

Journal → New entry → Record a session opens the indoor and outdoor recorder in a native build. See [Offline recording and sensor setup](docs/RECORDING.md) for current GPS and Bluetooth capabilities.

## Run locally

Use the Node version supported by the installed Expo SDK. Install dependencies from the lockfile with `npm ci`.

Verified here with Node 22.14.0. On Windows where PowerShell blocks npm.ps1, use `npm.cmd` and `npx.cmd`.

```sh
npm run check
npm start
npm run android
# On macOS with Xcode:
npm run ios
```

`npm start` launches Metro for a development client. `npm run android` builds and installs through an Android SDK/JDK setup. `npm run ios` needs macOS and Xcode. Native development builds include `expo-dev-client`.

To preview with Expo Go, run `npx expo start --go --lan` from the app directory. Keep the computer and phone on the same Wi-Fi and keep Metro running. On Android scan in Expo Go. On iPhone scan with Camera and open Expo Go. The development build is the acceptance target for native testing.

For EAS development builds, authenticate your Expo account, configure a project and platform signing as needed, then run `npx eas-cli build --profile development --platform android` or `--platform ios`. The `ios-simulator` profile targets an iOS simulator build. EAS builds use a remote service only for build distribution, not application data storage. Credentials and signing configuration are not included in this deliverable.

This checkout remains linked to [your Training Notes EAS project](https://expo.dev/accounts/ebrisum/projects/training-notes). The standalone Android `preview` APK profile embeds the JavaScript bundle. The `preview-simulator` profile embeds the iOS bundle and requires a Mac with an iOS simulator. See [Validation](docs/VALIDATION.md) for build versions. A physical iPhone needs a signed device build and Apple device registration.

Personal storage is now the default in development and preview builds. To inspect the old fictional examples, explicitly start development with `EXPO_PUBLIC_TRAINING_NOTES_DEMO=1`; this opens the separate legacy development namespace in read-only mode. Existing personal and demo files are preserved. Demo mode cannot activate in a standalone release/preview build.

GPX support is deliberately bounded: UTF-8, unprefixed GPX 1.1 tracks with strictly increasing, timezone-qualified point timestamps, at most 2 MiB and 20,000 points. HR/power/extensions are not imported. Distance only joins observations within a track segment; no eligible edge means unknown distance. Duration is elapsed time, including gaps. Original UTF-8 bytes are recoverable from canonical V2 records and regenerated as local GPX sidecars. V1 records retain their original schema.

## Checks

`npm run typecheck`, `npm run lint`, `npm run boundaries` and `npm test` can be run separately. Tests use Node's SQLite test adapter and the same repository/index contracts, including migration and interrupted-projection recovery checks. The AST boundary checker has invalid-graph regression fixtures. `npm run check` runs the full automated gate.

Native export or Metro success validates JavaScript bundling only. A working iOS/Android development binary must be built, installed and launched separately. Consult the validation record delivered with this project for checks actually completed and remaining environment limitations.

## Architecture and project guidance

See [architecture](docs/ARCHITECTURE.md), [decisions](docs/DECISIONS.md), the [MVP wave plan](docs/WAVE_PLAN.md) and the [offline dashboard and recording roadmap](docs/OFFLINE_DASHBOARD_ROADMAP.md). Supplied architecture specifications are retained under `docs/source` as reference. Hosted distribution, Bluetooth, native health integrations, billing and coaching have separate later scope.

The original PNG and HTML designs are preserved in `docs/reference-design`. [AGENTS.md](AGENTS.md) records the requested agent handoff and review workflow for later development.

The control-first backend Phase 1 adds standalone PostgreSQL migrations and TypeScript contracts under `backend/`. See the [Phase 1 decisions and verification](docs/CONTROL_FIRST_PHASE1.md).

Phase 2 evaluates workout rules on-device and keeps proposed changes pending until review. See the [offline rule and proposal guide](docs/CONTROL_FIRST_PHASE2.md).

See [Calendar, session maps and Settings](docs/CALENDAR_MAPS_SETTINGS.md) for schedule exchange, on-device route inspection, opt-in street tiles and the [Google registration checklist](docs/GOOGLE_CALENDAR_SETUP.md).

See [Session Studio](docs/SESSION_STUDIO.md) for agenda-linked recording, route recommendations and reuse, and independent live and review fields.

See the [foundation workflows](docs/FOUNDATION_WORKFLOWS.md) for calendar plan management, recording, dashboard defaults and raw data export.
