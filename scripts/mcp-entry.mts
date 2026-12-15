#!/usr/bin/env node
/**
 * Entry point for the published package (`npx -y @training-notes/mcp`) and the `.mcpb` bundle.
 * Drafts are on by default: without a phone pairing the server returns them as JSON (SPEC §10).
 * `--schema-only` turns drafts off.
 */
import { argv } from "node:process";

const flags = argv.slice(2);
const schemaOnly = flags.includes("--schema-only");
argv.splice(2, argv.length - 2, ...(schemaOnly ? [] : ["--allow-drafts"]));
await import("./mcp.mts");
