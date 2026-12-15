## Dashboard designer (add this section to the repo's CLAUDE.md)

- Spec: docs/dashboard-designer/SPEC.md is the source of truth. Visual reference: docs/dashboard-designer/screens/*.dc.html (reference markup only, never ship it).
- Users decide what a dashboard shows; the app decides how it looks. Never let a recipe, template or AI draft set colours, fonts, spacing or CSS.
- A dashboard is an ordered list of modules with size keys (S, W, T, L, XL). Never store x/y coordinates.
- All colours, type and spacing come from the theme built from docs/dashboard-designer/tokens.json. No hard-coded hex values in components.
- Every module (manual, template, AI) goes through the same validator (SPEC §6) and renderer.
- Gaps in data are null and drawn as gaps, never as zero.
- AI/MCP can only create drafts. Nothing installs without the user tapping Add.
- Calculations run on the device. MCP tools above permission level 0 must ask the user.
- Every new calculation, visual or validation rule needs unit tests.
