import type { MetricDefinition } from "../contracts/metrics";
import type { RecipePackage } from "../contracts/recipe";
import type { IncludedRecipeEntry, IncludedRecipeSourcePort } from "../contracts/recipeCollection";

// These are reviewed pinned definitions, not references to mutable personal settings.
const power: MetricDefinition = {
  schemaVersion: 2, grain: "series", ref: { id: "native.session-power", version: 1 },
  origin: "native", label: "Reported session power", unit: "W",
  expression: { kind: "series", field: "averagePowerWatts" },
};
const heartRate: MetricDefinition = {
  schemaVersion: 2, grain: "series", ref: { id: "native.session-heart-rate", version: 1 },
  origin: "native", label: "Reported session heart rate", unit: "bpm",
  expression: { kind: "series", field: "averageHeartRateBpm" },
};
const paired: MetricDefinition = {
  schemaVersion: 2, grain: "scalar", origin: "native",
  ref: { id: "native.mean-paired-power-heart-rate", version: 1 },
  label: "Mean paired session power / heart rate", unit: "W/bpm",
  expression: { kind: "pairedMeanRatio", power: power.ref, heartRate: heartRate.ref },
};
const recipes: readonly RecipePackage[] = [
  {
    schemaVersion: 1, id: "included.cycling-observations", version: 1,
    title: "Cycling observations", definitions: [power, heartRate, paired],
    placements: [
      { id: "power", moduleId: "power", moduleVersion: 1, x: 0, y: 0, size: "medium" },
      { id: "heart-rate", moduleId: "heart-rate", moduleVersion: 1, x: 2, y: 0, size: "medium" },
      { id: "paired-ratio", moduleId: "power-heart-rate", moduleVersion: 1, x: 0, y: 2, size: "wide" },
    ],
    rules: [], slots: [], author: "Training Notes",
    requiredCapabilities: ["dashboard-v1", "metrics-v2"],
  },
  {
    schemaVersion: 1, id: "included.session-power", version: 1,
    title: "Session power", definitions: [power],
    placements: [{ id: "power", moduleId: "power", moduleVersion: 1, x: 0, y: 0, size: "large" }],
    rules: [], slots: [], author: "Training Notes",
    requiredCapabilities: ["dashboard-v1", "metrics-v2"],
  },
];

const entries: readonly IncludedRecipeEntry[] = [
  {
    id: "included.cycling-observations", version: 1, title: "Cycling observations",
    description: "Reported session power and heart rate, with their mean paired session ratio. Uses your local records after installation; no sample measurements or training rules.",
    digest: "1c9812fda68fc262e8c72fb79679811c240ce907e9a08be4ca0fcca193ede03a",
  },
  {
    id: "included.session-power", version: 1, title: "Session power",
    description: "A single view of reported session power. Uses your local records after installation; no targets, sample measurements or training rules.",
    digest: "117752fc9f9960519ecd6307706a5baadd4b63d59d5b6278ed594202bd438e4f",
  },
];

/** Bundled configuration only; no native, network, storage or athlete-data dependencies. */
export class IncludedRecipeSource implements IncludedRecipeSourcePort {
  async list(): Promise<readonly IncludedRecipeEntry[]> {
    return entries.map(entry => ({ ...entry }));
  }

  async get(id: string, version: number): Promise<string> {
    const recipe = recipes.find(item => item.id === id && item.version === version);
    if (!recipe) throw new Error("This included recipe version is unavailable");
    return JSON.stringify(recipe);
  }
}
