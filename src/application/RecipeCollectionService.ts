import type { ContentHasher } from "../contracts";
import type {
  IncludedRecipeEntry,
  IncludedRecipePort,
  IncludedRecipeSourcePort,
} from "../contracts/recipeCollection";
import type { RecipePort, RecipePreview } from "../contracts/recipeInstallation";
import { utf8ByteLength } from "../domain/data";
import { parseRecipe, RECIPE_LIMITS, validateRecipe } from "../domain/recipe";
import { checkDigest } from "../domain/recipeInstallation";

export const INCLUDED_RECIPE_LIMITS = {
  entries: 32,
  metadataBytes: 32_768,
  maxRecipeBytes: RECIPE_LIMITS.bytes,
} as const;

function identity(id: unknown, version: unknown): void {
  if (typeof id !== "string" || !/^[a-z][a-z0-9._-]{0,79}$/.test(id))
    throw new Error("Invalid included recipe ID");
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1)
    throw new Error("Invalid included recipe version");
}

function text(value: unknown, maximum: number): asserts value is string {
  if (typeof value !== "string" || !value.trim() || value !== value.trim() ||
    value.length > maximum || /[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(value))
    throw new Error("Invalid included recipe display text");
}

function metadata(value: unknown): IncludedRecipeEntry {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
    throw new Error("Invalid included recipe metadata");
  const keys = ["id", "version", "title", "description", "digest"];
  if (Reflect.ownKeys(value).length !== keys.length || keys.some(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return !descriptor?.enumerable || !("value" in descriptor);
  })) throw new Error("Invalid included recipe metadata fields");
  const entry = value as Record<string, unknown>;
  identity(entry.id, entry.version);
  text(entry.title, 100);
  text(entry.description, 500);
  checkDigest(entry.digest);
  return {
    id: entry.id as string,
    version: entry.version as number,
    title: entry.title,
    description: entry.description,
    digest: entry.digest,
  };
}

/** Verifies distribution consistency and delegates only to the existing review path. */
export class RecipeCollectionService implements IncludedRecipePort {
  constructor(
    private readonly source: IncludedRecipeSourcePort,
    private readonly hasher: ContentHasher,
    private readonly recipes: Pick<RecipePort, "preview">,
  ) {}

  async list(): Promise<readonly IncludedRecipeEntry[]> {
    const supplied: unknown = await this.source.list();
    if (!Array.isArray(supplied) || supplied.length > INCLUDED_RECIPE_LIMITS.entries)
      throw new Error("Included recipe list exceeds its limit");
    const entries = Array.from(supplied, metadata);
    const identities = new Set(entries.map(entry => `${entry.id}@${entry.version}`));
    if (identities.size !== entries.length) throw new Error("Duplicate included recipe version");
    if (utf8ByteLength(JSON.stringify(entries)) > INCLUDED_RECIPE_LIMITS.metadataBytes)
      throw new Error("Included recipe metadata exceeds its byte limit");
    return entries;
  }

  async preview(id: string, version: number, expectedDigest: string): Promise<RecipePreview> {
    identity(id, version);
    checkDigest(expectedDigest);
    const entry = (await this.list()).find(item => item.id === id && item.version === version);
    if (!entry) throw new Error("This included recipe version is unavailable");
    if (entry.digest !== expectedDigest) throw new Error("Included recipe changed. Review the collection again.");
    const input = await this.source.get(id, version);
    if (typeof input !== "string" || input.length > INCLUDED_RECIPE_LIMITS.maxRecipeBytes ||
      utf8ByteLength(input) > INCLUDED_RECIPE_LIMITS.maxRecipeBytes)
      throw new Error("Included recipe exceeds its byte limit");
    const recipe = parseRecipe(input);
    if (recipe.id !== entry.id || recipe.version !== entry.version || recipe.title !== entry.title)
      throw new Error("Included recipe identity does not match its metadata");
    const canonical = JSON.stringify(recipe);
    const digest = await this.hasher.sha256(canonical);
    checkDigest(digest);
    if (digest !== entry.digest) throw new Error("Included recipe content does not match its digest");
    const preview = await this.recipes.preview(canonical);
    if (preview.digest !== digest || JSON.stringify(validateRecipe(preview.recipe)) !== canonical)
      throw new Error("Recipe preview does not match the reviewed included recipe");
    return preview;
  }
}
