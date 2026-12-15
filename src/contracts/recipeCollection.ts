import type { RecipePreview } from "./recipeInstallation";

/** Display metadata only: no measurements, access grants or executable content. */
export interface IncludedRecipeEntry {
  readonly id: string;
  readonly version: number;
  readonly title: string;
  readonly description: string;
  readonly digest: string;
}

export interface IncludedRecipePort {
  list(): Promise<readonly IncludedRecipeEntry[]>;
  preview(id: string, version: number, expectedDigest: string): Promise<RecipePreview>;
}

/** An exact version is required; a source must never substitute a newer recipe. */
export interface IncludedRecipeSourcePort {
  list(): Promise<readonly IncludedRecipeEntry[]>;
  get(id: string, version: number): Promise<string>;
}
