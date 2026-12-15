import { createHash } from "node:crypto";
import { argv, stderr } from "node:process";
import type { RecipePackage } from "../src/contracts/recipe.ts";
import {
  parseRecipe,
  RecipeValidationError,
  RECIPE_CAPABILITIES,
  RECIPE_LIMITS,
} from "../src/domain/recipe.ts";
import { dashboardModules } from "../src/domain/dashboard.ts";
import { runServer, type RecipeHandlers, type RecipeToolResponse } from "./mcp-transport.mts";

const DRAFT_TTL_MS = 15 * 60 * 1000;
const MAX_ACTIVE_DRAFTS = 32;

interface Draft {
  readonly digest: string;
  readonly expiresAt: number;
  readonly data: RecipeToolResponse["data"];
}

function capabilities(): RecipeToolResponse {
  return {
    data: {
      recipeSchemaVersion: 1,
      definitionSchemaVersions: [1, 2],
      recipeFields: [
        "schemaVersion", "id", "version", "title", "definitions", "placements",
        "bindings", "rules", "slots", "workouts", "author", "license", "requiredCapabilities",
      ],
      requiredCapabilities: RECIPE_CAPABILITIES,
      metricUnits: ["count", "m", "W", "bpm", "ratio", "W/bpm"],
      scalarExpressions: ["constant", "reduce", "reference", "add", "subtract", "divide", "pairedMeanRatio"],
      reductions: ["countSessions", "sumDistance", "meanPower", "meanHeartRate"],
      seriesFields: ["averagePowerWatts", "averageHeartRateBpm"],
      dashboardColumns: 4,
      dashboardModules,
      widgetSizes: ["small", "medium", "wide", "large", "extended"],
      ruleOperators: ["lt", "lte", "gt", "gte"],
      parameterSlotUnits: ["W"],
      limits: RECIPE_LIMITS,
      personalDataAccess: false,
      activatesRecipes: false,
    },
  };
}

function reject(code: string, message: string, path?: string): RecipeToolResponse {
  return {
    isError: true,
    data: { valid: false, code, message, ...(path ? { path } : {}) },
  };
}

function parseDraft(recipe: unknown): RecipePackage {
  const parsed = parseRecipe(JSON.stringify(recipe));
  // Attribution is determined by the entry point, rather than a caller's origin string.
  return parseRecipe(JSON.stringify({
    ...parsed,
    definitions: parsed.definitions.map((definition) =>
      definition.ref.id.startsWith("native.") ? definition : { ...definition, origin: "draft" },
    ),
  }));
}

function useRecipe(
  recipe: unknown,
  operation: (normalized: RecipePackage) => RecipeToolResponse,
): RecipeToolResponse {
  try {
    return operation(parseDraft(recipe));
  } catch (error) {
    if (!(error instanceof RecipeValidationError)) throw error;
    return reject(error.code, error.message, error.path);
  }
}

function makeHandlers(allowDrafts: boolean): RecipeHandlers {
  const drafts = new Map<string, Draft>();
  const handlers: RecipeHandlers = {
    getModuleCapabilities: capabilities,
    validateRecipe: (recipe) =>
      useRecipe(recipe, (normalized) => ({ data: { valid: true, recipe: normalized } })),
  };
  if (!allowDrafts) return handlers;
  return {
    ...handlers,
    createRecipeDraft: (recipe, operationId) =>
      useRecipe(recipe, (normalized) => {
        const now = performance.now();
        for (const [id, draft] of drafts) {
          if (draft.expiresAt <= now) drafts.delete(id);
        }
        const digest = createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
        const prior = drafts.get(operationId);
        if (prior) {
          return prior.digest === digest
            ? { data: prior.data }
            : reject("operation-conflict", "This operation ID already refers to a different recipe.");
        }
        if (drafts.size >= MAX_ACTIVE_DRAFTS) {
          return reject("draft-limit", "This drafting process has reached its temporary draft limit.");
        }
        const id = createHash("sha256").update(operationId).update("\0").update(digest).digest("hex");
        const data = {
          status: "draft",
          draftRef: `draft-${id}`,
          expiresAt: new Date(Date.now() + DRAFT_TTL_MS).toISOString(),
          recipe: normalized,
        };
        drafts.set(operationId, { digest, expiresAt: now + DRAFT_TTL_MS, data });
        return { data };
      }),
  };
}

const flags = argv.slice(2);
if (flags.length > 1 || (flags.length === 1 && flags[0] !== "--allow-drafts")) {
  stderr.write("Usage: node --import tsx scripts/mcp.mts [--allow-drafts]\n");
  process.exitCode = 2;
} else {
  await runServer(makeHandlers(flags.includes("--allow-drafts")));
}
