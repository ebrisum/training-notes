# Claude Code prompts, phase by phase

Run each phase in a fresh Claude Code session (`/clear` between phases), on its own git branch, and merge only when its tests pass. Start each phase in **plan mode** (Shift+Tab until it shows "plan mode"), read the plan, then let it build.

---

## Phase 0 — Orientation and plan (no code)

```
Read docs/dashboard-designer/SPEC.md, tokens.json, recipe.schema.json and the screens in
docs/dashboard-designer/screens/ (HTML reference markup, not code to ship).

Then explore this codebase and tell me:
1. Stack, folder structure, state management, storage layer and how sessions/streams are stored today.
2. Where the existing Journal, Library and the current "Cycling endurance" dashboard live, and what of
   SPEC.md already exists (even partly).
3. Which chart library (if any) is used, and whether it can draw every visual in SPEC §4 within our tokens.
4. A phased implementation plan mapped onto real file paths, following the phases in
   docs/dashboard-designer/PROMPTS.md, with risks and open questions.

Do not write code yet. Write the plan to docs/dashboard-designer/PLAN.md.
```

---

## Phase 1 — Data model, tokens, registry, validator (pure logic, fully tested)

```
Implement Phase 1 from docs/dashboard-designer/PLAN.md:
- Types for Dashboard, ModuleRef, Draft, Capability, Recipe (SPEC §2, §5).
- Design tokens from tokens.json as the single theme source; replace hard-coded colours in
  existing dashboard code with tokens.
- Visual registry (SPEC §4) incl. accepted shapes, sizes, maxSeries, requirements.
- Shape derivation from a recipe (SPEC §4, "Data shape derivation").
- Validator implementing SPEC §6 in the exact order, returning the error payload format from SPEC §6.
  Validate structure against recipe.schema.json.
- Migration: convert the existing dashboard to the new model (ordered modules + size keys).

Write unit tests for every validation code (one passing and one failing case each) and for shape
derivation. No UI changes in this phase. Run the tests and show me the results.
```

---

## Phase 2 — Calculation engine (on device)

```
Implement Phase 2: the recipe engine that turns a Recipe + local session data into the derived shape.
- All measure.fn values from SPEC §5, grouping, time ranges (ISO 8601 durations), `where` conditions
  with minDwell, comparisons (previous_window, goal, plan).
- Gaps are null, never 0. Partial current period is flagged, and excluded from averages.
- Caveat line generation (e.g. "14 of 16 rides · 2 without power", "September: no qualifying rides").
- Auto subtitle from a recipe ("Indoor rides ≥ 45 min · per month · last 180 days").
- Cache results per (recipe hash, data version); recompute only when new sessions arrive.

Tests: use fixtures built from real FIT files in the repo (or create small synthetic ones). Include the
"Power at 135–145 bpm" example from SPEC §5 and check the September gap.
```

---

## Phase 3 — Chart parts and module frame

```
Implement Phase 3: the module frame and chart parts.
- ModuleCard: anatomy from SPEC §8 (title, auto subtitle, value, visual, caveat, badges) and all six
  states (loading skeleton, no data, gap, partial, device missing, broken recipe).
- Chart parts, in this order: stat, stat_change, stat_trend, line, bars, zones, scatter, compare,
  goal_ring, histogram, range, rolling_mean, cumulative, calendar, table, notes_tags. Leave
  session_story, best_efforts, route_map, small_multiples for later but register them as "coming soon".
- Each chart part only receives data + size + tokens; it cannot take colours from the recipe.
  Series colours come from tokens in fixed order (series1, series2, reference).
- Match screens/Main.dc.html and screens/Catalogue.dc.html for spacing, type and colours.

Add a debug screen (dev builds only) that renders every visual at every allowed size with sample data,
plus every state, so we can check them by eye.
```

---

## Phase 4 — Layout engine and edit mode

```
Implement Phase 4: dashboard layout and edit mode, matching screens/Main.dc.html (phone) and
screens/Tablet.dc.html (tablet).
- Dense grid packing of the ordered module list: 2 columns phone, 4 tablet, row 84, gaps 8/10
  (tokens.grid). XL renders as L on phone.
- Edit mode: tap to select (2 px accent border + ring), size picker with disallowed sizes disabled,
  drag to reorder, resize handle that snaps to allowed sizes, move up/down, duplicate, remove, undo
  (dashboard versions), Cancel / Add module / Done.
- Scope chips (sport, range, devices) that all modules inherit.
- Free space tile and limits (24 modules, 2 XL) from SPEC §3.
- Tablet: left palette (drag onto grid), right inspector for the selected module.
Persist through the existing storage layer.
```

---

## Phase 5 — Add module catalogue and manual builder

```
Implement Phase 5 from screens/AddModule.dc.html and screens/Builder.dc.html:
- Catalogue: search, tabs (Catalogue / From a metric / Ask AI), "your data on this phone" chips from
  capabilities (incl. unknown fields shown dashed), visual categories with allowed sizes.
- Builder: live preview at the top using the Phase 2 engine, recipe rows (metric, measure, sessions,
  only when, group by, time range), Show as (only visuals that accept the derived shape; others
  shown disabled with the reason, e.g. "Scatter · needs a 2nd metric"), size, empty behaviour.
- The builder produces a Recipe and runs it through the same validator as AI drafts.
- Unknown metric flow: name + unit for a number_series (SPEC §9).
```

---

## Phase 6 — Drafts inbox and MCP server

```
Implement Phase 6. First, help me decide where the MCP server runs (SPEC §10, "Open architecture
decision"): list trade-offs for our codebase and recommend one. Wait for my answer before coding the
transport.

Then:
- Drafts store and Library › "Drafts waiting" list; draft review screen per screens/AIDraft.dc.html
  (prompt, readable recipe, local preview, checks list, "Claude saw your available metrics, not your
  training records", Discard / Edit / Add to dashboard), 7-day expiry, max 3 waiting.
- MCP server with the tools in SPEC §10, exact input/output JSON schemas, tool descriptions that state
  the rules (no styling, relative placement, drafts only).
- Validation errors returned to the AI as SPEC §6 payloads; 3 fix attempts.
- Permission levels 0/1/2 with "Allow once" / "Always for this AI" prompts in the app, and an activity
  log in Library › AI connection.
- Test it end-to-end with Claude desktop: ask "Is my power going up at the same heart rate?" and check
  the draft arrives, validates and previews.
```

---

## Phase 7 — Templates and sharing

```
Implement Phase 7 from screens/Templates.dc.html and SPEC §12: the dashboard.layout/1 format,
5 starter templates (Cycling endurance, Run base building, Triathlon week, Recovery & sleep,
Race countdown) with a fit check against capabilities, export/import (.json and link), and import
validation that turns unfillable modules into "Device missing" placeholders.
```

---

## Phase 8 — Sandbox tier (last, behind a feature flag)

```
Implement Phase 8 behind a feature flag, per SPEC §11 and screens/Sandbox.dc.html:
isolated WebView with CSP default-src 'none', render(data, theme, box) bridge only, 64 KB / 150 ms
budgets, look check (contrast, palette, fonts, bounds, readability) with the "n of 5" result,
Experimental badge, opt-in sharing, global off switch in Preferences, re-check after app updates.
Write security tests that try network access, storage access and escaping the box, and prove they fail.
```
