import { getDocumentAsync } from "expo-document-picker";
import { File, FileMode, Paths } from "expo-file-system";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import type { RecipeFilePort } from "../contracts/recipeInstallation";
import { parseRecipe, RECIPE_LIMITS } from "../domain/recipe";

export class ExpoRecipeFiles implements RecipeFilePort {
  async share(content: string): Promise<void> {
    const recipe = parseRecipe(content);
    if (!(await isAvailableAsync()))
      throw new Error("File sharing is unavailable on this device.");
    const file = new File(Paths.cache, "training-notes-recipe.json");
    file.create({ overwrite: true });
    await file.write(JSON.stringify(recipe));
    await shareAsync(file.uri, {
      mimeType: "application/json",
      UTI: "public.json",
      dialogTitle: "Share training recipe",
    });
  }

  async pick(): Promise<Uint8Array | null> {
    const result = await getDocumentAsync({
      copyToCacheDirectory: false,
      multiple: false,
      type: "*/*",
    });
    if (result.canceled) return null;
    const asset = result.assets[0];
    if (!asset || !/\.json$/i.test(asset.name))
      throw new Error("Choose a recipe JSON file.");
    if (asset.size !== undefined && asset.size > RECIPE_LIMITS.bytes)
      throw new Error("Recipe file exceeds the size limit.");
    const buffer = new Uint8Array(RECIPE_LIMITS.bytes + 1);
    const handle = new File(asset.uri).open(FileMode.ReadOnly);
    try {
      let end = 0;
      while (end < buffer.length) {
        const bytes = await handle.readBytes(
          Math.min(8192, buffer.length - end),
        );
        if (!bytes.length) break;
        buffer.set(bytes, end);
        end += bytes.length;
      }
      if (
        end > RECIPE_LIMITS.bytes ||
        (asset.size !== undefined && asset.size !== end)
      )
        throw new Error("Recipe file is too large or changed while reading.");
      return buffer.slice(0, end);
    } finally {
      handle.close();
    }
  }
}
