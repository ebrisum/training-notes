# Dashboard designer — implementation record

Source of truth: [dashboard-designer/SPEC.md](dashboard-designer/SPEC.md). Visual reference: `dashboard-designer/screens/*.dc.html` (reference markup only, never shipped). Theme: [dashboard-designer/tokens.json](dashboard-designer/tokens.json), mirrored in `src/design-system/designerTokenValues.ts` and checked equal by `tests/dashboard-designer.test.ts`.

## Where things live

| Concern | Path |
|---|---|
| Contracts (recipe, module, dashboard, draft, capability, snapshot, ports) | `src/contracts/designer.ts` |
| Visual registry, limits, size spans | `src/domain/designer/registry.ts` |
| Validator (SPEC §6, ten checks in order, `{ok, code, path, message, hint}`) and shape derivation | `src/domain/designer/validator.ts` |
| Ordered-list layout, dense packing, insert/move/resize/duplicate, layout ops | `src/domain/designer/layout.ts` |
| On-device calculation engine, module states, results cache | `src/domain/designer/engine.ts` |
| Capabilities from the journal | `src/domain/designer/capabilities.ts` |
| Starter templates, `dashboard.layout/1` share/import | `src/domain/designer/templates.ts` |
| Drafts, permission levels, AI context/draft files | `src/domain/designer/drafts.ts` |
| Sandbox static checks, CSP document, look check | `src/domain/designer/sandbox.ts` |
| Snapshot parsing and migration from the x/y personal dashboards | `src/domain/designer/snapshot.ts` |
| Service + file adapter | `src/application/DesignerService.ts`, `src/infrastructure/ExpoDesignerFiles.ts` |
| Screens | `src/features/designer/*` (routes in `app/designer*.tsx`, Dashboards tab) |
| Desktop MCP companion | `scripts/designer-mcp.mts` (`npm run mcp:designer -- --folder <dir>`) |

Screens map to the handoff: Main (view/edit, tablet 3-pane) → `DesignerDashboardScreen`; Add module → `AddModuleScreen`; Builder → `BuilderScreen`; Draft review (recipe, layout, sandbox, level-1 ask) → `DraftReviewScreen`; AI connection → `AiConnectionScreen`; Templates/share/received → `TemplatesScreen`; dashboards list → `DesignerHomeScreen`; dev visual gallery → `VisualGalleryScreen`. The previous recipe-installed dashboards remain reachable at Dashboards → More → Installed recipe dashboards.

## Decisions taken where the spec left a choice

1. **MCP architecture: option (a), desktop companion.** The phone shares a schema-only `trainingnotes.ai-context/1` file (metrics, visuals, dashboards and recipes, no session values) into a folder the desktop can read. `scripts/designer-mcp.mts` serves the level-0 tools from it and writes `trainingnotes.draft/1` files into `<folder>/drafts/`. The phone imports a draft (AI connection → Import draft file, or paste), validates it again and shows it as a draft. `preview_stats` becomes a request the phone asks the user about; the answer goes out with the next context file (`outbox`). Level-2 tools (`query_sessions`, `get_stream`) are refused by the companion. This keeps the phone offline-first and matches the existing desktop MCP server.
2. **Session averages.** The journal stores per-session averages, not streams. `where` conditions (e.g. 135–145 bpm) are evaluated on session averages and the caveat says "checked on session averages". `decoupling` and `best_effort` render as "Needs second-by-second streams".
3. **Empty buckets.** `count`, `sum` and `time_in_range` of an empty bucket are 0 (nothing happened); every other measure is `null` and drawn as a gap. Every gap month is named in the caveat.
4. **Derived colours.** Colours used by the reference screens but unnamed in tokens.json live in `derivedColors` (verbatim hex from the screens). The dark palette is derived from the app's existing dark palette because tokens.json defines light only.
5. **Sandbox tier.** Implemented with `react-native-webview` behind the Experimental modules switch (Dashboards → More → AI connection → Preferences, default off). Static checks reject network, storage, navigation, eval and timers; the page runs under `default-src 'none'` and only `about:blank` may load. Look check: palette, fonts, contrast, bounds, readability/time.
6. **Fonts.** Source Serif 4 (display) and Inter 400/500/600 via `@expo-google-fonts`.

## Verification status

`npm run check` (typecheck, lint, boundaries, all tests) passes. Domain behaviour is covered by `tests/dashboard-designer.test.ts`. Native rendering, gestures (long-press drag, resize handle), WebView sandbox, fonts and file pickers have **not** been checked on a device; follow [DEVICE_ACCEPTANCE.md](DEVICE_ACCEPTANCE.md) and the visual gallery (Dashboards → More → Visual gallery, development builds) before release.

## v0.3 — reliability

| Area | What it does | Where |
|---|---|---|
| Sandbox | Strict CSP (no network, fonts, media, workers, frames, forms), only `about:blank` navigation, 1.5 s draw limit, SVG re-checked against an element/attribute allowlist before it reaches the native renderer. Fourteen escape attempts run in headless Chromium in CI: zero outside requests. | `domain/designer/sandbox.ts`, `SandboxView.tsx`, `tests/sandbox-escape.test.ts` |
| Signed exchange | The phone makes a 160-bit pairing key (`TNP-…`); the user pastes it once into the companion (`npm run mcp:designer -- pair`), which keeps it outside the synced folder. Context and draft files carry HMAC-SHA256 over canonical JSON. The phone refuses unsigned, other-key, tampered, replayed and stale (> 14 days) drafts; the companion refuses a context it cannot verify. | `domain/designer/exchange.ts`, `openDraftFile` in `drafts.ts`, `scripts/designer-mcp.mts` |
| Version checks | Both files carry `protocol` (now 2); the context file also carries the app and designer-file versions. A mismatch names the side to update and imports nothing. Contract test runs the real companion process against the phone's code. | `protocolProblem`, `tests/designer-v03.test.ts` |
| Migrations | Designer file schema v2 (adds `savedAt`, `appVersion`). Upgrades run one step at a time (`MIGRATIONS[n]` → n+1), each tested. An upgraded file is written as a new revision; the old revision file is never rewritten. Files from a newer app are refused untouched. | `domain/designer/snapshot.ts` |
| Restore | Dashboards › More › *Saves and recovery* lists the last 30 saves and restores any of them as a new save, keeping drafts, permissions and activity. | `DesignerService.saves/restore`, `DesignerSavesScreen.tsx` |
| Concurrent changes | Saves always build on the latest file and retry on a revision conflict. Edit mode saves with a three-way merge against the version editing started from: modules added meanwhile (an approved draft) are kept, the user's own edits win on conflict, and a short note says what was merged. | `domain/designer/merge.ts`, `useDesigner.mutate`, `DesignerDashboardScreen.persist` |
| Version history | Per dashboard: last 20 versions with a plain-language change list; restoring is itself a new version, so it can be undone. | `VersionHistoryScreen.tsx`, `restoreVersion` |
| Device tests | Checklist D01–D12 in `docs/DEVICE_ACCEPTANCE.md`; Maestro flows for D01, D02, D03, D05, D08 in `.maestro/`. In sample mode *Receive a sample proposal* produces a signed draft on the phone, so the review flow can be tested without a computer. | |
| CI | Every push and pull request: typecheck, lint, boundaries, all tests including the Chromium sandbox test. A `v*` tag also builds the preview APK on the GitHub runner with `eas build --local` (no EAS build quota used) and attaches it to a GitHub Release (needs the `EXPO_TOKEN` repository secret for signing). | `.github/workflows/` |
