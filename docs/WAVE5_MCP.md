# Local recipe drafting with MCP

The desktop entry point accepts MCP 2025-11-25 JSON-RPC on standard input and writes responses to standard output. A local MCP host launches the process from the Training Notes project directory after repository dependencies are installed. [MCP stdio transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

```text
node --import tsx scripts/mcp.mts
```

In the host's local server configuration, use `node` as the command and pass `--import`, `tsx` and `scripts/mcp.mts` as separate arguments. Set the working directory to the project root if the host supports it. Otherwise configure its launcher to start the same command from that directory.

The default server exposes `get_module_capabilities` and `validate_recipe`. Add the explicit `--allow-drafts` argument to expose `create_recipe_draft`. It accepts a recipe object and an operation ID and returns a draft reference with the recipe content. Reuse an operation ID with the same recipe to retrieve an existing draft in that process. Temporary drafts expire after 15 minutes or process exit.

Only recipe configuration crosses this channel. The process opens no Training Notes journal, location history, plan or preferences. Its capability and validation calls use installed code and the caller's recipe document. The opt-in enables temporary configuration drafting within the process. It leaves local installation and rule activation under separate review in Training Notes.

To review a draft, open **Settings → Recipes** in Training Notes. Paste the returned `recipe` object, or save that object as a local JSON file and choose it there. **Build a recipe with AI** shows an editable starter prompt you can copy and a client-neutral setup command. Review package content and any free text, parameter slots and rule requirements before confirming. Imported training rules remain inactive pending separate review and explicit local activation.

The integration tests communicate with the real executable over stdio through an MCP handshake, tool discovery and tool calls. Each particular host's configuration and compatibility must be verified separately.
