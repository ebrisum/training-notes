# Project Specification: Control-First Training App with MCP Integration

## 1. Core Product Philosophy & Non-Negotiables
- **Bring-Your-Own AI Model (No Embedded LLM):** Do NOT integrate OpenAI/Anthropic chat SDKs or build an internal AI chat billing system. Users connect their own external MCP-compatible AI clients (Claude, ChatGPT, Cursor, local models) to our backend via the standard Model Context Protocol (MCP).
- **Control-First, Non-Prescriptive:** Never force coaching templates, fixed training days, session duration caps, or injury questionnaires. Users own their schedules, import or edit workouts freely, record with any sensor combination (GPS-only up to multi-sensor Bluetooth), and approve or override every rule suggestion.
- **Locked App Shell + Android-Style Interactive Widgets:** The core navigation, theme, styling, and layout framework are locked. AI models can only compose and patch declarative JSON dashboard modules made of approved, interactive widgets—never raw HTML, CSS, or executable JS.

---

## 2. Target Architecture & Tech Stack
1. **MCP Transport (`/mcp`):** Mount a **stateless Streamable HTTP** MCP server endpoint (`POST /mcp`, `GET /mcp`, `DELETE /mcp`) inside our existing backend, implementing the **2026-07-28 MCP specification** (`@modelcontextprotocol/server` v2 in TypeScript or `mcp` / `fastmcp` in Python). Do not rely on sticky in-memory sessions; persist all setup progress, drafts, and rules in the database keyed by `user_id`.
2. **Authentication & Paid Coach Tier (OAuth 2.1 + PKCE):**
   - Implement MCP Authorization (`/.well-known/oauth-protected-resource` per RFC 9728) backed by our app's OAuth 2.1 + PKCE login provider.
   - Enforce granular scopes on every MCP request: `read:workouts`, `read:schedule`, `write:dashboard_drafts`, `write:training_rules`.
   - Support a paid **Coach/Admin tier**: dashboard modules include `owner_id`, `visibility` (`"private" | "coach_template"`), and `locked_widget_ids`. Coaches publish templates to linked athletes; athletes can customize unlocked slots while coach-locked widgets remain synced.
3. **Android-Style Widget Grid (`react-grid-layout`):**
   - Render dashboards on a 12-column responsive grid (`react-grid-layout`) with standardized size buckets: Small (`3x2` or `4x2`), Medium (`6x3`), Large (`12x4`), plus `mobile_order` for single-column mobile stacking. Cap tabs at 12 widgets.
   - **Strict Two-Tier Widget Property Split:**
     - `interactive_controls` (View-Only, Live UI): Local controls rendered inside the widget card (`timeframe`: `7d/30d/90d`, `sport_filter`, `metric_overlay`, `smoothing`). Users adjust these freely in the UI with instant visual updates.
     - `rule_bindings` (Protected, Decoupled): Read-only references to `rule_id` (e.g., plotting a `130 bpm` reference line). Changing a widget's UI filter or timeframe must **never** mutate underlying training rules.
   - **Widget Protection & Undo:** Support `is_locked: true` on individual widgets (rejecting any AI edit/delete on locked widgets) and maintain a rolling 5-snapshot version history per dashboard for 1-click undo.
4. **Validation Gate & Draft-First Workflow:**
   - AI tools NEVER overwrite live dashboards directly. All AI creations/edits write to `status = "draft"` and return a preview URL (`/dashboard?draft=<id>`) with `[Apply to Dashboard]`, `[Keep Editing]`, and `[Discard]` actions.
   - Expose granular patch tools (`add_widget_to_draft`, `update_widget_display`, `remove_draft_widget`) rather than full-dashboard overwrites.
   - Validate every draft deterministically before saving: (a) Zod/Pydantic schema & widget whitelist, (b) 12-column grid bounds & zero coordinate overlaps, (c) stream compatibility (`required_streams` vs. user's available sensors, flagging missing streams as `awaiting_data`), and (d) valid `rule_id` ownership.
5. **Post-Workout Rule Engine & Proposal Flow:**
   - Store user rules as JSON documents evaluated asynchronously via a safe JSON rules engine on the `workout.completed` event—never `eval()`.
   - Example rule: `IF sport == "cycling" AND avg_hr < 130 AND avg_power >= target_power THEN propose(target="next_cycling_power", delta="+5W")`.
   - **Sick / Off-Day Safeguard:** If a workout is tagged `sick`, `fatigued`, or `off_day`, suppress automated progression proposals automatically.
   - **4-Tier Conflict Resolution:** (1) Wellness/Manual Override -> (2) Safety/Down-regulation rules -> (3) Sport/Workout-type specificity -> (4) Side-by-side choice on the proposal card if two progression rules collide.
   - **Actionable Proposals:** Emit `pending_proposals` surfaced as post-workout notifications and inside a `rule_proposal_card` widget with `[Accept]`, `[Keep / Override]`, and `[Edit Rule]` buttons.
6. **Open Telemetry & Schedule Importer:**
   - Store workout telemetry as extensible time-series streams (`streams: Record<string, number[]>`, e.g., `gps_lat`, `gps_lng`, `distance`, `pace`, `hr`, `power`, `cadence`, `elevation`) plus manual tags/notes.
   - Support phone GPS-only sessions, Web Bluetooth / BLE GATT sensors (Heart Rate `0x180D`, Cycling Power `0x1818`), and `.fit`/`.gpx` file uploads.
   - Provide a flexible `import_schedule` MCP tool and UI importer accepting CSV, ICS, JSON, or unstructured schedule text, converting it into editable `scheduled_workouts`.

---

## 3. MCP Server Contract (Resources & Tools)

### Resources (Read-Only Context for the AI)
- `app://rules/dashboard-spec` — Full widget catalog, 12-column grid rules, size buckets, and `interactive_controls` vs. `rule_bindings` separation rules.
- `app://rules/rule-schema` — Allowed post-workout rule metrics, operators, and proposal action formats.
- `user://me/context` — Authenticated user's active sports, connected telemetry streams, current training rules, and dashboard summary (respecting locked widgets).

### Tools (Validated Mutations)
- `setup_user_environment` — Runs the 9-question control-first setup flow using MCP Elicitation (`elicitation/create`) with automatic fallback to structured conversational parameters for clients without form elicitation.
- `import_schedule` — Parses CSV, ICS, JSON, or pasted schedule text into editable user workouts.
- `upsert_training_rule` — Validates and saves a post-workout `IF -> PROPOSE` JSON rule.
- `create_dashboard_draft` — Validates a full `DashboardModule` JSON spec and saves it as a draft.
- `add_widget_to_draft` / `update_widget_display` / `remove_draft_widget` — Granular patch tools that enforce `is_locked` and `coach_template` locks.

---

## 4. The 9-Question Control-First Setup Flow
When `setup_user_environment` runs, collect only these 9 user-control inputs (skip any already configured unless the user asks to reset):
1. **Schedule Import:** Import existing schedule (`CSV / ICS / JSON / text`) or start with an empty editable calendar.
2. **Tracked Sports:** Multi-select + custom sport tags (`Running`, `Cycling`, `Strength`, `Swimming`, `Rowing`, `Custom`).
3. **Telemetry Sources:** Active recording methods (`Phone GPS only`, `Bluetooth Heart Rate`, `Bluetooth Power/Cadence`, `Smartwatch/File Upload`, `Manual Entry`).
4. **Rule Setup Opt-In:** Build custom post-workout rules, pick starter examples, or skip for now.
5. **Rule Trigger (`IF`):** Sport, post-workout metric (`avg_hr`, `avg_power`, `pace`, `duration`), operator, and threshold value.
6. **Rule Proposal (`THEN`):** Target parameter (`next_session_power`, `next_session_pace`, `load_alert`), adjustment delta (`+5W`, `+2%`), or alert-only.
7. **Sick / Off-Day Pause:** Auto-pause rules when a workout is tagged `sick` or `off_day` (default: `true`).
8. **Initial Dashboard Widgets:** Desired Android-style widgets (`Rule Proposals`, `Editable Schedule`, `Custom Metric Trend Chart`, `KPI Cards`, `Sensor Correlation Chart`, `Zone Breakdown`).
9. **Interactive Controls & Alerts:** Desired live widget controls (`7d/30d/90d` toggle, sport filter, metric overlay) and proposal notification channel (`In-app widget`, `Post-workout screen`, `Push`).

---

## 5. Phased Implementation Order
1. **Phase 1 (Data & Schemas):** Create database tables (`users`, `coach_links`, `workouts` with `JSONB` streams, `scheduled_workouts`, `training_rules`, `rule_proposals`, `dashboard_modules`, `dashboard_versions`) and shared Zod/Pydantic schemas.
2. **Phase 2 (Post-Workout Rule Engine):** Implement the safe JSON rule evaluator, 4-tier conflict resolver, `sick`/`off_day` filter, and `pending_proposals` API (`accept` / `override`).
3. **Phase 3 (Stateless Streamable HTTP MCP Server + OAuth 2.1):** Mount `/mcp` with RFC 9728 OAuth metadata, scope checks, all MCP Resources/Tools, and the deterministic draft validation gate.
4. **Phase 4 (Android-Style Widget Grid & Draft Preview):** Build the `react-grid-layout` dashboard renderer, widget catalog components with decoupled `interactive_controls`, padlock locking, draft preview banner, and 5-snapshot undo.
5. **Phase 5 (Telemetry & Schedule Importers):** Add `.fit`/`.gpx` upload parsing, Web Bluetooth/BLE sensor ingestion, and the CSV/ICS/text schedule importer.