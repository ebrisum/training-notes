import React, { useEffect, useMemo, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { router } from "expo-router";
import { ChevronDown, ChevronUp, Ellipsis, Play, X } from "lucide-react-native";
import type { ActivityProfileSet, ActivityProfilePort } from "../../contracts/activityProfile";
import type { RecordingMode } from "../../contracts/recording";
import type { SensorPort } from "../../contracts/sensors";
import type { RecordingSetup, SessionAgendaItem, SessionStudioPort, SessionStudioView } from "../../contracts/sessionStudio";
import { emptyActivityProfiles, matchProfile, orderedActivities, preselection, profileName, routeSport } from "../../domain/activityProfile";
import { localDateAt } from "../../domain/data";
import { ACTIVITY_TILE_LABELS, activityFromAgenda, expectedSensors, planHeadline, planStructure, planTargetsLine, profileScreensLine, sensorProvides, startLabel } from "../../domain/recordSetup";
import { sensorStatusText } from "../../domain/sensorCapabilities";
import { Card, FormError, Segmented, SectionLabel, SportIcon, StatusDot, StructureBar, Text, ScreenTitle, tokens, useTheme } from "../../design-system";
import { readableError } from "../../presentation/dateFields";
import { useSensors } from "../sensors";
import { RouteTargetOptions, initialRouteTarget } from "./RouteTargetOptions";
import type { RouteTargetValue } from "./RouteTargetOptions";
import { setupTarget } from "./sessionSetupView";

const MORE = ["hike", "other"] as const;

function planEnvironment(agenda: SessionAgendaItem | undefined): RecordingMode | null {
  const labels = (agenda?.labels ?? []).map((label) => label.toLowerCase()).join(" ") + " " + (agenda?.title.toLowerCase() ?? "");
  if (/indoor|trainer|zwift|erg|binnen/.test(labels)) return "indoor";
  if (/outdoor|buiten/.test(labels)) return "outdoor";
  return null;
}

export function RecordSetup({ studio, view, studioError, profiles, sensors, busy, startError, initialPlanId, onStart, onClose }: {
  studio?: SessionStudioPort; view: SessionStudioView | null; studioError: string | null; profiles?: ActivityProfilePort; sensors?: SensorPort;
  busy: boolean; startError: string | null; initialPlanId?: string; onStart: (mode: RecordingMode, setup: RecordingSetup) => void; onClose: () => void;
}) {
  const theme = useTheme();
  const hour = new Date().getHours();
  const today = localDateAt(new Date().toISOString(), Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [set, setSet] = useState<ActivityProfileSet>(emptyActivityProfiles());
  const [chosen, setChosen] = useState<{ activity: string; environment: RecordingMode } | null>(null);
  const [planId, setPlanId] = useState<string | null>(initialPlanId ?? null);
  const [planPicker, setPlanPicker] = useState(false);
  const [more, setMore] = useState(false);
  const [options, setOptions] = useState(false);
  const [routeTarget, setRouteTarget] = useState<RouteTargetValue | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sensorState = useSensors(sensors, { scanWhileOpen: false });

  useEffect(() => {
    let live = true;
    profiles?.load().then((loaded) => { if (live) setSet(loaded); }).catch(() => undefined);
    return () => { live = false; };
  }, [profiles]);

  const todays = useMemo(() => (view?.agenda ?? []).filter((item) => item.plannedDate === today), [today, view]);
  // A plan from the Calendar ("Start") wins; otherwise today's first planned workout is followed.
  const plan = planId === "none" ? undefined : (view?.agenda.find((item) => item.id === planId) ?? (planId ? undefined : todays[0]));
  const fromPlan = plan ? { activity: activityFromAgenda(plan) ?? "run", environment: planEnvironment(plan) } : null;
  const remembered = preselection(set, hour);
  const activity = chosen?.activity ?? fromPlan?.activity ?? remembered.activity;
  const environment: RecordingMode = chosen?.environment ?? fromPlan?.environment ?? (remembered.activity === activity ? remembered.environment : activity === "swim" || activity === "strength" ? "indoor" : "outdoor");
  const profile = matchProfile(set.profiles, activity, environment);
  const tiles = [...orderedActivities(set.usage), ...(more || MORE.includes(activity as never) ? MORE : [])];

  const expected = profile ? expectedSensors(profile, sensorState.known) : [];
  const connected = sensorState.snapshot?.connected ?? [];
  const isConnected = (id: string) => connected.some((device) => device.id === id);
  const pending = expected.filter((sensor) => sensor.autoConnect && !isConnected(sensor.id));
  const connecting = sensorState.reconnecting && pending.length > 0;
  function startNow() {
    setWaiting(false);
    setError(null);
    try {
      const value = routeTarget ?? initialRouteTarget(plan);
      const target = setupTarget(value.targetKind, value.targetText);
      const sport = routeSport(activity);
      const route = environment === "outdoor" && value.route?.sport === sport ? value.route : null;
      void profiles?.noteStart(activity, environment, hour).catch(() => undefined);
      onStart(environment, { sport, activity, ...(profile ? { profileId: profile.id } : {}), effort: value.effort, ...(plan ? { workout: plan } : {}), ...(target ? { target } : {}), ...(route ? { route } : {}) });
    } catch (failure) { setError(readableError(failure)); }
  }

  // First tap waits for a connecting sensor; it starts on its own once nothing is connecting.
  const started = useRef(false);
  useEffect(() => {
    if (waiting && !connecting && !started.current) { started.current = true; startNow(); }
  }, [connecting, waiting]); // eslint-disable-line react-hooks/exhaustive-deps

  function onStartPress() {
    if (busy) return;
    if (connecting && !waiting) { setWaiting(true); return; }
    started.current = true;
    startNow();
  }
  const waitingFor = pending[0]?.name ?? "the sensor";

  return <View style={styles.fill}>
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <ScreenTitle right={<Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={styles.close}><X accessible={false} size={18} color={theme.ink} strokeWidth={1.7} /></Pressable>}>Record</ScreenTitle>
      <FormError message={studioError} />

      {plan ? <Card tone="accent" style={styles.plan}>
        <View style={styles.planHead}>
          <Text style={[styles.planLabel, { color: theme.forestPressed }]}>Today’s plan · following</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Change plan" hitSlop={12} onPress={() => setPlanPicker(true)}><Text style={{ color: theme.forest, fontSize: 12.5 }}>Change</Text></Pressable>
        </View>
        <Text style={styles.planTitle}>{planHeadline(plan)}</Text>
        {planTargetsLine(plan) ? <Text muted style={styles.small}>{planTargetsLine(plan)}</Text> : null}
        <View style={styles.structure}><StructureBar blocks={planStructure(plan)} height={18} /></View>
      </Card> : todays.length || (view?.agenda.length ?? 0) > 0 ? <Pressable accessibilityRole="button" onPress={() => setPlanPicker(true)} style={styles.followRow}><Text style={{ color: theme.forest, fontSize: 13 }}>Follow a planned workout</Text></Pressable> : null}

      <SectionLabel right={fromPlan && !chosen ? <Text muted style={styles.small}>from plan</Text> : undefined}>Activity</SectionLabel>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tiles}>
        {tiles.map((id) => {
          const selected = id === activity;
          return <Pressable key={id} accessibilityRole="radio" accessibilityLabel={ACTIVITY_TILE_LABELS[id] ?? id} accessibilityState={{ selected }} onPress={() => setChosen({ activity: id, environment: id === "swim" || id === "strength" ? "indoor" : chosen?.environment ?? environment })}
            style={[styles.tile, { borderColor: selected ? theme.forest : theme.border, backgroundColor: selected ? theme.forest : theme.surface }]}>
            <SportIcon sport={id} size={22} color={selected ? theme.onAccent : theme.ink} />
            <Text style={[styles.tileLabel, { color: selected ? theme.onAccent : theme.ink }]}>{ACTIVITY_TILE_LABELS[id] ?? id}</Text>
          </Pressable>;
        })}
        {!more && !MORE.includes(activity as never) ? <Pressable accessibilityRole="button" accessibilityLabel="More activities" onPress={() => setMore(true)} style={[styles.tile, { borderColor: theme.border, backgroundColor: theme.surface }]}>
          <Ellipsis accessible={false} size={22} color={theme.ink} strokeWidth={1.5} /><Text style={styles.tileLabel}>More</Text>
        </Pressable> : null}
      </ScrollView>
      <View style={styles.segment}>
        <Segmented label="Recording mode" value={environment} onChange={(value) => setChosen({ activity, environment: value })}
          options={[{ value: "outdoor", label: "Outdoor · GPS" }, { value: "indoor", label: activity === "ride" ? "Indoor · trainer" : "Indoor" }]} />
      </View>

      <SectionLabel right={<Pressable accessibilityRole="link" hitSlop={10} onPress={() => router.push("/sensors")}><Text style={{ color: theme.forest, fontSize: 12.5 }}>Add or manage</Text></Pressable>}>Sensors</SectionLabel>
      <Card style={styles.group}>
        {expected.map((sensor, index) => {
          const state = isConnected(sensor.id) ? "connected" : sensor.autoConnect && sensorState.reconnecting ? "connecting" : "off";
          const live = connected.find((device) => device.id === sensor.id)?.details ?? sensor;
          const provides = sensorProvides(sensor.capabilities);
          return <View key={sensor.id} style={[styles.row, index ? { borderTopWidth: 1, borderColor: theme.divider } : null]}>
            <StatusDot state={state} />
            <Text style={styles.rowText}>{sensor.name}{provides ? <Text muted style={styles.rowText}> · {provides}</Text> : null}</Text>
            <Text style={[styles.small, { color: state === "connecting" ? theme.warningText : theme.secondaryText }]}>{state === "connecting" ? "Connecting…" : state === "connected" ? (live.batteryPercent !== null ? `${Math.round(live.batteryPercent)}%` : sensorStatusText(live, "connected").replace("Connected · ", "")) : "Off"}</Text>
          </View>;
        })}
        <View style={[styles.row, expected.length ? { borderTopWidth: 1, borderColor: theme.divider } : null]}>
          <StatusDot state={environment === "outdoor" ? "connected" : "off"} />
          <Text muted={environment === "indoor"} style={styles.rowText}>{environment === "outdoor" ? "Phone GPS · location and distance" : "Phone GPS · off indoors"}</Text>
        </View>
      </Card>

      {profile ? <Pressable accessibilityRole="button" accessibilityLabel={`Screens, ${profileName(profile)}, ${profileScreensLine(profile)}. Edit`} onPress={() => router.push({ pathname: "/record-settings", params: { profile: profile.id } })}
        style={[styles.screens, { borderColor: theme.border, backgroundColor: theme.surface }]}>
        <View style={styles.mini}>{profile.pages.slice(0, 4).map((page, index) => <View key={index} style={[styles.miniPage, index === 0 ? { backgroundColor: theme.series[1] ?? theme.forest } : { borderWidth: 1, borderColor: theme.series[1] ?? theme.forest }]} />)}</View>
        <View style={{ flex: 1 }}><Text style={styles.screensTitle}>Screens · {profileName(profile)}</Text><Text muted style={styles.small}>{profileScreensLine(profile)}</Text></View>
        <Text style={{ color: theme.forest, fontSize: 13 }}>Edit</Text>
      </Pressable> : null}

      <Pressable accessibilityRole="button" accessibilityState={{ expanded: options }} onPress={() => setOptions((value) => !value)} style={styles.optionsRow}>
        <Text style={{ color: theme.inkMid, fontSize: 13 }}>Route, target & effort · optional</Text>
        {options ? <ChevronUp accessible={false} size={16} color={theme.inkMid} /> : <ChevronDown accessible={false} size={16} color={theme.inkMid} />}
      </Pressable>
      {options ? <RouteTargetOptions key={`${plan?.id ?? "free"}-${activity}`} studio={studio} view={view} sport={routeSport(activity)} mode={environment} agenda={plan} disabled={busy} onChange={setRouteTarget} /> : null}
    </ScrollView>

    <View style={[styles.footer, { backgroundColor: theme.paper }]}>
      <FormError message={error ?? startError} />
      <Pressable accessibilityRole="button" accessibilityLabel={waiting ? `Waiting for ${waitingFor}. Tap to start without it` : startLabel(activity)} accessibilityState={{ disabled: busy }} disabled={busy} onPress={onStartPress}
        style={({ pressed }) => [styles.start, { backgroundColor: busy ? theme.disabledSurface : theme.forest, opacity: pressed ? tokens.opacity.pressed : 1 }]}>
        <Play accessible={false} size={16} color={theme.onAccent} fill={theme.onAccent} />
        <Text style={[styles.startText, { color: theme.onAccent }]}>{busy ? "Starting…" : waiting ? "Waiting…" : startLabel(activity)}</Text>
      </Pressable>
      {connecting ? <Text muted style={styles.helper}>{`Starts when ${waitingFor} connects, or tap again to start without it`}</Text> : null}
    </View>

    {planPicker ? <Modal visible transparent animationType="slide" onRequestClose={() => setPlanPicker(false)}>
      <View style={styles.backdrop}><View style={[styles.sheet, { backgroundColor: theme.paper }]}>
        <SectionLabel>Follow a plan</SectionLabel>
        <ScrollView>
          {(view?.agenda ?? []).slice(0, 20).map((item) => <Pressable key={item.id} accessibilityRole="button" accessibilityState={{ selected: item.id === plan?.id }} onPress={() => { setPlanId(item.id); setChosen(null); setPlanPicker(false); }} style={[styles.row, { borderTopWidth: 1, borderColor: theme.divider }]}>
            <Text style={styles.rowText}>{planHeadline(item)}</Text><Text muted style={styles.small}>{item.plannedDate === today ? "Today" : item.plannedDate}</Text>
          </Pressable>)}
          <Pressable accessibilityRole="button" onPress={() => { setPlanId("none"); setChosen(null); setPlanPicker(false); }} style={[styles.row, { borderTopWidth: 1, borderColor: theme.divider }]}><Text style={styles.rowText}>Record without a plan</Text></Pressable>
          <Pressable accessibilityRole="link" onPress={() => { setPlanPicker(false); router.push("/calendar"); }} style={[styles.row, { borderTopWidth: 1, borderColor: theme.divider }]}><Text style={[styles.rowText, { color: theme.forest }]}>Open the calendar</Text></Pressable>
        </ScrollView>
      </View></View>
    </Modal> : null}
  </View>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 18, paddingBottom: 24, width: "100%", maxWidth: tokens.layout.contentMax, alignSelf: "center" },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  plan: { marginTop: 12, gap: 2 },
  planHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
  planLabel: { fontSize: 11, letterSpacing: 0.55, textTransform: "uppercase" },
  planTitle: { fontSize: 16, fontFamily: tokens.font.semibold, marginTop: 4 },
  structure: { marginTop: 10 },
  followRow: { minHeight: 44, justifyContent: "center", marginTop: 8 },
  tiles: { gap: 8, paddingRight: 16 },
  tile: { width: 64, height: 68, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center", gap: 5 },
  tileLabel: { fontSize: 12 },
  segment: { marginTop: 12 },
  group: { padding: 0, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingHorizontal: 12 },
  rowText: { flex: 1, fontSize: 13.5 },
  small: { fontSize: 12 },
  screens: { marginTop: 12, flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1 },
  mini: { flexDirection: "row", gap: 3 },
  miniPage: { width: 14, height: 24, borderRadius: 3 },
  screensTitle: { fontSize: 13.5, fontFamily: tokens.font.semibold },
  optionsRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44, marginTop: 12 },
  footer: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 24, gap: 8, width: "100%", maxWidth: tokens.layout.contentMax, alignSelf: "center" },
  start: { height: 58, borderRadius: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
  startText: { fontSize: 16.5, fontFamily: tokens.font.medium },
  helper: { fontSize: 12, textAlign: "center" },
  backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.25)" },
  sheet: { maxHeight: "70%", borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 16 },
});
