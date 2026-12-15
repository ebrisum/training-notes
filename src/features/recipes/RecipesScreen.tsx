import React, { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import type { RecipeCollection } from "../../contracts/recipeInstallation";
import type { TrainingParameterVersion } from "../../contracts/training";
import { Button, Divider, FormError, Header, Loading, Screen, Section, Status, Tag, Text, sharedStyles } from "../../design-system";
import { useApp } from "../../presentation";
import type { AppRuntime } from "../../presentation";
import { readableError } from "../../presentation/dateFields";
import { InstalledRecipeDetails } from "./InstalledRecipeDetails";
import { RecipeExport } from "./RecipeExport";
import { RecipeImport } from "./RecipeImport";
import { useRecipeAction } from "./useRecipeAction";

export function RecipesScreen() {
  const { state, reload, automationRefresh } = useApp();
  return (
    <Screen keyboard safeBottom>
      <Header title="Recipes" action={<Button label="Back" secondary onPress={() => router.canGoBack() ? router.back() : router.replace("/library")} />} />
      {state.status === "loading" ? <Loading /> : state.status === "error" ? (
        <Status title="Couldn’t open local storage" retry={reload} />
      ) : (
        <RecipeWorkspace runtime={state.runtime} foregroundRefresh={automationRefresh} />
      )}
    </Screen>
  );
}

function RecipeWorkspace({ runtime, foregroundRefresh }: { runtime: AppRuntime; foregroundRefresh: number }) {
  const { recipes, recipeFiles, recipeCollection, automation, metrics, training, timeZone, synthetic } = runtime;
  const [collection, setCollection] = useState<RecipeCollection | null>(null);
  const [parameters, setParameters] = useState<readonly TrainingParameterVersion[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [focused, setFocused] = useState(false);
  const { busy, error, run } = useRecipeAction();

  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));

  useEffect(() => {
    if (!focused) return;
    let mounted = true;
    void Promise.all([recipes.list(), recipes.listParameters()]).then(([next, targets]) => {
      if (!mounted) return;
      setCollection(next);
      setParameters(targets);
      setLoadError(null);
    }).catch((failure: unknown) => {
      if (mounted) setLoadError(readableError(failure));
    });
    return () => { mounted = false; };
  }, [recipes, attempt, foregroundRefresh, focused]);

  function select(digest: string | null, revision: number) {
    return run(async () => {
      try {
        await recipes.select(digest, revision);
      } catch (failure) {
        setAttempt((count) => count + 1);
        throw failure;
      }
      setCollection(await recipes.list());
      setNotice(digest ? "Default recipe changed." : "Personal dashboard is now the default.");
    });
  }

  return (
    <>
      {synthetic ? <Tag>Synthetic development data</Tag> : null}
      <Button label="Build a recipe with AI" secondary onPress={() => router.push("/ai-guide")} />
      {notice ? <Text accessibilityLiveRegion="polite">{notice}</Text> : null}
      <Section>
        <Text accessibilityRole="header" variant="heading">Installed recipes</Text>
        {collection ? (
          <>
            {collection.installs.length ? collection.installs.map((install) => (
              <View key={install.digest} style={sharedStyles.gap}>
                <Divider />
                <Text>{install.recipe.title}</Text>
                <Text variant="small" muted>Version {install.recipe.version}{collection.activeDigest === install.digest ? " · Default dashboard" : ""}</Text>
                <Button label={`Open ${install.recipe.title} dashboard`} secondary onPress={() => router.push({ pathname: "/dashboard", params: { recipe: install.digest } })} />
                {!synthetic && collection.activeDigest !== install.digest ? (
                  <Button label={`Set ${install.recipe.title} as default`} secondary disabled={busy} onPress={() => void select(install.digest, collection.revision)} />
                ) : null}
                <Button
                  label={`${expanded === install.digest ? "Hide" : "Show"} templates and mappings for ${install.recipe.title} v${install.recipe.version}`}
                  secondary
                  onPress={() => setExpanded((current) => current === install.digest ? null : install.digest)}
                />
                {expanded === install.digest ? (
                  <InstalledRecipeDetails install={install} service={recipes} parameters={parameters} training={training} timeZone={timeZone} readOnly={synthetic} />
                ) : null}
              </View>
            )) : <Text muted>Installed dashboards and templates appear here.</Text>}
            {collection.activeDigest && !synthetic ? (
              <>
                <Button label="Open your dashboards" secondary onPress={() => router.push("/dashboards")} />
                <Button label="Use personal dashboard as default" secondary disabled={busy} onPress={() => void select(null, collection.revision)} />
              </>
            ) : null}
          </>
        ) : loadError ? <Status title="Couldn’t load recipes" message={loadError} retry={() => setAttempt((count) => count + 1)} /> : <Loading />}
        <FormError message={error ?? (collection ? loadError : null)} />
      </Section>
      <RecipeImport service={recipes} files={recipeFiles} collection={recipeCollection} parameters={parameters} readOnly={synthetic} onInstalled={(title) => {
        setNotice(`${title} is installed.`);
        setAttempt((count) => count + 1);
      }} />
      <RecipeExport service={recipes} automation={automation} metrics={metrics} files={recipeFiles} />
    </>
  );
}
