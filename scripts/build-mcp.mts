/**
 * Builds the MCP server for distribution (SPEC §10):
 *  - packages/mcp/dist/index.mjs: one self-contained file with a shebang, the package's `bin`.
 *  - packages/mcp/dist/training-notes.mcpb: Claude Desktop extension bundle from the same file.
 * Usage: npm run mcp:build
 */
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { zipStore } from "./zip-store.mts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkgDir = join(root, "packages", "mcp");
const outDir = join(pkgDir, "dist");
const pkg = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")) as { name: string; version: string; description: string };

export function mcpbManifest(version: string) {
  return {
    manifest_version: "0.2",
    name: "training-notes",
    display_name: "Training Notes",
    version,
    description: pkg.description,
    author: { name: "Training Notes" },
    server: {
      type: "node",
      entry_point: "server/index.mjs",
      mcp_config: { command: "node", args: ["${__dirname}/server/index.mjs"] },
    },
    tools: [
      { name: "get_module_capabilities", description: "What a recipe may contain: metrics, units, modules and limits." },
      { name: "validate_recipe", description: "Checks a recipe against the app's rules without saving anything." },
      { name: "create_recipe_draft", description: "Returns a checked draft as JSON for you to import on your phone." },
    ],
    compatibility: { platforms: ["darwin", "win32", "linux"], runtimes: { node: ">=20.0.0" } },
  };
}

mkdirSync(outDir, { recursive: true });
await build({
  entryPoints: [join(root, "scripts", "mcp-entry.mts")],
  outfile: join(outDir, "index.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  legalComments: "none",
  logLevel: "warning",
});
const server = readFileSync(join(outDir, "index.mjs"));
const manifest = new TextEncoder().encode(`${JSON.stringify(mcpbManifest(pkg.version), null, 2)}\n`);
const bundle = zipStore([{ name: "manifest.json", data: manifest }, { name: "server/index.mjs", data: server }]);
writeFileSync(join(outDir, "training-notes.mcpb"), bundle);
// The connect page links to the bundle next to it.
writeFileSync(join(root, "web", "connect", "training-notes.mcpb"), bundle);
process.stdout.write(`Built ${pkg.name}@${pkg.version}: dist/index.mjs, dist/training-notes.mcpb\n`);
