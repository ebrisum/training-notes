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
