import React, { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import type { JournalEntry, SourceAdapter } from "../../contracts";
import type { SessionField, SessionStudioPort } from "../../contracts/sessionStudio";
import { buildSessionMapRoute, sessionMapDuration, sessionReviewMetrics } from "../../domain/sessionMap";
import { sessionRouteToMap } from "../../domain/sessionStudio";
import { Button, Divider, FormError, Header, Input, Loading, Screen, Status, Tag, Text, tokens, useTheme } from "../../design-system";
import { useApp } from "../../presentation";
import { readableError } from "../../presentation/dateFields";
import { SessionMapReader } from "./SessionMapReader";
import { SessionRoutePanel } from "./SessionRoutePanel";

export function SessionMapScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state, reload } = useApp();
  if (state.status !== "ready") return <Screen safeBottom><Header title="Session map" />{state.status === "loading" ? <Loading /> : <Status title="Couldn’t open your journal" retry={reload} />}</Screen>;
  const entry = state.entries.find(item => item.id === id);
  return <Screen safeBottom><Header title="Session map" /><Button label="Back to session" secondary onPress={() => router.canGoBack() ? router.back() : router.replace(id ? { pathname: "/entry/[id]", params: { id } } : "/")} />{entry ? <SessionMapView key={`${entry.id}:${entry.revision}`} entry={entry} source={state.runtime.sessionMapSource} studio={state.runtime.synthetic ? undefined : state.runtime.sessionStudio} /> : <Status title="Session unavailable" message="Open a saved session from the journal to view its route." />}</Screen>;
}

const defaultFields: readonly SessionField[] = ["elapsed", "distance", "pace", "laps"];
const fieldChoices: readonly { field: SessionField; label: string }[] = [
  { field: "elapsed", label: "Duration" }, { field: "distance", label: "Distance" }, { field: "pace", label: "Pace" },
  { field: "speed", label: "Speed" }, { field: "laps", label: "Laps" }, { field: "power", label: "Power" }, { field: "heartRate", label: "Heart rate" }, { field: "cadence", label: "Cadence" },
];

export function SessionMapView({ entry, source, studio }: { entry: JournalEntry; source?: SourceAdapter | undefined; studio?: SessionStudioPort | undefined }) {
  const theme = useTheme();
  const [fields, setFields] = useState<readonly SessionField[]>(defaultFields);
  const [editing, setEditing] = useState(false);
  const [preferencesLoading, setPreferencesLoading] = useState(!!studio);
  const [name, setName] = useState("");
  const [saved, setSaved] = useState<{ name: string; source: "recorded" | "planned" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  useEffect(() => {
    let active = true;
    if (studio) void studio.getSetup().then(view => { if (active) setFields(view.reviewFields); }).catch(failure => { if (active) setError(readableError(failure)); }).finally(() => { if (active) setPreferencesLoading(false); });
    return () => { active = false; };
  }, [studio]);
  const data = useMemo(() => {
    try { return { route: new SessionMapReader(source).read(entry), error: null }; }
    catch (failure) { return { route: buildSessionMapRoute([]), error: readableError(failure) }; }
  }, [entry, source]);
  const setup = entry.kind === "session" && entry.schemaVersion === 3 ? entry.studio : undefined;
  const planned = useMemo(() => {
    try { return { route: setup?.route ? sessionRouteToMap(setup.route) : undefined, error: null }; }
    catch (failure) { return { route: undefined, error: `Couldn’t read the saved planned route: ${readableError(failure)}` }; }
  }, [setup]);
  const plannedRoute = planned.route;
  const canSaveActual = data.route.points.length > 1 && entry.kind === "session" && (entry.sport === "run" || entry.sport === "bike");
  const canSavePlanned = !!plannedRoute && plannedRoute.points.length > 1;
  const metrics = useMemo(() => sessionReviewMetrics(entry, fields), [entry, fields]);
  async function chooseField(field: SessionField) {
    if (!studio || inFlight.current || preferencesLoading) return;
    inFlight.current = true; setBusy(true); setError(null);
    const next = fields.includes(field) ? fields.filter(item => item !== field) : [...fields, field];
    try { await studio.setFields("review", next); setFields(next); }
    catch (failure) { setError(readableError(failure)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function saveRoute(routeSource: "recorded" | "planned") {
    if (!studio || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    try { const route = await studio.saveRoute(entry.id, name.trim() || undefined, routeSource); setSaved({ name: route.name, source: routeSource }); }
    catch (failure) { setError(readableError(failure)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <>
    <Text variant="session" accessibilityRole="header">{entry.title}</Text>
    {entry.provenance === "synthetic" ? <Tag>Synthetic development data</Tag> : null}
    <Text variant="small" muted>{entry.localDate} · {entry.timeZone}</Text>
    {setup ? <View style={styles.association}>
      {setup.workout ? <Text variant="small" muted>Agenda · {setup.workout.title}</Text> : null}
      {setup.workout?.goal ? <Text variant="small" muted>Training goal · {setup.workout.goal}</Text> : null}
      {setup.workout?.targetHeartRateBpm !== undefined ? <Text variant="small" muted>Planned heart rate · {setup.workout.targetHeartRateBpm} bpm</Text> : null}
      {setup.workout?.targetPaceSecondsPerKm !== undefined ? <Text variant="small" muted>Planned pace · {sessionMapDuration(setup.workout.targetPaceSecondsPerKm)} / km</Text> : null}
      {setup.workout?.targetWatts != null ? <Text variant="small" muted>Planned power · {setup.workout.targetWatts} W</Text> : null}
      {setup.effort !== "any" ? <Text variant="small" muted>Intended effort · {setup.effort === "easy" ? "Easy" : setup.effort === "z2" ? "Zone 2" : "Zone 3"}</Text> : null}
      {setup.target ? <Text variant="small" muted>Chosen target · {setup.target.kind === "distance" ? `${(setup.target.value / 1000).toFixed(2)} km` : sessionMapDuration(setup.target.value)}</Text> : null}
      {setup.route ? <Text variant="small" muted>Planned route · {setup.route.name}</Text> : null}
    </View> : null}
    <View style={styles.metrics}>{metrics.map(metric => <View key={metric.field} style={styles.metric}><Text variant="caption" muted>{metric.label}</Text><Text variant="heading">{metric.value}</Text></View>)}</View>
    {studio ? <>
      <Button label={preferencesLoading ? "Opening review preferences…" : editing ? "Done choosing review metrics" : "Choose review metrics"} secondary disabled={busy || preferencesLoading} onPress={() => setEditing(value => !value)} />
      {editing ? <><Text variant="small" muted>These choices affect session review only. Recording fields are independent.</Text><View style={styles.choices}>{fieldChoices.map(choice => <Pressable key={choice.field} accessibilityRole="checkbox" accessibilityState={{ checked: fields.includes(choice.field), disabled: busy }} disabled={busy} onPress={() => void chooseField(choice.field)} style={[styles.choice, { borderColor: theme.border, backgroundColor: fields.includes(choice.field) ? theme.accentSurface : theme.surface }]}><Text>{fields.includes(choice.field) ? "✓ " : ""}{choice.label}</Text></Pressable>)}</View></> : null}
    </> : null}
    <FormError message={error ?? planned.error} />
    {data.error ? <Status title="Couldn’t read this route" message={`${data.error} Your original file is unchanged.`} /> : null}
    <SessionRoutePanel route={data.route} plannedRoute={plannedRoute} />
    {studio && (canSaveActual || canSavePlanned) ? <>
      <Divider /><Input accessibilityLabel="Saved route name" placeholder="Optional route name" value={name} onChangeText={setName} maxLength={100} />
      {canSaveActual ? <Button label={busy ? "Saving…" : "Save recorded route"} disabled={busy} secondary onPress={() => void saveRoute("recorded")} /> : null}
      {canSavePlanned ? <Button label={busy ? "Saving…" : "Save planned route"} disabled={busy} secondary onPress={() => void saveRoute("planned")} /> : null}
      {saved ? <Text accessibilityLiveRegion="polite">Saved {saved.source} route: {saved.name}. Choose it before your next session.</Text> : null}
    </> : null}
    <Text variant="small" muted>Only saved local observations are shown. Selecting or moving the view never edits your training records.</Text>
  </>;
}
const styles = StyleSheet.create({ association: { gap: tokens.space.xs }, metrics: { flexDirection: "row", flexWrap: "wrap", gap: tokens.space.lg }, metric: { minWidth: tokens.layout.target * 2, gap: tokens.space.xs }, choices: { flexDirection: "row", flexWrap: "wrap", gap: tokens.space.sm }, choice: { minHeight: tokens.layout.target, padding: tokens.space.md, borderWidth: tokens.layout.border, borderRadius: tokens.radius.button, justifyContent: "center" } });
