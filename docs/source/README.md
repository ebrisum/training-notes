# Training Notes — developer kit v2

This is a proposed implementation contract, not a running app or deployed MCP server. Start with the existing application; do not rewrite the core. The original architecture and v1 contracts are retained in legacy/ for reference. For dashboard conflicts, the v2 files take precedence; DESIGN.md remains authoritative for visual styling. No new permanent navigation tab is required.

## Read in order
1. DESIGN.md — Modern Analog visual system.
2. MODULE_STANDARD.md — open declarative extension architecture and calculations.
3. DASHBOARD_LAYOUT.md — movable, resizable widgets and editor behaviour.
4. MCP_INTEGRATION.md — provider-independent tools, permissions and draft delivery.
5. SHARING.md — portable modules, dashboard packages and forking.
6. AGENTS.md — implementation sequence and acceptance gates.
7. schemas/, registry/, examples/ — machine-readable starter contracts.

The v2 schema uses embedded module snapshots and separate placements; migrate legacy span/template recipes explicitly, never silently reinterpret them. Registry entries are target capabilities, not claims of implemented support. Runtime manifests must expose only implemented capabilities. The example recipes use no personal records.

## V3 additions
Read SOFTWARE_ARCHITECTURE.md for classes, functions, dependency rules, events, tests and migration gates. BUSINESS_STRATEGY.md gives proposed positioning, pricing, unit economics and launch gates. The original V2 technical contracts are unchanged. V3 is a specification, not executable app code; examples in the architecture are illustrative. Pricing and KPI assumptions require validation.
