import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { INCLUDED_RECIPE_LIMITS, RecipeCollectionService } from "../src/application/RecipeCollectionService";
import type { IncludedRecipeEntry, IncludedRecipeSourcePort } from "../src/contracts/recipeCollection";
import type { RecipePort } from "../src/contracts/recipeInstallation";
import { compileMetricCatalog, metricRefKey } from "../src/domain/metrics";
import { parseRecipe } from "../src/domain/recipe";
import { IncludedRecipeSource } from "../src/infrastructure/IncludedRecipeSource";

const hasher = { sha256: async (content: string) => createHash("sha256").update(content).digest("hex") };
function harness(source: IncludedRecipeSourcePort = new IncludedRecipeSource()) {
  let previews = 0;
  let installs = 0;
  const recipes: Pick<RecipePort, "preview" | "install"> = {
    preview: async input => {
      previews++;
      const recipe = parseRecipe(input);
      return { recipe, digest: await hasher.sha256(JSON.stringify(recipe)), expectedRevision: 0, operationId: "included-preview" };
    },
    install: async () => { installs++; throw new Error("Installation must not occur in collection browsing"); },
  };
  return { service: new RecipeCollectionService(source, hasher, recipes), counts: () => ({ previews, installs }) };
}
async function fixture() {
  const source = new IncludedRecipeSource();
  const entry = (await source.list())[0]!;
  const content = await source.get(entry.id, entry.version);
  return { source, entry, content };
}
function substitute(entry: IncludedRecipeEntry, content: string): IncludedRecipeSourcePort {
  return { list: async () => [entry], get: async () => content };
}

test("W6A-01 both bundled exact versions agree with canonical digest and shared native registry", async () => {
  const source = new IncludedRecipeSource();
  const { service, counts } = harness(source);
  const entries = await service.list();
  assert.equal(entries.length, 2);
  assert.deepEqual(counts(), { previews: 0, installs: 0 });
  for (const entry of entries) {
    const preview = await service.preview(entry.id, entry.version, entry.digest);
    assert.equal(preview.recipe.id, entry.id);
    assert.equal(preview.recipe.version, entry.version);
    assert.equal(preview.recipe.title, entry.title);
    assert.equal(preview.digest, entry.digest);
    assert.equal(await hasher.sha256(JSON.stringify(parseRecipe(await source.get(entry.id, entry.version)))) , entry.digest);
    assert.deepEqual(preview.recipe.rules, []);
    assert.deepEqual(preview.recipe.slots, []);
    assert.equal(preview.recipe.workouts, undefined);
    assert.equal(preview.recipe.license, undefined);
    assert.equal(preview.recipe.author, "Training Notes");
    const catalog = compileMetricCatalog({ revision: 0, definitions: preview.recipe.definitions });
    for (const definition of preview.recipe.definitions) {
      assert.equal(definition.origin, "native");
      assert.ok(catalog.byRef.has(metricRefKey(definition.ref)));
    }
  }
  const full = await service.preview(entries[0]!.id, 1, entries[0]!.digest);
  assert.deepEqual(new Set(full.recipe.definitions.map(({ ref }) => ref.id)), new Set([
    "native.session-power", "native.session-heart-rate", "native.mean-paired-power-heart-rate",
  ]));
  assert.equal(counts().installs, 0);
});

test("W6A-02 metadata rejects duplicate exact versions, malformed fields, IDs and excessive lists", async () => {
  const { entry, content } = await fixture();
  const invalid = [
    [entry, entry],
    [{ ...entry, id: "../private" }],
    [{ ...entry, version: 0 }],
    [{ ...entry, digest: "not-sha256" }],
    [{ ...entry, title: "\nInvalid" }],
    [{ ...entry, description: "x".repeat(501) }],
    [{ ...entry, extra: true }],
    Array.from({ length: INCLUDED_RECIPE_LIMITS.entries + 1 }, (_, index) => ({ ...entry, id: `entry-${index}` })),
    Array.from({ length: INCLUDED_RECIPE_LIMITS.entries }, (_, index) => ({ ...entry, id: `entry-${index}`, description: "界".repeat(500) })),
    new Array(1),
  ];
  for (const entries of invalid) {
    const { service, counts } = harness({ list: async () => entries as readonly IncludedRecipeEntry[], get: async () => content });
    await assert.rejects(() => service.list());
    assert.deepEqual(counts(), { previews: 0, installs: 0 });
  }
});

test("W6A-02 metadata is copied and exact source version is never substituted", async () => {
  const { source, entry } = await fixture();
  const first = await source.list();
  (first[0] as { title: string }).title = "Changed consumer copy";
  assert.equal((await source.list())[0]!.title, entry.title);
  const { service, counts } = harness(source);
  await assert.rejects(() => service.preview(entry.id, 2, entry.digest), /unavailable/);
  await assert.rejects(() => source.get(entry.id, 2), /unavailable/);
  await assert.rejects(() => service.preview("../private", 1, entry.digest), /Invalid/);
  assert.deepEqual(counts(), { previews: 0, installs: 0 });
});

test("W6A-02 malformed, oversized UTF-8, unknown capability and changed native definitions never reach preview", async () => {
  const { entry, content } = await fixture();
  const value = JSON.parse(content);
  const invalid = [
    "{not-json}",
    " ".repeat(INCLUDED_RECIPE_LIMITS.maxRecipeBytes + 1),
    "é".repeat(INCLUDED_RECIPE_LIMITS.maxRecipeBytes / 2 + 1),
    JSON.stringify({ ...value, requiredCapabilities: ["execute-code"] }),
    JSON.stringify({ ...value, definitions: value.definitions.map((definition: object) => ({ ...definition, label: "Altered native definition" })) }),
    content.replace('"schemaVersion":1', '"schemaVersion":1,"schemaVersion":1'),
  ];
  for (const changed of invalid) {
    const { service, counts } = harness(substitute(entry, changed));
    await assert.rejects(() => service.preview(entry.id, entry.version, entry.digest));
    assert.deepEqual(counts(), { previews: 0, installs: 0 });
  }
});

test("W6A-02 recipe identity and digest tampering are rejected before existing preview", async () => {
  const { entry, content } = await fixture();
  const recipe = JSON.parse(content);
  for (const changed of [{ ...recipe, id: "substitution" }, { ...recipe, version: 2 }, { ...recipe, title: "Changed title" }, { ...recipe, author: "Changed author" }]) {
    const { service, counts } = harness(substitute(entry, JSON.stringify(changed)));
    await assert.rejects(() => service.preview(entry.id, entry.version, entry.digest), /identity|digest/);
    assert.deepEqual(counts(), { previews: 0, installs: 0 });
  }
  const { service } = harness(substitute({ ...entry, digest: "0".repeat(64) }, content));
  await assert.rejects(() => service.preview(entry.id, entry.version, "0".repeat(64)), /digest/);
});

test("W6A-03 canonical representation matches RecipeService digest regardless of JSON property order", async () => {
  const { entry, content } = await fixture();
  const reversed = Object.fromEntries(Object.entries(JSON.parse(content)).reverse());
  const { service, counts } = harness(substitute(entry, JSON.stringify(reversed, null, 2)));
  assert.equal((await service.preview(entry.id, entry.version, entry.digest)).digest, entry.digest);
  assert.deepEqual(counts(), { previews: 1, installs: 0 });
});

test("W6A-02 a changed listing cannot replace the digest selected by the user", async () => {
  const { entry, content } = await fixture();
  let changed = false;
  let gets = 0;
  const source: IncludedRecipeSourcePort = {
    list: async () => [{ ...entry, digest: changed ? "0".repeat(64) : entry.digest }],
    get: async () => { gets++; return content; },
  };
  const { service, counts } = harness(source);
  const selected = (await service.list())[0]!;
  changed = true;
  await assert.rejects(() => service.preview(selected.id, selected.version, selected.digest), /changed/);
  assert.equal(gets, 0);
  assert.deepEqual(counts(), { previews: 0, installs: 0 });
  await assert.rejects(() => service.preview(entry.id, entry.version, "invalid"), /digest/i);
});

test("W6A-03 delegated preview must agree with reviewed digest and canonical recipe", async () => {
  const { source, entry } = await fixture();
  for (const change of ["digest", "recipe"]) {
    const service = new RecipeCollectionService(source, hasher, { preview: async input => {
      const recipe = parseRecipe(input);
      return {
        expectedRevision: 0, operationId: "changed-preview",
        digest: change === "digest" ? "0".repeat(64) : entry.digest,
        recipe: change === "recipe" ? { ...recipe, title: "Substituted preview" } : recipe,
      };
    } });
    await assert.rejects(() => service.preview(entry.id, entry.version, entry.digest), /preview does not match/);
  }
});

test("W6A-04 source errors propagate; bundled source has no native, network or athlete-data imports", async () => {
  const { service, counts } = harness({ list: async () => { throw new Error("Source unavailable"); }, get: async () => { throw new Error("No fetch"); } });
  await assert.rejects(() => service.list(), /Source unavailable/);
  assert.deepEqual(counts(), { previews: 0, installs: 0 });
  for (const path of ["src/infrastructure/IncludedRecipeSource.ts", "src/application/RecipeCollectionService.ts"]) {
    const source = await readFile(path, "utf8");
    assert.doesNotMatch(source, /from ["'](?:expo|react|node:|https?:)/);
    assert.doesNotMatch(source, /\b(?:fetch|DataReader|SessionRepository|\.install)\s*\(/);
  }
});
