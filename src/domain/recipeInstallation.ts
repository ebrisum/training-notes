import type { DashboardModule } from "../contracts/dashboard";
import type {
  DefinitionRef,
  MetricDefinition,
  MetricExpression,
} from "../contracts/metrics";
import type { RecipePackage } from "../contracts/recipe";
import type {
  InstalledRecipe,
  RecipeCollection,
  RecipeSlotMapping,
} from "../contracts/recipeInstallation";
import { dashboardModules } from "./dashboard";
import { compileMetricCatalog, metricRefKey } from "./metrics";
import { validateRecipe } from "./recipe";
import { validateTrainingId, validateTrainingRevision } from "./training";

export const MAX_INSTALLED_RECIPES = 12;

export function emptyRecipeCollection(): RecipeCollection {
  return { revision: 0, installs: [], activeDigest: null };
}

function object(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Reflect.ownKeys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  ) {
    throw new Error("Invalid local recipe record");
  }
  return value as Record<string, unknown>;
}

export function checkDigest(digest: unknown): asserts digest is string {
  if (typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest))
    throw new Error("Invalid recipe digest");
}

export function parseRecipeMappings(
  value: unknown,
  recipe: RecipePackage,
): readonly RecipeSlotMapping[] {
  if (!Array.isArray(value) || value.length > recipe.slots.length)
    throw new Error("Invalid recipe slot mappings");
  const seen = new Set<string>();
  return value
    .map((item) => {
      const { slotId, parameterId, parameterVersion } = object(item, [
        "slotId",
        "parameterId",
        "parameterVersion",
      ]);
      validateTrainingId(parameterId);
      validateTrainingRevision(parameterVersion);
      if (
        typeof slotId !== "string" ||
        seen.has(slotId) ||
        !recipe.slots.some(({ id }) => id === slotId)
      )
        throw new Error("Unknown or duplicate recipe slot mapping");
      seen.add(slotId);
      return { slotId, parameterId, parameterVersion };
    })
    .sort((left, right) => left.slotId.localeCompare(right.slotId));
}

export function parseRecipeCollection(value: unknown): RecipeCollection {
  const { revision, installs, activeDigest } = object(value, [
    "revision",
    "installs",
    "activeDigest",
  ]);
  if (
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !Array.isArray(installs) ||
    installs.length > MAX_INSTALLED_RECIPES
  )
    throw new Error("Invalid local recipe collection");
  const digests = new Set<string>();
  const operations = new Set<string>();
  const versions = new Set<string>();
  const parsed = installs.map((item): InstalledRecipe => {
    const {
      digest,
      operationId,
      recipe: input,
      mappings,
    } = object(item, ["digest", "operationId", "recipe", "mappings"]);
    checkDigest(digest);
    validateTrainingId(operationId);
    const recipe = validateRecipe(input);
    const version = `${recipe.id}@${recipe.version}`;
    if (
      digests.has(digest) ||
      operations.has(operationId) ||
      versions.has(version)
    )
      throw new Error("Duplicate local recipe install");
    digests.add(digest);
    operations.add(operationId);
    versions.add(version);
    return {
      digest,
      operationId,
      recipe,
      mappings: parseRecipeMappings(mappings, recipe),
    };
  });
  if (activeDigest !== null) {
    checkDigest(activeDigest);
    if (!digests.has(activeDigest))
      throw new Error("Selected recipe is unavailable");
  }
  return { revision, installs: parsed, activeDigest };
}

function mapExpression(
  expression: MetricExpression,
  map: (ref: DefinitionRef) => DefinitionRef,
): MetricExpression {
  switch (expression.kind) {
    case "reference":
      return { kind: "reference", ref: map(expression.ref) };
    case "add":
    case "subtract":
    case "divide":
      return {
        kind: expression.kind,
        left: mapExpression(expression.left, map),
        right: mapExpression(expression.right, map),
      };
    default:
      return expression;
  }
}

export function installedMetricDigest(ref: DefinitionRef): string | undefined {
  return /^recipe\.([0-9a-f]{64})\.m[0-9]+$/.exec(ref.id)?.[1];
}

export function recipeCatalog(install: InstalledRecipe) {
  const { digest, recipe } = install;
  const ids = new Map(
    [...new Set(recipe.definitions.map(({ ref }) => ref.id))]
      .sort()
      .map((id, index) => [id, `recipe.${digest}.m${index + 1}`]),
  );
  const mapRef = (ref: DefinitionRef): DefinitionRef => {
    const id = ids.get(ref.id);
    if (!id) throw new Error("Recipe reference has no installed definition");
    return { id, version: ref.version };
  };
  const definitions = recipe.definitions.map((definition): MetricDefinition => {
    const base = {
      ...definition,
      ref: mapRef(definition.ref),
      origin: "imported" as const,
    };
    if (base.schemaVersion === 1)
      return { ...base, expression: mapExpression(base.expression, mapRef) };
    if (base.grain === "series") return base;
    return {
      ...base,
      expression: {
        kind: "pairedMeanRatio",
        power: mapRef(base.expression.power),
        heartRate: mapRef(base.expression.heartRate),
      },
    };
  });
  const modules = recipe.placements.reduce<DashboardModule[]>(
    (results, placement) => {
      if (
        results.some(
          ({ id, version }) =>
            id === placement.moduleId && version === placement.moduleVersion,
        )
      )
        return results;
      const builtIn = dashboardModules.find(
        ({ id, version }) =>
          id === placement.moduleId && version === placement.moduleVersion,
      );
      if (!builtIn) throw new Error("Unsupported recipe module");
      const binding = recipe.bindings?.find(
        ({ moduleId, moduleVersion }) =>
          moduleId === builtIn.id && moduleVersion === builtIn.version,
      );
      const metricRef = binding?.metricRef ?? builtIn.metricRef;
      const installed = definitions.find(
        ({ ref }) => metricRefKey(ref) === metricRefKey(mapRef(metricRef)),
      );
      if (!installed)
        throw new Error("Recipe module definition is unavailable");
      results.push({
        ...builtIn,
        metricRef: installed.ref,
        label: installed.label,
      });
      return results;
    },
    [],
  );
  return {
    snapshot: compileMetricCatalog({ revision: recipe.version, definitions })
      .snapshot,
    modules,
    mapRef,
  };
}

export function installedRuleId(
  install: InstalledRecipe,
  templateId: string,
): string {
  const index = install.recipe.rules.findIndex(({ id }) => id === templateId);
  if (index < 0) throw new Error("Recipe rule is unavailable");
  return `recipe-${install.digest}-r${index + 1}`;
}
