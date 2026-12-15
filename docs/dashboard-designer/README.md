# Dashboard designer handoff

1. Copy this folder into your repo as `docs/dashboard-designer/`.
2. Paste `CLAUDE-snippet.md` into the repo's `CLAUDE.md` (create it with `/init` in Claude Code if there is none).
3. Open Claude Code in the repo root and run the prompts in `PROMPTS.md`, one phase per session.

Contents
- `SPEC.md` — full implementation spec (data model, grid, visuals, recipe, validation, tokens, states, unknown data, MCP, sandbox, sharing).
- `recipe.schema.json` — JSON Schema for module recipes (`module.recipe/1`).
- `tokens.json` — colours, type, grid, limits.
- `screens/` — the design artboards as HTML reference markup, plus `canvas.json` (layout of the canvas).
- `PROMPTS.md` — Claude Code prompts for phases 0–8.
