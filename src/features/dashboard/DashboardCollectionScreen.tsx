import React, { useCallback, useRef, useState } from "react";
import { StyleSheet, Switch, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import type { PersonalDashboardCollection, PersonalDashboardDefault } from "../../contracts/personalDashboards";
import type { RecipeCollection } from "../../contracts/recipeInstallation";
import { Button, Divider, Field, FormError, Header, Input, Loading, RecordButton, Screen, Section, Status, Tag, Text, tokens, useTheme } from "../../design-system";
import { personalDashboardLaunch, personalDashboardTitleLimit, sameDashboardDefault } from "../../domain/personalDashboards";
import { useApp, type AppRuntime } from "../../presentation";
import { readableError } from "../../presentation/dateFields";
import { DashboardScreen } from "./DashboardScreen";

export function DashboardCollectionScreen() {
  const { state, reload } = useApp();
  if (state.status === "ready") return <DashboardCollection runtime={state.runtime} />;
  return <Screen><Header title="Dashboards" />{state.status === "loading" ? <Loading /> : <Status title="Couldn’t open local storage" retry={reload} />}</Screen>;
}

function DashboardCollection({ runtime }: { runtime: AppRuntime }) {
  const { personalDashboards, recipes } = runtime;
  const [collection, setCollection] = useState<PersonalDashboardCollection>();
  const [installed, setInstalled] = useState<RecipeCollection>();
  const [opened, setOpened] = useState<{ reference: PersonalDashboardDefault; title: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recipeError, setRecipeError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const generation = useRef(0), focused = useRef(false), inFlight = useRef(false);
  const theme = useTheme();

  const load = useCallback(async (autoOpen: boolean) => {
    const request = ++generation.current;
    const [personal, imported] = await Promise.allSettled([personalDashboards.list(), recipes.list()]);
    if (!focused.current || request !== generation.current) return;
    if (personal.status === "rejected") { setError(readableError(personal.reason)); setLoading(false); return; }
    setCollection(personal.value); setError(null);
    const recipeState = imported.status === "fulfilled" ? imported.value : null;
    setInstalled(recipeState ?? undefined);
    setRecipeError(imported.status === "rejected" ? readableError(imported.reason) : null);
    if (autoOpen) {
      const launch = personalDashboardLaunch(personal.value, recipeState);
      if (launch) {
        try {
          if (launch.reference.kind === "personal" && !runtime.synthetic && personal.value.activeId !== launch.reference.id)
            await personalDashboards.select(launch.reference.id, personal.value.revision);
          if (focused.current && request === generation.current) setOpened(launch);
        } catch (failure) { if (focused.current && request === generation.current) setError(readableError(failure)); }
      } else if (personal.value.defaultDashboard) {
        setError("Your default dashboard is unavailable. Choose another or clear the default.");
      }
    }
    if (focused.current && request === generation.current) setLoading(false);
  }, [personalDashboards, recipes, runtime.synthetic]);

  useFocusEffect(useCallback(() => {
    focused.current = true; setOpened(null); setCollection(undefined); setInstalled(undefined); setLoading(true); setCreating(false); void load(true);
    return () => { focused.current = false; generation.current++; };
  }, [load]));

  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    try { await action(); }
    catch (failure) { if (focused.current) setError(readableError(failure)); }
    finally { inFlight.current = false; if (focused.current) setBusy(false); }
  }
  async function open(reference: PersonalDashboardDefault, dashboardTitle: string) {
    if (!collection) return;
    if (reference.kind === "personal" && !runtime.synthetic && reference.id !== collection.activeId)
      await personalDashboards.select(reference.id, collection.revision);
    if (focused.current) setOpened({ reference, title: dashboardTitle });
  }
  async function setDefault(reference: PersonalDashboardDefault | null) {
    if (!collection) return;
    await personalDashboards.setDefault(reference, collection.revision);
    await load(false);
  }

  if (opened) return <DashboardScreen selection={opened.reference} dashboardTitle={opened.title} onChooseDashboard={() => { setOpened(null); setLoading(true); void load(false); }} />;
  return <Screen keyboard safeBottom>
    <Header title="Dashboards" action={<RecordButton disabled={runtime.synthetic || !runtime.recording} onPress={() => router.push("/recording")} />} />
    <Text muted>Choose a dashboard to open, or create your own. Only a default you explicitly choose opens automatically on your next visit.</Text>
    {loading ? <Loading /> : !collection ? <Status title="Couldn’t open your dashboards" message={error ?? undefined} retry={() => void load(false)} /> : <>
      <Section>
        <Text accessibilityRole="header" variant="heading">Your dashboards · {collection.items.length}</Text>
        {!collection.items.length ? <Text muted>No personal dashboards yet. Start with an empty dashboard and choose its real modules.</Text> : null}
        {collection.items.map(item => {
          const reference: PersonalDashboardDefault = { kind: "personal", id: item.id };
          const isDefault = sameDashboardDefault(collection.defaultDashboard, reference);
          return <View key={item.id} style={[styles.row, { borderColor: theme.border }]}>
            <Button label={`Open ${item.title}`} secondary disabled={busy} onPress={() => void run(() => open(reference, item.title))} />
            <Text variant="small" muted>{item.id === collection.activeId ? "Last used · " : ""}Your dashboard · {item.layout.placements.length} widgets</Text>
            <View style={styles.preference}><Text variant="small">Open by default</Text><Switch accessibilityLabel={`Open ${item.title} by default`} value={isDefault} disabled={busy || runtime.synthetic} onValueChange={enabled => void run(() => setDefault(enabled ? reference : null))} trackColor={{ true: theme.forest, false: theme.border }} /></View>
            {isDefault ? <Tag>Default dashboard</Tag> : null}
          </View>;
        })}
        {runtime.synthetic ? <Text variant="small" muted>Development examples are read-only.</Text> : creating ? <>
          <Field label="Dashboard name"><Input accessibilityLabel="Dashboard name" value={title} onChangeText={setTitle} editable={!busy} maxLength={personalDashboardTitleLimit} /></Field>
          <Button label="Create empty dashboard" disabled={busy || !title.trim()} onPress={() => void run(async () => {
            const dashboard = await personalDashboards.create(title, collection.revision);
            if (!focused.current) return;
            const updated = await personalDashboards.list();
            if (!focused.current) return;
            setCreating(false); setTitle(""); setCollection(updated); setOpened({ reference: { kind: "personal", id: dashboard.id }, title: dashboard.title });
          })} />
          <Button label="Cancel" secondary disabled={busy} onPress={() => setCreating(false)} />
        </> : <Button label="New dashboard" secondary={collection.items.length > 0} disabled={busy} onPress={() => setCreating(true)} />}
      </Section>
      <Divider /><Section><Text accessibilityRole="header" variant="heading">Installed dashboards · {installed?.installs.length ?? 0}</Text>
        {installed?.installs.map(({ digest, recipe }) => {
          const reference: PersonalDashboardDefault = { kind: "recipe", digest };
          return <View key={digest} style={[styles.row, { borderColor: theme.border }]}><Button label={`Open ${recipe.title}`} secondary disabled={busy} onPress={() => void run(() => open(reference, recipe.title))} /><Text variant="small" muted>Installed · Version {recipe.version}</Text><View style={styles.preference}><Text variant="small">Open by default</Text><Switch accessibilityLabel={`Open ${recipe.title} version ${recipe.version} by default`} value={sameDashboardDefault(collection.defaultDashboard, reference)} disabled={busy || runtime.synthetic} onValueChange={enabled => void run(() => setDefault(enabled ? reference : null))} trackColor={{ true: theme.forest, false: theme.border }} /></View></View>;
        })}
        {!installed?.installs.length && !recipeError ? <Text muted>No installed dashboards. Browse real recipes or import a reviewed file.</Text> : null}
        <FormError message={recipeError} /><Button label="Import dashboard or browse recipes" secondary onPress={() => router.push("/recipes")} />
      </Section>
      {collection.defaultDashboard && !runtime.synthetic ? <Button label="Clear default · show chooser on each visit" secondary disabled={busy} onPress={() => void run(() => setDefault(null))} /> : null}
      <FormError message={error} />{error || recipeError ? <Button label="Reload dashboards" secondary disabled={busy} onPress={() => void load(false)} /> : null}
    </>}
  </Screen>;
}
const styles = StyleSheet.create({ row: { borderBottomWidth: tokens.layout.border, paddingVertical: tokens.space.md, gap: tokens.space.sm }, preference: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: tokens.space.md } });
