# Modular dashboard designer — implementation spec

Source of truth for building the dashboard designer. The visual reference is in `screens/` (one file per artboard, HTML with inline styles: read them for exact spacing, colours and copy). Where the screens and this spec disagree, this spec wins.

Principle: **users decide what a dashboard shows, the app decides how it looks.** Every module (hand-built, template or AI-drafted) goes through the same registry, validator and renderer.

---

## 1. Core concepts

| Concept | What it is |
|---|---|
| Dashboard | Named, ordered list of module references + a scope (sport, time range, devices). Pinnable in Journal. |
| Module | One tile. Has a size key and either a **recipe** (safe tier) or **sandbox code** (experimental tier). |
| Recipe | Declarative JSON: data → filter → measure → group → visual. No styling keys, ever. |
| Visual | A chart part from the registry (section 4). Declares accepted data shapes and allowed sizes. |
| Draft | A proposed module or layout change (from AI or a shared layout). Never live until the user approves. |
| Capability | A metric the phone can provide (name, unit, type, sample rate, source device). |

---

## 2. Data model (TypeScript as reference; port to the codebase's language)

```ts
type SizeKey = 'S' | 'W' | 'T' | 'L' | 'XL';

interface Dashboard {
  id: string;
  name: string;                       // e.g. "Cycling endurance"
  scope: { sport?: string; range: string /* ISO 8601 duration, e.g. P90D */; devices?: string[] };
  modules: ModuleRef[];               // ORDER IS THE LAYOUT. No x/y anywhere.
  pinnedInJournal: boolean;
  version: number;                    // increments on every approved change (undo = previous version)
  updatedAt: string;
}

interface ModuleRef {
  id: string;                         // stable, used for placement ("after": id)
  size: SizeKey;
  tier: 'recipe' | 'sandbox';
  recipe?: Recipe;                    // tier === 'recipe'
  sandbox?: SandboxModule;            // tier === 'sandbox'
  emphasis?: 'normal' | 'highlight';  // max 2 highlighted per dashboard
  origin: 'user' | 'template' | 'ai';
  originDetail?: string;              // e.g. "Claude desktop", "ChatGPT"
}

interface Draft {
  id: string;
  dashboardId: string;
  kind: 'module' | 'layout';
  source: string;                     // which AI client / which shared file
  prompt?: string;                    // what the user asked, if the client sends it
  module?: ModuleRef;
  layoutDiff?: LayoutOp[];            // reorder / resize / remove
  placement?: { after?: string; before?: string; replace?: string };
  validation: ValidationResult;
  fixAttempts: number;                // max 3
  receivedAt: string;
  expiresAt: string;                  // receivedAt + 7 days
}

interface Capability {
  metric: string;                     // "power", "heart_rate", "core_temp"
  label?: string;                     // user-given name for unknown fields
  unit?: string;                      // undefined = unknown unit
  type: 'number_series' | 'category_series' | 'event' | 'text' | 'track' | 'daily_value';
  sampleRate?: string;                // "1Hz", "per_session", "daily"
  sources: string[];                  // device kinds, not device ids
  zones?: number[];                   // thresholds if set
}
```

---

## 3. Grid & sizes

- Phone: **2 columns**, row height **84 px**, gap **8 px**, side padding 16 px.
- Tablet: **4 columns**, row height **84 px**, gap **10 px**.
- Packing: CSS-grid style `grid-auto-flow: row dense` over the ordered list. Same order on both form factors.

| Size | Phone (cols × rows) | Tablet | Typical visuals |
|---|---|---|---|
| S | 1 × 1 | 1 × 1 | Stat, goal ring, range |
| W | 2 × 1 | 2 × 1 | Stat + change, zone bar, compare, stat + trend |
| T | 1 × 2 | 1 × 2 | Compare, stat + trend |
| L | 2 × 2 | 2 × 2 | Line, bars, histogram, scatter, calendar, map, session story |
| XL | rendered as L | 4 × 2 | Same as L, plus tables with > 3 columns |

Limits: max **24 modules** and max **2 XL** per dashboard. Empty cells at the end render as a dashed drop target ("Free space · 2 × 1 · add a module").

---

## 4. Visual registry

Each visual is one component in the chart-parts library. Registry entry shape:

```ts
interface VisualDef {
  id: VisualId;
  accepts: DataShape[];
  sizes: SizeKey[];
  maxSeries: number;                  // never above 3
  requires?: ('gps' | 'zones' | 'goal' | 'two_metrics')[];
}
```

| id | accepts | sizes | notes |
|---|---|---|---|
| stat | value | S, W | latest, mean, sum, count, max |
| stat_change | value (+ previous window) | S, W | "+2.4 h vs previous 28 days" |
| stat_trend | value + period_series | W, T, L | headline + sparkline |
| goal_ring | value + goal | S, W | requires goal |
| compare | values[2..4] | W, T | |
| line | period_series, pair_per_session (2 series) | W, L, XL | optional goal line (reference colour) |
| bars | period_series | W, L, XL | partial period drawn dashed |
| rolling_mean | period_series (daily) | W, L, XL | 7 / 28 / 42 days |
| cumulative | period_series | W, L | optional plan line |
| zones | distribution (zoned) | W, L | requires zones |
| histogram | distribution | W, L | |
| range | distribution | S, W | min, IQR, median, max |
| scatter | pair_per_session | L, XL | colour by month, optional trend line |
| calendar | period_series (daily), categorical | W, L, XL | |
| session_story | session_streams | W, L, XL | numbered moments |
| best_efforts | best_per_duration | L, XL | vs earlier period dashed |
| route_map | track | W, L | requires gps |
| table | any (rows) | W, L, XL | 3 columns max on phone |
| notes_tags | categorical, text | W, L | |
| small_multiples | period_series grouped (≤ 6 groups) | L, XL | |
| sandbox | approved dataset | L, XL | experimental tier only |

Allowed sizes in the size picker = `visual.sizes`. Others are shown disabled (dashed outline, muted label), never hidden.

### Data shape derivation (from a recipe)

| Recipe | Shape |
|---|---|
| measure without `group` | value |
| `group.by` ∈ day/week/month | period_series |
| measure `distribution` / `time_in_zones` | distribution |
| two metrics, `group.by: session` | pair_per_session |
| `sessions.id` single + no measure | session_streams |
| measure `best_effort` | best_per_duration |
| metric type `track` | track |
| metric type `category_series` / `text` | categorical |

---

## 5. Recipe (safe tier)

Full JSON Schema: `recipe.schema.json`. Example:

```json
{
  "schema": "module.recipe/1",
  "title": "Power at 135–145 bpm",
  "data": {
    "metric": "power",
    "sessions": { "sport": "cycling", "environment": "indoor", "minDuration": "PT45M" },
    "where": { "metric": "heart_rate", "between": [135, 145], "minDwell": "PT60S" }
  },
  "measure": { "fn": "time_weighted_mean" },
  "group": { "by": "month", "range": "P180D" },
  "visual": { "type": "line", "size": "L" },
  "empty": "gap",
  "placement": { "after": "power_vs_hr" }
}
```

### Calculations (`measure.fn`)
`sum`, `mean`, `time_weighted_mean`, `median`, `min`, `max`, `count`, `percentile` (p), `rolling_mean` (window), `change_vs_previous`, `ratio` (metric A ÷ metric B, e.g. W/bpm), `decoupling` (1st vs 2nd half), `time_in_range`, `time_in_zones`, `distribution` (bins), `best_effort` (durations[]), `latest`.
Grouping: `day | week | month | session | tag | sport`. Comparison: `previous_window | goal | plan`.

### Type rules for calculations
- `sum` not allowed on heart_rate, cadence, temperature-like metrics (`aggregation: "mean_only"` in capability).
- No numeric calcs on `category_series` / `text` (only `count`).
- `time_in_zones` requires zones on the capability.

### Empty-data behaviour (`empty`)
`gap` (default: break the line, never draw zero) · `explain` (show why) · `hide` (module hidden in view mode, still visible in edit mode).

---

## 6. Validation (runs on the phone, in this order, stops at first error)

| # | Check | Error code |
|---|---|---|
| 1 | `schema` version known; unknown keys → reject (not ignore) | `SCHEMA_UNKNOWN_VERSION`, `UNKNOWN_KEY` |
| 2 | Every metric exists in capabilities, type matches | `METRIC_NOT_FOUND`, `METRIC_TYPE_MISMATCH` |
| 3 | Calculation allowed for the metric | `CALC_NOT_ALLOWED` |
| 4 | Visual accepts the derived shape | `VISUAL_SHAPE_MISMATCH` |
| 5 | Size in `visual.sizes`; requirements met (gps, zones, goal) | `SIZE_NOT_ALLOWED`, `REQUIREMENT_MISSING` |
| 6 | ≤ 3 series; title ≤ 32 chars | `TOO_MANY_SERIES`, `TITLE_TOO_LONG` |
| 7 | No style keys (`color`, `font`, `css`, `style`, `theme`, …) | `STYLE_KEY_FORBIDDEN` |
| 8 | Placement relative and the referenced id exists | `PLACEMENT_INVALID` |
| 9 | ≤ 3 drafts waiting per dashboard; ≤ 3 fix attempts per draft | `DRAFT_LIMIT_REACHED`, `FIX_ATTEMPTS_EXCEEDED` |
| 10 | Layout limits (24 modules, 2 XL) | `LAYOUT_LIMIT` |

Error payload returned to the AI:
```json
{ "ok": false, "code": "VISUAL_SHAPE_MISMATCH", "path": "visual.type",
  "message": "scatter needs two metrics per session",
  "hint": { "allowedVisuals": ["line", "bars", "rolling_mean", "stat_trend"] } }
```

---

## 7. Design tokens (`tokens.json`)

| Token | Value | Use |
|---|---|---|
| ink | #1E221F | text |
| muted | #686D66 | secondary text (passes 4.5:1 on surface) |
| ground | #F4F1EA | screen background |
| surface | #FAF8F3 | module card |
| line | #DDD8CC | card border |
| divider | #E4DFD4 | rows inside cards |
| accent / series1 | #3D5A47 | primary series, primary buttons, selection |
| accentSoft | #E3E8E1 | chips |
| series2 | #8FA594 | second series |
| reference | #A9822F | goal/plan/trend lines, AI drafts (dashed border, bg #FBF6EA, badge bg #F1E4C6, text #6B4E12) |
| error | #9B3B2E | remove, broken recipe |
| ramp | #E3E8E1 → #C9D3CA → #8FA594 → #5C7764 → #2F4838 | zones, heatmaps, colour-by |

Type: screen titles Source Serif 4 400 (31 px phone). Modules Inter: title 12.5/600, subtitle 11/400 muted, value 30/500 (S), 24 (T), 40 (L stat), labels 10.5–11 uppercase +0.05em.
Card: radius 10, padding 11×12, border 1 px. Selected: 2 px accent + 4 px ring rgba(61,90,71,.16). Motion: one 200 ms fade, nothing loops.

Series order is fixed: series1 → series2 → reference. A recipe cannot pick colours; `colorBy` only picks the dimension (none | month | zone | tag).

---

## 8. Module anatomy & states

Anatomy: ① title (1 line, editable) ② subtitle (auto-generated from recipe: data · filter · period — not editable, not hideable) ③ headline value + unit (optional) ④ visual ⑤ caveat line (auto: "14 of 16 rides · 2 without power") ⑥ badges (Draft, AI-made, Experimental, Stale — not removable).

States every module must render:
1. **Loading** — skeleton in final size, no spinner.
2. **No data yet** — what would fill it ("Record your first indoor ride").
3. **Gap in range** — line breaks, never zero; caveat explains.
4. **Partial period** — dashed outline, excluded from averages.
5. **Device missing** — "Needs running power · Connect a device"; keeps its slot.
6. **Broken recipe** — "core_temp was removed · Fix · Remove"; never hidden silently.

---

## 9. Unknown data (Bluetooth / import)

| Arrives as | Stored as | Unlocks | User can add |
|---|---|---|---|
| Standard GATT profile (HR 0x180D, Cycling Power 0x1818, CSC 0x1816, RSC 0x1814) | typed metric with unit | all fitting visuals, zones once thresholds exist | zone thresholds |
| Unknown timestamped numbers | `number_series`, raw name, unit unknown | stat, line, bars, histogram, range | name + unit |
| Categories / text / RPE | `category_series` or note | counts, calendar, tag table, colour-by | category order |
| Events (laps, button presses) | markers on session timeline | session story, lap table | labels |
| Anything else | kept untouched in raw file | nothing until mapped | mapping (manual or AI draft) |

---

## 10. MCP server

Tools (read freely, write only drafts):

| Tool | Input | Returns | Permission |
|---|---|---|---|
| `get_capabilities` | — | capabilities[], visual registry, calculations, size rules | level 0 |
| `list_dashboards` | — | id, name, scope, modules (id, title, size, visual) — no values | level 0 |
| `describe_module` | dashboardId, moduleId | recipe | level 0 |
| `propose_module` | dashboardId, recipe \| sandbox, placement, prompt? | draftId + ValidationResult | level 0 (lands as draft) |
| `propose_layout` | dashboardId, ops[] | draftId + diff | level 0 (lands as draft) |
| `preview_stats` | draftId | ≤ 24 aggregate numbers computed on the phone | level 1, asked each time |
| `query_sessions` | range, filters | session summaries | level 2, time-boxed 1 h |
| `get_stream` | sessionId, metrics | per-second stream | level 2, per session |

Permission levels: **0 Schema** (default) · **1 Aggregates** ("Allow once" / "Always for this AI") · **2 Session data** (per session, 1 hour). Every call is logged (Library › AI connection › Activity). Revoking an AI removes standing permissions, not installed modules.

Tool descriptions must tell the model: you cannot set colours or fonts; placement is relative; drafts are reviewed by the user.

**Open architecture decision** (resolve in Phase 6): where the MCP server runs, given that data lives on the phone. Options: (a) local MCP server in a desktop companion that reads the synced `iCloud Drive › TrainingNotes` folder and writes drafts into a `drafts/` folder the phone imports; (b) remote MCP server + end-to-end encrypted relay to the phone; (c) on-device server reachable on the local network. Library already says "Claude desktop · Connected via MCP", which fits (a).

---

## 11. Sandbox tier

- Runs in an isolated WebView: CSP `default-src 'none'`, no network, no storage, no access to other modules or bridge APIs except `render(data, theme, box)`.
- Input: only the dataset the user approved (JSON) + theme tokens + box size.
- Output: SVG or canvas inside the box. No text input, no links, no animation loops.
- Budgets: 64 KB code, 150 ms render, re-run after app updates.
- Look check before approval: contrast ≥ 4.5:1, only palette colours (others replaced), app fonts forced, stays in bounds, readable at size. Show "Look check passed · n of 5".
- Permanent "Experimental" badge. Shared only when the user ticks it. Global off switch in Preferences.
- If a registry visual later fits, offer "Switch to safe tier".

---

## 12. Templates & sharing

Share format (`.json`, also used for templates):
```json
{ "schema": "dashboard.layout/1", "name": "Cycling endurance",
  "scope": { "sport": "cycling", "range": "P90D" },
  "modules": [ { "id": "weekly_volume", "size": "L", "tier": "recipe", "recipe": { } } ],
  "includesSandbox": false }
```
Never contains session data, notes or values. On import: validate every module against the receiver's capabilities; modules that can't be filled become "Device missing" placeholders; show "5 fill in from your data, 1 needs running power".
Template list shows fit: "Fits your devices" / "1 module needs a swim device" / "Asks for a race date".

---

## 13. Screens to build (see `screens/`)

| File | Screen |
|---|---|
| Main.dc.html | Dashboard edit mode (phone): scope chips, grid, selection, size picker, actions, AI draft tile, free-space tile |
| AddModule.dc.html | Module catalogue: search, Catalogue / From a metric / Ask AI tabs, your metrics, categories, "Ask your AI" card |
| Builder.dc.html | Manual builder: live preview, recipe rows, group by, show as, size, empty behaviour |
| AIDraft.dc.html | Draft review (recipe tier): prompt, recipe, local preview, checks, level-1 permission ask |
| Sandbox.dc.html | Draft review (sandbox tier): contract, look check |
| Templates.dc.html | New dashboard from template, share layout, received layout |
| Tablet.dc.html | 4-column editor with palette and inspector |
| Rules / Catalogue / MCP.dc.html | Reference boards (this spec in visual form) |

The `.dc.html` files use a template syntax (`{{hole}}`, `<sc-for>`, `<sc-if>`); read them as JSX-like reference markup, not as code to ship.
