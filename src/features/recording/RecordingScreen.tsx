import React, { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { Bluetooth, Footprints, HeartPulse, Pause, Play, Satellite, Zap } from "lucide-react-native";
import type { ActivityProfile, ActivityProfilePort } from "../../contracts/activityProfile";
import type { RecordingPort, RecordingState } from "../../contracts/recording";
import type { KnownSensor, SensorPort, SensorSnapshot } from "../../contracts/sensors";
import type { SessionStudioPort } from "../../contracts/sessionStudio";
import { matchProfile, profileName } from "../../domain/activityProfile";
import { accumulateLive, autoLapDue, autoLapMark, emptyLiveAccumulator, liveValue, secondaryLine } from "../../domain/liveFields";
import type { LiveContext, LiveReading } from "../../domain/liveFields";
import { RECORDING_LIMITS, recordingActiveMs, recordingDistanceMeters } from "../../domain/recording";
import { expectedSensors } from "../../domain/recordSetup";
import { sessionRouteToMap } from "../../domain/sessionStudio";
import { Button, FormError, Header, Loading, Screen, Status, Text, tokens, useTheme } from "../../design-system";
import { useApp } from "../../presentation";
import { LiveRouteMap } from "../session-map";
import { RecordingMapCache } from "./RecordingMapCache";
import { RecordSetup } from "./RecordSetup";
import { useRecording } from "./useRecording";
import { useSessionStudio } from "./useSessionStudio";

export function RecordingScreen() {
  const { state, reload, refresh } = useApp();
  const { plan } = useLocalSearchParams<{ plan?: string }>();
  if (state.status !== "ready")
    return <Screen safeBottom><Header title="Record" />{state.status === "loading" ? <Loading /> : <Status title="Couldn’t open local storage" retry={reload} />}</Screen>;
  if (state.runtime.synthetic || !state.runtime.recording)
    return <Screen safeBottom>
      <Status title="Recording unavailable" message={state.runtime.synthetic ? "Sample data is on. Recording works in the installed app with your own data." : "Open this app in a build with recording support."} />
      <Button label="Back to Journal" secondary onPress={() => router.replace("/")} />
    </Screen>;
  return <RecorderView service={state.runtime.recording} sensors={state.runtime.sensors} studio={state.runtime.sessionStudio} profiles={state.runtime.activityProfiles}
    {...(typeof plan === "string" ? { initialPlanId: plan } : {})}
    onSaved={async (id) => { await refresh(); router.replace({ pathname: "/entry/[id]", params: { id } }); }} />;
}

export function RecorderView({ service, sensors, studio, profiles, initialPlanId, onSaved }: {
  service: RecordingPort; sensors?: SensorPort; studio?: SessionStudioPort; profiles?: ActivityProfilePort; initialPlanId?: string; onSaved: (id: string) => Promise<void>;
}) {
  const { state, now, snapshot, error, readError, loading, busy, run } = useRecording(service, sensors);
  const preferences = useSessionStudio(studio);
  const [savedId, setSavedId] = useState<string | null>(null);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  async function finish(offDay?: boolean) {
    const id = savedId ?? (await service.finish(offDay === undefined ? undefined : { offDay }));
    if (!mounted.current) return;
    setSavedId(id);
    await onSaved(id);
  }

  if (loading) return <Screen safeBottom><Loading /></Screen>;
  if (savedId)
    return <Screen safeBottom>
      <Status title="Session saved" message="Your recording is saved on this phone." />
      <FormError message={error} />
      <Button label="Open saved session" disabled={busy} onPress={() => void run(() => onSaved(savedId))} />
    </Screen>;
  if (!state && readError)
    return <Screen safeBottom>
      <Status title="Couldn’t read recording state" message={readError} />
      <Button label="Retry opening recorder" disabled={busy} onPress={() => void run(async () => undefined)} />
    </Screen>;
  if (!state)
    return <Screen scroll={false} keyboard safeBottom>
      <RecordSetup studio={studio} view={preferences.view} studioError={preferences.error} profiles={profiles} sensors={sensors} busy={busy} startError={error}
        {...(initialPlanId ? { initialPlanId } : {})}
        onClose={() => (router.canGoBack() ? router.back() : router.replace("/"))}
        onStart={(mode, setup) => void run(() => service.start(mode, setup))} />
    </Screen>;
  return <LiveView state={state} now={now} snapshot={snapshot} error={error} busy={busy} sensors={sensors} profiles={profiles}
    onLap={() => void run(() => service.lap())}
    onPauseResume={() => void run(() => (state.status === "paused" ? service.resume() : service.pause()))}
    onRestartGps={() => void run(() => service.resume())}
    onFinish={(offDay) => void run(() => finish(offDay))} />;
}

function sensorIcon(sensor: KnownSensor) {
  if (sensor.capabilities.includes("heart_rate")) return HeartPulse;
  if (sensor.capabilities.includes("power")) return Zap;
  if (sensor.capabilities.includes("pace")) return Footprints;
  return Bluetooth;
}

function LiveView({ state, now, snapshot, error, busy, sensors, profiles, onLap, onPauseResume, onRestartGps, onFinish }: {
  state: RecordingState; now: number; snapshot: SensorSnapshot | null; error: string | null; busy: boolean; sensors?: SensorPort | undefined; profiles?: ActivityProfilePort | undefined;
  onLap: () => void; onPauseResume: () => void; onRestartGps: () => void; onFinish: (offDay?: boolean) => void;
}) {
  const theme = useTheme();
  const { width, height } = useWindowDimensions();
  const [profile, setProfile] = useState<ActivityProfile | null>(null);
  const [known, setKnown] = useState<readonly KnownSensor[]>([]);
  const [page, setPage] = useState(0);
  const [acc, setAcc] = useState(emptyLiveAccumulator);
  const projection = useMemo(() => new RecordingMapCache(), []);
  const setupRoute = state.setup?.route;
  const plannedRoute = useMemo(() => (setupRoute ? sessionRouteToMap(setupRoute) : undefined), [setupRoute]);
  const actualRoute = projection.read(state);
  const finishPrompt = useRef(false);
  const lastAutoMark = useRef<number | null>(null);
  const activity = state.setup?.activity ?? (state.setup?.sport === "run" ? "run" : "ride");

  useEffect(() => {
    let live = true;
    profiles?.load().then((set) => {
      if (!live) return;
      setProfile(set.profiles.find((item) => item.id === state.setup?.profileId) ?? matchProfile(set.profiles, activity, state.mode) ?? null);
    }).catch(() => undefined);
    sensors?.registry?.known().then((list) => { if (live) setKnown(list); }).catch(() => undefined);
    return () => { live = false; };
  }, [activity, profiles, sensors, state.mode, state.setup?.profileId]);

  // Keep the screen awake while recording when the profile asks for it.
  useEffect(() => {
    if (!profile?.keepScreenOn || state.status === "finishing") return;
    void activateKeepAwakeAsync("recording").catch(() => undefined);
    return () => { void deactivateKeepAwake("recording").catch(() => undefined); };
  }, [profile?.keepScreenOn, state.status]);

  let activeMs = state.activeMs;
  let clockError: string | null = null;
  try { activeMs = recordingActiveMs(state, now); } catch { clockError = "The device clock changed. The timer shows the last saved active time. You can pause or finish."; }
  const distance = recordingDistanceMeters(state);
  const lapNumber = state.laps.length + 1;
  const lapMs = Math.max(0, activeMs - (state.laps.at(-1) ?? 0));
  const reading: LiveReading | null = snapshot ? { at: now, heartRateBpm: snapshot.heartRateBpm, powerWatts: snapshot.powerWatts, cadenceRpm: snapshot.cadenceRpm, speedMetersPerSecond: snapshot.speedMetersPerSecond } : null;

  // One reading per poll (1 Hz). Missing readings add nothing.
  useEffect(() => {
    if (!reading) return;
    const sample = reading;
    void Promise.resolve().then(() => setAcc((current) => accumulateLive(current, sample, state.status === "recording", lapNumber, distance)));
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-lap by distance or time from the activity profile.
  useEffect(() => {
    if (!profile || state.status !== "recording" || busy) return;
    if (lastAutoMark.current === null) { lastAutoMark.current = autoLapMark(profile.autoLap, distance, activeMs); return; }
    if (autoLapDue(profile.autoLap, distance, activeMs, lastAutoMark.current)) {
      lastAutoMark.current = autoLapMark(profile.autoLap, distance, activeMs);
      onLap();
    }
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps

  const ctx: LiveContext = { now, activeMs, distanceMeters: distance, reading, lapNumber, lapMs, acc, plan: state.setup?.workout };
  const fallbackPage = state.mode === "outdoor" ? { type: "map" as const, slots: ["distance", "heart_rate", "cadence"] } : { type: "main" as const, slots: ["elapsed", "power_3s", "heart_rate", "cadence"] };
  const profilePages = profile?.pages.filter((item) => state.mode === "outdoor" || item.type !== "map") ?? [];
  const pages = profilePages.length ? profilePages : [fallbackPage];
  const finishing = state.status === "finishing";
  const latestFix = state.points.at(-1)?.timestamp;
  const staleGps = state.mode === "outdoor" && state.status === "recording" && now - Math.max(latestFix ?? 0, state.activeSince ?? state.startedAt) > RECORDING_LIMITS.maxGapMs;
  const connected = snapshot?.connected ?? [];
  const icons = profile ? expectedSensors(profile, known) : [];
  const title = profile ? profileName(profile) : state.mode === "indoor" ? "Indoor session" : "Outdoor session";

  function confirmFinish() {
    if (busy || finishPrompt.current) return;
    if (finishing) { onFinish(); return; }
    finishPrompt.current = true;
    Alert.alert("Finish this session?", "Save it to your Journal. Off-day keeps progression suggestions out of it.", [
      { text: "Keep recording", style: "cancel", onPress: () => { finishPrompt.current = false; } },
      { text: "Finish off-day", onPress: () => { finishPrompt.current = false; onFinish(true); } },
      { text: "Finish", onPress: () => { finishPrompt.current = false; onFinish(); } },
    ], { cancelable: true, onDismiss: () => { finishPrompt.current = false; } });
  }

  const pill = <View style={[styles.pill, { backgroundColor: theme.surface }]} accessibilityLiveRegion="polite">
    <View style={[styles.recDot, { backgroundColor: state.status === "recording" ? theme.error : theme.control }]} />
    <Text style={styles.pillText}>{state.status === "recording" ? "Recording" : state.status === "paused" ? "Paused" : "Saving"} · {title}</Text>
  </View>;
  const status = <View style={[styles.pill, styles.icons, { backgroundColor: theme.surface }]}>
    {icons.map((sensor) => { const Icon = sensorIcon(sensor); const up = connected.some((device) => device.id === sensor.id); return <Icon key={sensor.id} size={14} color={up ? theme.forest : theme.warning} strokeWidth={1.6} accessibilityLabel={`${sensor.name} ${up ? "connected" : "not connected"}`} />; })}
    {state.mode === "outdoor" ? <Satellite size={14} color={staleGps ? theme.warning : theme.forest} strokeWidth={1.6} accessibilityLabel={staleGps ? "GPS: no recent fix" : "GPS"} /> : null}
  </View>;
  const dots = pages.length > 1 ? <View style={styles.dots} accessibilityLabel={`Page ${page + 1} of ${pages.length}`}>
    {pages.map((_, index) => <View key={index} style={[styles.dot, { width: index === page ? 18 : 6, backgroundColor: index === page ? theme.forest : theme.control }]} />)}
  </View> : null;

  return <Screen scroll={false} safeBottom>
    <View style={styles.fill}>
      <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false} onMomentumScrollEnd={(event) => setPage(Math.round(event.nativeEvent.contentOffset.x / Math.max(1, width)))} style={styles.fill}>
        {pages.map((item, index) => <View key={index} style={{ width }}>
          {item.type === "map" ? <>
            <View style={{ height: Math.round(height * 0.42) }}>
              <LiveRouteMap route={actualRoute} plannedRoute={plannedRoute}>
                <View style={styles.overlay} pointerEvents="none">{pill}{status}</View>
              </LiveRouteMap>
            </View>
            {dots}
            <BigElapsed ctx={ctx} />
            <FieldRow ids={item.slots.slice(0, 3)} ctx={ctx} />
            <View style={styles.secondary}>{secondaryLine(ctx).map((part) => <Text key={part} style={[styles.secondaryText, { color: theme.inkMid }]}>{part}</Text>)}</View>
          </> : <View style={styles.page}>
            <View style={styles.topRow}>{pill}{status}</View>
            {dots}
            <PageFields type={item.type} ids={item.slots} ctx={ctx} />
          </View>}
        </View>)}
      </ScrollView>
      <View style={styles.messages}>
        <FormError message={error ?? clockError} />
        {state.points.length >= RECORDING_LIMITS.points ? <Text muted style={styles.small}>The GPS point limit is reached. Finish and save this session.</Text> : null}
        {staleGps ? <Pressable accessibilityRole="button" onPress={onRestartGps} disabled={busy}><Text style={[styles.small, { color: theme.warningText }]}>No GPS fix for a while. Tap to restart GPS tracking.</Text></Pressable> : null}
        {finishing && state.offDay ? <Text muted style={styles.small}>Saving as off-day.</Text> : null}
      </View>
      <View style={styles.controls}>
        <Pressable accessibilityRole="button" accessibilityLabel="Lap" disabled={busy || state.status !== "recording"} onPress={onLap} style={({ pressed }) => [styles.control, styles.outline, { borderColor: theme.control, backgroundColor: theme.surface, opacity: busy || state.status !== "recording" ? tokens.opacity.disabled : pressed ? tokens.opacity.pressed : 1 }]}>
          <Text style={styles.controlText}>Lap</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={state.status === "paused" ? "Resume" : "Pause"} disabled={busy || finishing} onPress={onPauseResume} style={({ pressed }) => [styles.control, styles.main, { backgroundColor: theme.forest, opacity: busy || finishing ? tokens.opacity.disabled : pressed ? tokens.opacity.pressed : 1 }]}>
          {state.status === "paused" ? <Play accessible={false} size={14} color={theme.onAccent} fill={theme.onAccent} /> : <Pause accessible={false} size={14} color={theme.onAccent} fill={theme.onAccent} />}
          <Text style={[styles.controlText, { color: theme.onAccent, fontFamily: tokens.font.medium }]}>{state.status === "paused" ? "Resume" : "Pause"}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={finishing ? "Retry save" : "Finish"} disabled={busy} onPress={confirmFinish} style={({ pressed }) => [styles.control, styles.outline, { borderColor: theme.control, backgroundColor: theme.surface, opacity: busy ? tokens.opacity.disabled : pressed ? tokens.opacity.pressed : 1 }]}>
          <Text style={styles.controlText}>{busy ? "…" : finishing ? "Retry" : "Finish"}</Text>
        </Pressable>
      </View>
    </View>
  </Screen>;
}

function BigElapsed({ ctx }: { ctx: LiveContext }) {
  const elapsed = liveValue("elapsed", ctx);
  return <View style={styles.elapsed}>
    <Text style={styles.fieldLabel} muted>ELAPSED</Text>
    <Text accessibilityLabel={`Elapsed ${elapsed.value}`} style={styles.elapsedValue}>{elapsed.value}</Text>
  </View>;
}

function FieldRow({ ids, ctx }: { ids: readonly string[]; ctx: LiveContext }) {
  const theme = useTheme();
  return <View style={[styles.fieldRow, { borderColor: theme.border }]}>
    {ids.map((id, index) => {
      const value = liveValue(id, ctx);
      return <View key={`${id}-${index}`} style={[styles.field, index > 0 ? { borderLeftWidth: 1, borderColor: theme.divider } : null]} accessible accessibilityLabel={`${value.label} ${value.value}`}>
        <Text style={[styles.fieldValue, value.missing ? { color: theme.secondaryText } : null]}>{value.value}</Text>
        <Text muted style={styles.fieldLabel}>{value.label.toUpperCase()}</Text>
      </View>;
    })}
  </View>;
}

/** Main: first field on a line, second very large, then pairs; a target slot renders as a band. Lap/Workout: stacked large values. */
function PageFields({ type, ids, ctx }: { type: string; ids: readonly string[]; ctx: LiveContext }) {
  const theme = useTheme();
  if (type !== "main") return <View style={styles.stack}>{ids.map((id, index) => {
    const value = liveValue(id, ctx);
    return <View key={`${id}-${index}`} style={[styles.stackItem, { borderColor: theme.divider }]} accessible accessibilityLabel={`${value.label} ${value.value}`}>
      <Text muted style={styles.fieldLabel}>{value.label.toUpperCase()}</Text>
      <Text style={[styles.stackValue, value.missing ? { color: theme.secondaryText } : null]}>{value.value}</Text>
    </View>;
  })}</View>;
  const [first, big, ...rest] = ids;
  const band = rest.filter((id) => id === "target");
  const pairs = rest.filter((id) => id !== "target");
  const firstValue = first ? liveValue(first, ctx) : null;
  const bigValue = big ? liveValue(big, ctx) : null;
  return <View style={styles.mainPage}>
    {firstValue ? <View style={styles.elapsed}><Text muted style={styles.fieldLabel}>{firstValue.label.toUpperCase()}</Text><Text style={styles.firstValue}>{firstValue.value}</Text></View> : null}
    {bigValue ? <View style={styles.elapsed} accessible accessibilityLabel={`${bigValue.label} ${bigValue.value}`}><Text style={[styles.elapsedValue, bigValue.missing ? { color: theme.secondaryText } : null]}>{bigValue.value}</Text><Text muted style={styles.fieldLabel}>{bigValue.label.toUpperCase()}</Text></View> : null}
    {pairs.length ? <FieldRow ids={pairs} ctx={ctx} /> : null}
    {band.map((id) => <View key={id} style={[styles.band, { backgroundColor: theme.accentSurface }]}><Text style={{ color: theme.forestPressed, fontSize: 15 }}>Target · {liveValue(id, ctx).value}</Text></View>)}
  </View>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  overlay: { position: "absolute", top: 16, left: 16, right: 16, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  topRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  pill: { flexDirection: "row", alignItems: "center", gap: 8, height: 32, paddingHorizontal: 12, borderRadius: 999, opacity: 0.94 },
  icons: { gap: 6, paddingHorizontal: 10 },
  recDot: { width: 8, height: 8, borderRadius: 4 },
  pillText: { fontSize: 13, fontFamily: tokens.font.semibold },
  dots: { flexDirection: "row", justifyContent: "center", gap: 6, paddingTop: 12, paddingBottom: 4 },
  dot: { height: 6, borderRadius: 3 },
  page: { paddingHorizontal: 16, paddingTop: 16, flex: 1 },
  elapsed: { alignItems: "center", marginTop: 6 },
  elapsedValue: { fontSize: 64, lineHeight: 68, fontFamily: tokens.font.medium },
  firstValue: { fontSize: 28, fontFamily: tokens.font.medium },
  fieldRow: { flexDirection: "row", marginHorizontal: 16, marginTop: 16, paddingVertical: 16, borderTopWidth: 1, borderBottomWidth: 1 },
  field: { flex: 1, alignItems: "center", gap: 2 },
  fieldValue: { fontSize: 30, lineHeight: 33, fontFamily: tokens.font.medium },
  fieldLabel: { fontSize: 10.5, letterSpacing: 0.6 },
  secondary: { flexDirection: "row", justifyContent: "space-between", marginHorizontal: 16, marginTop: 10 },
  secondaryText: { fontSize: 13 },
  mainPage: { gap: 8, marginTop: 8 },
  band: { marginHorizontal: 16, marginTop: 12, minHeight: 44, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  stack: { marginTop: 12 },
  stackItem: { paddingVertical: 14, borderTopWidth: 1, alignItems: "center" },
  stackValue: { fontSize: 44, fontFamily: tokens.font.medium },
  messages: { paddingHorizontal: 16, gap: 4 },
  small: { fontSize: 12.5 },
  controls: { flexDirection: "row", gap: 10, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 28 },
  control: { height: 60, borderRadius: 14, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 8 },
  outline: { flex: 1, borderWidth: 1 },
  main: { flex: 1.4 },
  controlText: { fontSize: 15 },
});
