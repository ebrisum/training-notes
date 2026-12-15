import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { router } from "expo-router";
import type { RecordingPort } from "../../contracts/recording";
import type { SensorPort } from "../../contracts/sensors";
import {
  RECORDING_LIMITS,
  recordingActiveMs,
  recordingDistanceMeters,
} from "../../domain/recording";
import {
  Button,
  Divider,
  FormError,
  Header,
  Loading,
  Screen,
  Status,
  Text,
  tokens,
  useTheme,
} from "../../design-system";
import { useApp } from "../../presentation";
import type { SessionStudioPort } from "../../contracts/sessionStudio";
import { sessionRouteToMap } from "../../domain/sessionStudio";
import { RecordingMapCache } from "./RecordingMapCache";
import { SessionRoutePanel } from "../session-map";
import { SessionSetup } from "./SessionSetup";
import { LiveFieldsEditor } from "./LiveFieldsEditor";
import { LiveMetrics } from "./LiveMetrics";
import { liveMetricValues } from "./liveMetricView";
import { useSessionStudio } from "./useSessionStudio";
import { SensorsPanel } from "./SensorsPanel";
import { elapsedLabel } from "./routeTraceGeometry";
import { useRecording } from "./useRecording";

export function RecordingScreen() {
  const { state, reload, refresh } = useApp();
  if (state.status !== "ready")
    return (
      <Screen safeBottom>
        <Header title="Record session" />
        {state.status === "loading" ? (
          <Loading />
        ) : (
          <Status title="Couldn’t open local storage" retry={reload} />
        )}
      </Screen>
    );
  if (state.runtime.synthetic || !state.runtime.recording)
    return (
      <Screen safeBottom>
        <Status
          title="Recording unavailable"
          message={
            state.runtime.synthetic
              ? "Development examples are read-only."
              : "Open this app in a build with recording support."
          }
        />
        <Button
          label="Back to Journal"
          secondary
          onPress={() => router.replace("/")}
        />
      </Screen>
    );
  return (
    <RecorderView
      service={state.runtime.recording}
      sensors={state.runtime.sensors}
      studio={state.runtime.sessionStudio}
      onSaved={async (id) => {
        await refresh();
        router.replace({ pathname: "/entry/[id]", params: { id } });
      }}
    />
  );
}

export function RecorderView({
  service,
  sensors,
  studio,
  onSaved,
}: {
  service: RecordingPort;
  sensors?: SensorPort;
  studio?: SessionStudioPort;
  onSaved: (id: string) => Promise<void>;
}) {
  const { state, now, snapshot, error, readError, loading, busy, run } =
    useRecording(service, sensors);
  const theme = useTheme();
  const dimensions = useWindowDimensions();
  const preferences = useSessionStudio(studio);
  const [editingFields, setEditingFields] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const projection = useMemo(() => new RecordingMapCache(), []);
  const selectedPlannedRoute = state?.setup?.route;
  const actualRoute = projection.read(state);
  const plannedRoute = useMemo(() => selectedPlannedRoute ? sessionRouteToMap(selectedPlannedRoute) : undefined, [selectedPlannedRoute]);
  const [manageSensors, setManageSensors] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  const finishPrompt = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const stacked = dimensions.fontScale > tokens.layout.largeTextScale;
  async function finish(offDay?: boolean) {
    const id = savedId ?? (await service.finish(offDay === undefined ? undefined : { offDay }));
    if (!mounted.current) return;
    setSavedId(id);
    await onSaved(id);
  }
  function confirmFinish() {
    if (busy || finishPrompt.current) return;
    if (state?.status === "finishing") {
      void run(finish);
      return;
    }
    finishPrompt.current = true;
    Alert.alert(
      "Finish this session?",
      "Save the duration, available GPS route and distance, and connected Bluetooth measurements that reached this app. Choose off-day to suppress post-workout progression suggestions.",
      [
        {
          text: "Keep session open",
          style: "cancel",
          onPress: () => {
            finishPrompt.current = false;
          },
        },
        {
          text: "Finish off-day",
          onPress: () => {
            finishPrompt.current = false;
            void run(() => finish(true));
          },
        },
        {
          text: "Finish and save",
          onPress: () => {
            finishPrompt.current = false;
            void run(finish);
          },
        },
      ],
      {
        cancelable: true,
        onDismiss: () => {
          finishPrompt.current = false;
        },
      },
    );
  }
  if (loading)
    return (
      <Screen safeBottom>
        <Header title="Record session" />
        <Loading />
      </Screen>
    );
  if (savedId)
    return (
      <Screen safeBottom>
        <Status
          title="Session saved locally"
          message="Your recording is saved. Open it without creating another copy."
        />
        <FormError message={error} />
        <Button
          label="Open saved session"
          disabled={busy}
          onPress={() => void run(() => onSaved(savedId))}
        />
      </Screen>
    );
  if (!state && readError)
    return (
      <Screen safeBottom>
        <Status title="Couldn’t read recording state" message={readError} />
        <Button
          label="Retry opening recorder"
          disabled={busy}
          onPress={() => void run(async () => undefined)}
        />
      </Screen>
    );
  if (!state) return <Screen scroll={false} keyboard safeBottom>
    <SessionSetup studio={studio} view={preferences.view} studioError={preferences.error} startError={error} onRetry={preferences.retry} onBack={() => router.replace('/')} busy={busy} onStart={(mode, setup) => void run(() => service.start(mode, setup))}>
      <SensorsPanel service={sensors} snapshot={snapshot} />
      {studio && preferences.view ? <Button label="Choose live fields" secondary disabled={busy} onPress={() => setEditingFields(true)} /> : null}
    </SessionSetup>
    {editingFields && studio ? <LiveFieldsEditor service={studio} fields={preferences.fields} onSaved={preferences.fieldsSaved} onClose={() => setEditingFields(false)} /> : null}
  </Screen>;
  let activeMs = state.activeMs;
  let clockError: string | null = null;
  try {
    activeMs = recordingActiveMs(state, now);
  } catch {
    clockError =
      "The device clock changed. The timer shows the last saved active time. You can pause or finish.";
  }
  const distance = recordingDistanceMeters(state);
  const lapMs = Math.max(0, activeMs - (state.laps.at(-1) ?? 0));
  const finishing = state.status === "finishing";
  const latestFix = state.points.at(-1)?.timestamp;
  const staleGps =
    state.mode === "outdoor" &&
    state.status === "recording" &&
    now - Math.max(latestFix ?? 0, state.activeSince ?? state.startedAt) >
      RECORDING_LIMITS.maxGapMs;
  return (
    <Screen scroll={false} safeBottom>
      <View style={styles.fill}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.statusRow}>
            <View style={styles.statusLabel}>
              <View style={[styles.dot, { backgroundColor: theme.forest }]} />
              <Text accessibilityLiveRegion="polite">
                {state.status === "recording"
                  ? "Recording"
                  : state.status === "paused"
                    ? "Paused"
                    : "Saving session"}
              </Text>
            </View>
            <Text variant="small" muted>
              {state.mode === "outdoor" ? "Outdoor" : "Indoor"}{state.setup ? ` · ${state.setup.sport === 'run' ? 'Running' : 'Cycling'}` : ' session'}
            </Text>
          </View>
          <View style={[styles.connections, { borderColor: theme.border }]}>
            {snapshot?.connected.map((device) => (
              <View key={device.id} style={styles.statusRow}>
                <Text variant="small" style={styles.sensorName}>
                  {device.name || "Bluetooth sensor"}
                </Text>
                <Text variant="small" accent>
                  Connected
                </Text>
              </View>
            ))}
            {!snapshot?.connected.length ? (
              <Text variant="small" muted>
                No Bluetooth sensors connected
              </Text>
            ) : null}
            <View style={styles.statusRow}>
              <Text variant="small">Phone GPS</Text>
              <Text variant="small" muted>
                {state.mode === "indoor"
                  ? "Off for indoor"
                  : state.status === "paused"
                    ? "Paused"
                    : staleGps
                      ? "No recent fix"
                      : state.points.length
                        ? `${state.points.length} points saved`
                        : "Waiting for fix"}
              </Text>
            </View>
          </View>
          <LiveMetrics fields={preferences.fields} values={liveMetricValues(activeMs, distance, snapshot, state.laps.length + 1, lapMs)} />
          {state.points.length >= RECORDING_LIMITS.points ? (
            <Text variant="small">
              The GPS point limit has been reached. Finish and save this
              session.
            </Text>
          ) : null}
          {state.mode === "outdoor" ? <><SessionRoutePanel route={actualRoute} plannedRoute={plannedRoute} selected={cursor === null ? Math.max(0, actualRoute.points.length - 1) : Math.max(0, Math.min(cursor, actualRoute.points.length - 1))} onSelect={setCursor} showStreetControls showCharts={preferences.fields.some(field => field === 'distance' || field === 'speed' || field === 'pace')} title="Live route and telemetry" />{cursor !== null ? <Button label="Follow latest GPS point" secondary onPress={() => setCursor(null)} /> : null}</> : null}
          {state.setup?.route?.origin === 'online' ? <><Text accessibilityRole="link" accent onPress={() => void Linking.openURL('https://routing.openstreetmap.de/about.html')}>Route provider: FOSSGIS / OSRM</Text><Text accessibilityRole="link" accent onPress={() => void Linking.openURL('https://www.openstreetmap.org/copyright')}>© OpenStreetMap contributors</Text><Text accessibilityRole="link" accent onPress={() => void Linking.openURL('https://www.openstreetmap.org/fixthemap')}>Fix the map</Text></> : null}
          {state.setup?.workout ? <Text variant="small" muted>Planned session · {state.setup.workout.title}</Text> : null}
          {state.setup?.target ? <Text variant="small" muted>Target · {state.setup.target.kind === "distance" ? (state.setup.target.value / 1000).toFixed(2) + " km" : elapsedLabel(state.setup.target.value * 1000) + " active time"}</Text> : null}
          {studio && preferences.view ? <Button label="Choose live fields" secondary disabled={busy} onPress={() => setEditingFields(true)} /> : null}
          <FormError message={preferences.error} />
          {editingFields && studio ? <LiveFieldsEditor service={studio} fields={preferences.fields} onSaved={preferences.fieldsSaved} onClose={() => setEditingFields(false)} /> : null}
          <FormError message={error ?? clockError} />
          {finishing && state.offDay ? <Text variant="small">Saving as off-day. Progression suggestions will be suppressed.</Text> : null}
          {state.mode === "outdoor" && state.status === "recording" ? (
            <Button
              label="Restart GPS tracking"
              secondary
              disabled={busy}
              onPress={() => void run(() => service.resume())}
            />
          ) : null}
          {error ? (
            <Button
              label="Refresh recording state"
              secondary
              disabled={busy}
              onPress={() => void run(async () => undefined)}
            />
          ) : null}
          <Button
            label={
              manageSensors ? "Hide sensor connections" : "Sensor connections"
            }
            secondary
            onPress={() => setManageSensors((value) => !value)}
          />
          {manageSensors ? (
            <SensorsPanel service={sensors} snapshot={snapshot} />
          ) : (
            <Text variant="small" muted>
              Connected Bluetooth measurements that reach this app are saved
              with the session. Background delivery depends on the sensor and operating system.
            </Text>
          )}
          <Button
            label="Back to Journal"
            secondary
            disabled={busy}
            onPress={() => router.replace("/")}
          />
        </ScrollView>
        <Divider />
        <View style={[styles.controls, stacked && styles.stacked]}>
          <View style={[styles.control, stacked && styles.stackedControl]}>
            <Button
              label="Lap"
              secondary
              disabled={busy || state.status !== "recording"}
              onPress={() => void run(() => service.lap())}
            />
          </View>
          <View style={[styles.control, stacked && styles.stackedControl]}>
            <Button
              label={state.status === "paused" ? "Resume" : "Pause"}
              secondary
              disabled={busy || finishing}
              onPress={() =>
                void run(() =>
                  state.status === "paused"
                    ? service.resume()
                    : service.pause(),
                )
              }
            />
          </View>
          <View style={[styles.control, stacked && styles.stackedControl]}>
            <Button
              label={busy ? "Working…" : finishing ? "Retry save" : "Finish"}
              disabled={busy}
              onPress={confirmFinish}
            />
          </View>
        </View>
      </View>
    </Screen>
  );
}
const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: {
    padding: tokens.space.xl,
    paddingBottom: tokens.space.xl,
    gap: tokens.space.lg,
    width: "100%",
    maxWidth: tokens.layout.contentMax,
    alignSelf: "center",
  },
  statusRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: tokens.space.sm,
    flexWrap: "wrap",
  },
  statusLabel: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
  },
  dot: {
    width: tokens.space.sm,
    height: tokens.space.sm,
    borderRadius: tokens.radius.round,
  },
  connections: {
    borderTopWidth: tokens.layout.border,
    borderBottomWidth: tokens.layout.border,
    paddingVertical: tokens.space.lg,
    gap: tokens.space.sm,
  },
  sensorName: { flexShrink: 1 },
  elapsed: { alignItems: "center", paddingTop: tokens.space.lg },
  elapsedValue: { fontSize: tokens.size.liveElapsed },
  power: { alignItems: "center", paddingTop: tokens.space.sm },
  powerValue: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: tokens.space.sm,
  },
  powerNumber: { fontSize: tokens.size.livePower },
  metrics: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: tokens.space.sm,
    borderTopWidth: tokens.layout.border,
    paddingTop: tokens.space.xl,
  },
  metric: { flex: 1, alignItems: "center", minWidth: tokens.layout.target },
  metricValue: { fontSize: tokens.size.title },
  center: { textAlign: "center" },
  controls: {
    flexDirection: "row",
    gap: tokens.space.sm,
    padding: tokens.space.xl,
    width: "100%",
    maxWidth: tokens.layout.contentMax,
    alignSelf: "center",
  },
  stacked: { flexDirection: "column" },
  control: { flex: 1 },
  stackedControl: { flex: 0 },
});
