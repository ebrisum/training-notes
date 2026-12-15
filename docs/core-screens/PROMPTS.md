# Claude Code prompts — core screens

How to run:
1. Copy this folder into the repo as `docs/core-screens/`.
2. Paste `CLAUDE-snippet.md` into the repo's `CLAUDE.md`.
3. One phase per Claude Code session: new git branch → `/clear` → plan mode (Shift+Tab) → paste the prompt → check the plan → let it build → run the tests → merge.

---

## Phase 0 — Orientation (no code)

```
Read docs/core-screens/SPEC.md, docs/core-screens/tokens.json and every file in docs/core-screens/screens/
(HTML reference markup, not code to ship).

Then explore the codebase and tell me:
1. Where Record, Journal, Calendar, Settings and the session detail screen live today, and how navigation works.
2. How BLE scanning/connecting, recording, session storage (files + database) and plan import work now.
3. What already matches SPEC.md and what is missing or different, screen by screen.
4. A plan that maps phases 1–8 of docs/core-screens/PROMPTS.md onto real files, with risks and open questions.

Write the plan to docs/core-screens/PLAN.md. Do not change code.
```

## Phase 1 — Theme, navigation and shared parts

```
Implement phase 1 from docs/core-screens/PLAN.md:
- Theme from docs/core-screens/tokens.json (colours, Inter + Source Serif 4, sizes). Replace hard-coded colours on
  the screens this project touches.
- Bottom navigation exactly as SPEC §0 (Journal, Dashboard, raised Record button, Calendar, Settings).
- Shared components: ScreenHeader (back link + serif title), SectionLabel, ListCard with rows, StatusDot,
  CapabilityChip, SegmentedControl, PrimaryButton, SportIcon (line icons; no emoji).
- A util that strips emoji from imported workout titles for display (keep the raw title stored).
Add a dev-only screen that shows every shared component. Run the app and show me screenshots if you can.
```

## Phase 2 — Sensors and capability detection

```
Implement SPEC §2 and screens/Sensors.dc.html:
- BLE scan + connect, mapping services to capabilities with the table in SPEC §2 (0x180D, 0x1818, 0x1816, 0x1814,
  0x1826, 0x180F, 0x180A). Read flags to decide RR intervals, L/R balance, stride length.
- Unknown devices: subscribe to notify characteristics and record them as raw number_series.
- Device store (id, name, services, capabilities, battery, auto-connect) and auto-reconnect.
- Sections: Yours, Nearby · searching, Unknown device, Also on this phone (GPS & motion, Health Connect /
  Apple Health, Import a file).
Write unit tests for the service → capability mapping using recorded advertisement/characteristic fixtures.
```

## Phase 3 — Activity profiles and Recording settings

```
Implement SPEC §4 and screens/RecordSettings.dc.html:
- ActivityProfile model and storage, with defaults for Outdoor run, Indoor ride, Outdoor ride, Swim.
- Recording pages editor (page previews with field slots, tap slot → metric picker from capabilities, add page).
- Behaviour settings, summary metric list (toggle + drag to reorder), summary sections chips.
- "Everything recorded" is always on and not listed as a toggle.
Tests: profile defaults, reorder, slot change persists, migration from current settings.
```

## Phase 4 — Record set up and live recording

```
Implement SPEC §1 and §3 with screens/RecordSetup.dc.html and screens/RecordLive.dc.html:
- Set up: today's plan card (if any) presets activity/environment/targets; activity tiles; outdoor/indoor;
  sensor status list; screens row; Start with the "connecting" two-tap behaviour.
- Live: pages from the active profile; outdoor page 1 uses the existing map module with live track and position;
  status pill + sensor icons (amber on dropout); elapsed + 3 fields + secondary line; Lap / Pause / Finish.
- Recording engine: 1 Hz per channel, gaps not zeros, pause as an event, continuous crash-safe writes.
Test: kill the app mid-recording and show the session is recovered on next launch.
```

## Phase 5 — Session summary (also the Finish screen)

```
Implement SPEC §6 with screens/Session.dc.html:
- Same screen from Journal and after Finish (then with the "Saved · Undo" banner).
- Summary grid driven by the activity profile; zone bar; notes/tags/RPE inline editing; chart with channel chips
  and crosshair; moments from the analysis engine; laps table; "Everything recorded" rows.
- Undo after Finish deletes the session and returns to the paused live screen.
Reuse dashboard chart parts if they exist; otherwise build the chart so the dashboard can reuse it later.
```

## Phase 6 — All recorded data, files and export

```
Implement SPEC §7 with screens/SessionData.dc.html:
- Session folder layout from SPEC §7 (original.fit read-only, streams.csv, route.gpx, notes.md, session.json).
- Channel list with rate, sample count, source device; max 3 ticked.
- Stacked charts with shared time axis and range selection; range stats; Save as moment.
- Virtualised second-by-second table with "—" for missing samples; must scroll a 6-hour session smoothly.
- Open in Files and Export (FIT, CSV, GPX, JSON via share sheet).
Tests: CSV row count = session seconds; original file hash unchanged after export and edits.
```

## Phase 7 — Journal and Calendar

```
Implement SPEC §5 (screens/Journal.dc.html) and SPEC §8 (screens/Calendar.dc.html):
- Journal: week groups with totals, row layout with thumbnails (route or power/HR line), filter chips, search,
  empty-recording row (Keep / Discard), plan mismatch row (Change sport / Unlink), Matches plan chip, note rows.
- Calendar: done = filled dot, planned = ring; legend + week count; selected day heading (Inter, not serif);
  week progress bar; agenda cards (done / planned with Start, Move, Edit); add to day; clean plan titles.
- Calendar Start opens Record set up with that plan preselected.
```

## Phase 8 — AI connection, connect page and MCP packaging

```
Implement SPEC §9 and §10 with screens/AIConnect.dc.html and screens/AIConnectDesktop.dc.html.
First propose the pairing transport (local network, shared iCloud/Drive folder, or relay) with trade-offs for
our codebase and wait for my choice.

Then:
- Package the MCP server (now scripts/mcp.mts) as an npm package with a bin entry so `npx -y <package>` works,
  plus a Claude Desktop extension bundle (.mcpb) from the same entry point. Keep the current
  schema-only + JSON draft behaviour when not paired.
- Phone: status card, add-an-app rows (send link / copy command / copy config), 6-character pairing code
  (10 min), access levels, activity log, disconnect all.
- Connect page (responsive web page): app tabs with one-click install where the app supports it, JSON fallback,
  Claude Code command, pairing code input (prefilled from ?code=), three copyable starter prompts, tools panel.
- Replace the placeholder package name @training-notes/mcp everywhere with the real one I give you.
Test end-to-end with Claude Desktop: install, pair, ask for a module, see the draft arrive on the phone.
```
