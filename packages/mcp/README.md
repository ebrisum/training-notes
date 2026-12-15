# @training-notes/mcp

MCP server for Training Notes. `@training-notes/mcp` is a placeholder name: replace it before publishing.

```bash
claude mcp add training-notes -- npx -y @training-notes/mcp
```

Build from the repo root with `npm run mcp:build`. That writes `dist/index.mjs` (the `bin`) and
`dist/training-notes.mcpb` (Claude Desktop extension). Publish with `npm publish packages/mcp --access public`.

Without a phone pairing the server returns drafts as JSON for you to paste or import in the app.
Pass `--schema-only` to turn drafts off.
