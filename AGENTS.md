# Training Notes development workflow

Read docs/source/MASTER_MANDATE.txt first: the user supplied it as the controlling continuation mandate. Then read README.md, docs/source/AGENTS.md, DESIGN.md, MODULE_STANDARD.md, SOFTWARE_ARCHITECTURE.md, DASHBOARD_LAYOUT.md and MCP_INTEGRATION.md (the named specifications live in docs/source/). Read docs/DECISIONS.md, docs/WAVE_PLAN.md and the owning feature's documentation too. The current user mandate overrides conflicting older roadmap and structural guidance.

Use the agent handoff workflow requested for this project:

1. A planning agent defines the smallest approved gate, class responsibilities, public ports, ownership and acceptance checks.
2. Implementation agents own bounded code sections/classes and their tests. Agree interfaces before parallel edits. Each class has one responsibility; calculations and transformations are pure functions; screens contain presentation state only.
3. An integration agent combines completed sections, resolves contract mismatches and checks dependency directions. Never overwrite another agent's unreviewed changes.
4. An independent technical review checks code, persistence, errors, tests and boundaries. Return failed items to their owners and rerun affected checks before passing the gate.
5. A UI/UX agent reviews the integrated result against the supplied Modern Analog references, makes final fixes, and reports actual native visual/accessibility verification separately from source inspection. Rerun relevant checks after fixes.

Before merging a gate, run `npm run check`. Native build, install/launch, offline restart, large text and screen-reader checks require iOS/Android tooling; do not claim them based on bundle export or source inspection. Keep docs/VALIDATION.md factual and current.

The project owner prioritizes quick loading and short waits between usable versions. Check cold launch to the Journal on representative Android hardware with both an empty and a populated store when timing is available. Keep optional feature work out of the Journal startup path. Group reviewed fixes into one installable Android update where practical, and distinguish cloud build wait from time spent opening the installed app.

Waves 0–5 form the local MVP. Use [the current wave plan](docs/WAVE6_PLAN.md) for the included recipe collection and the later connected gates. Keep BLE, FIT, device health, billing and coaching behind their separate scope decisions. Use the existing analytical definition registry and recipe review path for new collection sources.

Use the mandate's status ledger and acceptance IDs. Lead approves interfaces, assigns one shared-contract/migration owner and is the sole integration authority; other writers use disjoint owned paths. Independent QA and read-only review must examine integrated evidence. Findings return to the owning builder; at most three corrective rounds per wave. No PASS with unresolved P0/P1, failing required checks or unverified required capabilities. Do not start external jobs that may incur charges, deploy, create accounts or expose personal information without authorization. Prepare a concrete reviewable result before requesting final approval.

Use explicit public barrels and injected interfaces. Only composition wires native adapters. Use native StyleSheet and central tokens. The user approved Journal as the starting screen with Dashboard, Calendar and Settings tabs. Synthetic data must stay visibly labeled and physically separate from production files and databases. Preserve canonical versions and fail safely on unsupported schemas.

## Control-first backend

Read [the control-first specification](docs/source/CONTROL_FIRST_SPEC.md) as the product reference and [the Phase 1 decisions](docs/CONTROL_FIRST_PHASE1.md) as the implementation record. Keep backend contracts and PostgreSQL migrations independent of the mobile runtime and its SQLite store. Use a versioned, declarative widget catalog. Interactive widget controls affect display only, while rule bindings reference training rules. Connect users' own external AI clients through MCP. Any future external AI write must be draft-only and scoped to the authenticated owner. Dashboard activation and proposal decisions require explicit user action. A future HTTP MCP implementation must enforce OAuth 2.1 with PKCE and fine-grained scopes at its authorization boundary.

## Product principles

Preserve original measurements and make their coverage visible. Let athletes choose their presentation, experiment with reproducible calculations and define reviewable rules. Make external data flows opt-in with clear destinations and field scope. Keep guidance and AI proposals under the athlete's control. Read [Calendar, session maps and Settings](docs/CALENDAR_MAPS_SETTINGS.md) before changing this area.

Read [Session Studio](docs/SESSION_STUDIO.md) before changing recording setup, route recommendations or live/review fields. Route hints require a routing result before display as a generated street route. Preserve original recorded geometry and explicit gaps.

## Dashboard designer

Read [the implementation record](docs/DASHBOARD_DESIGNER.md) before changing this area.

- Spec: docs/dashboard-designer/SPEC.md is the source of truth. Visual reference: docs/dashboard-designer/screens/*.dc.html (reference markup only, never ship it).
- Users decide what a dashboard shows; the app decides how it looks. Never let a recipe, template or AI draft set colours, fonts, spacing or CSS.
- A dashboard is an ordered list of modules with size keys (S, W, T, L, XL). Never store x/y coordinates.
- All colours, type and spacing come from the theme built from docs/dashboard-designer/tokens.json. No hard-coded hex values in components.
- Every module (manual, template, AI) goes through the same validator (SPEC §6) and renderer.
- Gaps in data are null and drawn as gaps, never as zero.
- AI/MCP can only create drafts. Nothing installs without the user tapping Add.
- Calculations run on the device. MCP tools above permission level 0 must ask the user.
- Every new calculation, visual or validation rule needs unit tests.
