import React, { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Modal, Pressable, StyleSheet, TextInput, View } from "react-native";
import { router } from "expo-router";
import { Check, ChevronLeft, MoreHorizontal } from "lucide-react-native";
import type { JournalEntry } from "../../contracts";
import type { ActivityProfile } from "../../contracts/activityProfile";
import type { SensorPacket } from "../../contracts/sessionData";
import { defaultProfiles, matchProfile } from "../../domain/activityProfile";
import { buildSessionMapRoute, type SessionMapRoute } from "../../domain/sessionMap";
import { buildSessionStreams, dataQualityLine, recordedChannels, sessionWindow, streamGaps, type SessionStreams } from "../../domain/sessionStreams";
import { clockSeconds, devicesLine, lapRows, planComparison, rpeFromTags, sessionMoments, sportLine, summaryValues, withRpe } from "../../domain/sessionSummary";
import { ActionButton, Banner, Chip, FormError, ListRow, SectionLabel, Text, tokens, useTheme } from "../../design-system";
import { RouteThumbnail, SessionMapReader } from "../session-map";
import { useApp } from "../../presentation";
import { readableError } from "../../presentation/dateFields";
import { NotesEditor } from "./NotesEditor";
import { SessionChart } from "./SessionChart";

const FALLBACK_METRICS = ["duration", "distance", "avg_power", "avg_heart_rate"];

function timeRange(entry: JournalEntry): string {
  const format = (iso: string) => {
    try { return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: entry.timeZone }); }
    catch { return iso.slice(11, 16); }
  };
  const { endMs } = sessionWindow(entry);
  return entry.kind === "session" ? `${format(entry.startedAt)}–${format(new Date(endMs).toISOString())}` : format(entry.startedAt);
}
function dayLabel(localDate: string): string {
  const date = new Date(`${localDate}T12:00:00Z`);
  return Number.isNaN(date.getTime()) ? localDate : date.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}
const tagLabel = (tag: string) => /^rpe-\d+$/.test(tag) ? `RPE ${tag.slice(4)}` : tag === "off_day" ? "off day" : tag;

interface Loaded { route: SessionMapRoute; packets: readonly SensorPacket[]; profile: ActivityProfile | undefined; error: string | null }

function useSessionData(entry: JournalEntry): Loaded | null {
  const { state } = useApp();
  const runtime = state.status === "ready" ? state.runtime : undefined;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    if (!runtime) return;
    let active = true;
    void (async () => {
      let error: string | null = null;
      let route = buildSessionMapRoute([]);
      try { route = new SessionMapReader(runtime.sessionMapSource).read(entry); } catch (failure) { error = readableError(failure); }
      let packets: readonly SensorPacket[] = [];
      try { packets = (await runtime.journalFiles?.sensorPackets?.(entry.id)) ?? []; } catch (failure) { error = error ?? readableError(failure); }
      let profiles: readonly ActivityProfile[] = defaultProfiles();
      try { if (runtime.activityProfiles) profiles = (await runtime.activityProfiles.load()).profiles; } catch { /* defaults */ }
      const studio = entry.kind === "session" && entry.schemaVersion === 3 ? entry.studio : undefined;
      const mode = entry.kind === "session" && entry.schemaVersion === 3 ? entry.source.mode : "outdoor";
      const activity = studio?.activity ?? (entry.kind === "session" ? (entry.sport === "bike" ? "ride" : entry.sport) : "other");
      const profile = profiles.find((item) => item.id === studio?.profileId) ?? matchProfile(profiles, activity, mode);
      if (active) setLoaded({ route, packets, profile, error });
    })();
    return () => { active = false; };
  }, [entry, runtime]);
  return loaded;
}

export function SessionSummary({ entry, justSaved }: { entry: JournalEntry; justSaved: boolean }) {
  const theme = useTheme();
  const { state, refresh } = useApp();
  const runtime = state.status === "ready" ? state.runtime : undefined;
  const editable = !!runtime && !runtime.synthetic;
  const loaded = useSessionData(entry);
  const [notes, setNotes] = useState(entry.notes);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [rpeOpen, setRpeOpen] = useState(false);
  const [tagOpen, setTagOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [newTag, setNewTag] = useState("");
  const [undoing, setUndoing] = useState(false);
  const [bannerVisible, setBannerVisible] = useState(justSaved);
  const busy = useRef(false);

  const { startMs, endMs } = sessionWindow(entry);
  const timeline = entry.kind === "session" && entry.schemaVersion === 3 ? entry.timeline : undefined;
  const route = loaded?.route;
  const packets = loaded?.packets;
  const streams: SessionStreams | null = useMemo(() => route && packets && (packets.length || route.points.length)
    ? buildSessionStreams({ startMs, endMs, packets, route, timeline }) : null, [route, packets, startMs, endMs, timeline]);
  const profile = loaded?.profile;
  const sections = new Set(profile?.summary.sections ?? ["map", "notes", "chart", "moments", "laps", "plan"]);
  const metricIds = profile?.summary.metrics.length ? profile.summary.metrics : FALLBACK_METRICS;
  const values = summaryValues(entry, streams, metricIds);
  const channels = streams ? recordedChannels(streams).filter((c) => c !== "latitude" && c !== "longitude") : [];
  const gaps = streams ? streamGaps(streams) : [];
  const moments = streams ? sessionMoments(streams, entry.kind === "session" ? entry.sport : "other") : [];
  const laps = lapRows(entry, streams);
  const compare = planComparison(entry, streams);
  const outdoor = !(entry.kind === "session" && entry.schemaVersion === 3 && entry.source.mode === "indoor");
  const rpe = rpeFromTags(entry.tags);
  const shownTags = entry.tags.filter((tag) => !/^rpe-\d+$/.test(tag));

  async function run(work: () => Promise<unknown>) {
    if (busy.current || !runtime) return;
    busy.current = true; setError(null);
    try { await work(); await refresh(); } catch (failure) { setError(readableError(failure)); } finally { busy.current = false; }
  }
  const edit = (patch: { title?: string; notes?: string; tags?: readonly string[] }) => run(async () => {
    const commands = runtime!.commands;
    const input = { title: patch.title ?? entry.title, notes: patch.notes ?? entry.notes, tags: [...(patch.tags ?? entry.tags)] };
    if (commands.edit) await commands.edit(entry.id, entry.revision, input);
    else if (patch.notes !== undefined) await commands.updateNotes(entry.id, entry.revision, patch.notes);
  });
  function saveNotes() { if (editable && notes !== entry.notes) void edit({ notes }); }
  function undo() {
    const recording = runtime?.recording;
    if (!recording?.undoFinish || undoing) return;
    setUndoing(true); setError(null);
    void recording.undoFinish(entry.id).then(async () => { await refresh(); router.replace("/recording"); })
      .catch((failure) => { setError(readableError(failure)); setBannerVisible(false); }).finally(() => setUndoing(false));
  }
  function share() {
    const files = runtime?.journalFiles;
    if (!files) return;
    const kind = entry.kind === "session" && entry.schemaVersion !== 1 && entry.source.originalGpx ? "route" : "record";
    void files.share(entry.id, kind).catch((failure) => setError(readableError(failure)));
  }
  function remove() {
    setMenu(false);
    const commands = runtime?.commands;
    if (!commands?.setArchived) return;
    Alert.alert("Remove this session?", "It leaves the Journal and your metrics. You can restore it under Data & Privacy → Removed entries.", [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => void run(async () => { await commands.setArchived!(entry.id, entry.revision, true); router.replace("/"); }) },
    ]);
  }
  function checkRules() {
    setMenu(false);
    void run(async () => { await runtime!.automation.queueSessionCompleted(entry.id, entry.revision); router.push("/rules"); });
  }
  const openData = () => router.push({ pathname: "/session-data", params: { id: entry.id } });
  const deviceNames = (packets ?? []).map((packet) => packet.deviceName);

  return <View>
    <View style={styles.top}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to Journal" hitSlop={8} style={styles.back}
        onPress={() => router.canGoBack() && !justSaved ? router.back() : router.replace("/")}>
        <ChevronLeft size={16} color={theme.ink} strokeWidth={1.6} /><Text style={{ fontSize: 15 }}>Journal</Text>
      </Pressable>
      <View style={styles.topActions}>
        {runtime?.journalFiles ? <Pressable accessibilityRole="button" onPress={share} style={styles.topButton}><Text style={{ fontSize: 14 }}>Share</Text></Pressable> : null}
        <Pressable accessibilityRole="button" accessibilityLabel="More" onPress={() => setMenu(true)} style={styles.topIcon}><MoreHorizontal size={18} color={theme.ink} /></Pressable>
      </View>
    </View>
    {bannerVisible ? <View style={{ marginTop: 4 }}>
      <Banner text={undoing ? "Undoing…" : "Saved to your Journal · file on this phone"} action={runtime?.recording?.undoFinish ? "Undo" : undefined} onAction={undo} />
    </View> : null}
    <Text accessibilityRole="header" variant="title" style={styles.title}>{entry.title}</Text>
    <Text muted style={styles.meta}>{dayLabel(entry.localDate)} · {sportLine(entry)} · {timeRange(entry)}</Text>
    <FormError message={error ?? loaded?.error ?? null} />

    {sections.has("map") && outdoor && route && route.points.length > 1 ? <Pressable accessibilityRole="button" accessibilityLabel="Open map" style={styles.map}
      onPress={() => router.push({ pathname: "/session-map", params: { id: entry.id } })}>
      <RouteThumbnail route={route} />
      <View style={[styles.mapPill, { backgroundColor: theme.surface }]}><Text style={{ fontSize: 11.5 }}>Open map</Text></View>
    </Pressable> : null}

    <Heading label="Summary" action={profile ? "Edit" : undefined} onAction={() => profile && router.push({ pathname: "/record-settings", params: { profile: profile.id } })} />
    <View style={[styles.grid, { borderColor: theme.border }]}>
      {values.map((value, index) => <View key={value.id} style={[styles.stat, index >= 3 && { borderTopWidth: 1, borderTopColor: theme.divider }]}>
        <Text style={styles.statValue}>{value.value}{value.unit ? <Text muted style={styles.statUnit}> {value.unit}</Text> : null}</Text>
        <Text muted style={styles.statLabel}>{value.label.toUpperCase()}</Text>
      </View>)}
    </View>
    {metricIds.includes("time_in_zones") ? <Text variant="small" muted style={{ marginTop: 8 }}>Time in zones needs your heart-rate zones, which aren’t set up yet.</Text> : null}

    {sections.has("notes") ? <>
      <Heading label="Your notes" />
      <TextInput value={notes} onChangeText={setNotes} onBlur={saveNotes} editable={editable} multiline placeholder="How did it feel?"
        placeholderTextColor={theme.inkMid} accessibilityLabel="Your notes"
        style={[styles.notes, { backgroundColor: theme.surface, borderColor: theme.border, color: theme.ink }]} />
      <View style={styles.chips}>
        {shownTags.map((tag) => <Chip key={tag} label={tagLabel(tag)} tone="soft" selected onPress={editable ? () => Alert.alert(`Remove “${tagLabel(tag)}”?`, undefined, [{ text: "Keep", style: "cancel" }, { text: "Remove", style: "destructive", onPress: () => void edit({ tags: entry.tags.filter((t) => t !== tag) }) }]) : undefined} />)}
        <Chip label={rpe === null ? "RPE" : `RPE ${rpe}`} tone="soft" selected={rpe !== null} onPress={editable ? () => setRpeOpen(true) : undefined} />
        {editable ? <Chip label="+ tag" onPress={() => setTagOpen(true)} /> : null}
      </View>
    </> : null}

    {sections.has("chart") && streams && channels.length ? <>
      <Heading label="Chart" hint="tap and hold to read" />
      <SessionChart streams={streams} channels={channels} shaded={moments.flatMap((moment) => moment.range ? [moment.range] : [])} />
    </> : null}

    {sections.has("moments") && moments.length ? <>
      <Heading label="Moments" hint="from your data, not your notes" />
      {moments.map((moment) => <View key={`${moment.at}${moment.text}`} style={[styles.moment, { borderTopColor: theme.divider }]}>
        <Text muted style={styles.momentTime}>{clockSeconds(moment.at)}</Text><Text style={styles.momentText}>{moment.text}</Text>
      </View>)}
    </> : null}

    {sections.has("laps") && laps.length ? <>
      <Heading label="Laps" />
      <View style={styles.lapRow}>{["Lap", "Time", streams?.channels.power ? "Power" : "Distance", "HR"].map((h) => <Text key={h} muted style={[styles.lapCell, styles.lapHead]}>{h.toUpperCase()}</Text>)}</View>
      {laps.map((lap) => <View key={lap.label} style={[styles.lapRow, { borderTopColor: theme.divider, borderTopWidth: 1 }]}>
        <Text style={styles.lapCell}>{lap.label}</Text><Text style={styles.lapCell}>{lap.time}</Text>
        <Text style={styles.lapCell}>{streams?.channels.power ? lap.power : lap.distance}</Text><Text style={styles.lapCell}>{lap.heartRate}</Text>
      </View>)}
    </> : null}

    {sections.has("plan") && compare.length ? <>
      <Heading label="Compare to plan" />
      {compare.map((row) => <ListRow key={row.label} label={row.label} detail={`Planned ${row.planned}`} value={row.actual} />)}
    </> : null}

    {entry.kind === "session" ? <>
      <Heading label="Everything recorded" />
      <View style={[styles.everything, { borderColor: theme.border, backgroundColor: theme.surface }]}>
        <ListRow label="Data streams" detail={streams ? `${channels.length + (route && route.points.length ? 2 : 0)} channels · every second · ${streams.seconds.toLocaleString("en-GB")} s` : "Only the saved totals"} onPress={openData} />
        <ListRow label="Devices" detail={devicesLine(deviceNames, !!route?.points.length)} onPress={openData} />
        <ListRow label="Files" detail={entry.provenance === "recorded" ? "Original FIT, CSV per second, GPX, notes" : entry.provenance === "imported" ? "Original GPX, CSV, notes" : "Notes and session file"} onPress={openData} />
        <ListRow label="Data quality" detail={streams ? dataQualityLine(gaps) : "Nothing recorded per second"} onPress={openData} />
      </View>
    </> : null}

    <Modal visible={menu} transparent animationType="fade" onRequestClose={() => setMenu(false)}>
      <Pressable style={[styles.scrim, { backgroundColor: theme.scrim }]} onPress={() => setMenu(false)} accessibilityLabel="Close menu">
        <View style={[styles.sheet, { backgroundColor: theme.surface }]}>
          {editable ? <ListRow label="Rename" onPress={() => { setMenu(false); setRenameOpen(true); }} /> : null}
          {editable ? <ListRow label={entry.provenance === "manual" ? "Edit details or sport" : "Edit title, notes and tags"} onPress={() => { setMenu(false); setDetailsOpen(true); }} /> : null}
          {editable && entry.kind === "session" && (entry.provenance === "manual" || entry.provenance === "recorded") ? <ListRow label="Check adjustment rules" onPress={checkRules} /> : null}
          {editable && runtime?.commands.setArchived ? <ListRow label="Remove from Journal" onPress={remove} /> : null}
          <ListRow label="Cancel" onPress={() => setMenu(false)} />
        </View>
      </Pressable>
    </Modal>
    {detailsOpen && editable ? <NotesEditor entry={entry} commands={runtime.commands} onClose={() => setDetailsOpen(false)} onSaved={refresh} /> : null}
    <TextPrompt visible={renameOpen} title="Rename" initial={entry.title} onCancel={() => setRenameOpen(false)} onSubmit={(title) => { setRenameOpen(false); void edit({ title }); }} />
    <TextPrompt visible={tagOpen} title="Add a tag" initial={newTag} onCancel={() => { setTagOpen(false); setNewTag(""); }}
      onSubmit={(tag) => { setTagOpen(false); setNewTag(""); if (!entry.tags.includes(tag)) void edit({ tags: [...entry.tags, tag].slice(0, 20) }); }} />
    <Modal visible={rpeOpen} transparent animationType="fade" onRequestClose={() => setRpeOpen(false)}>
      <Pressable style={[styles.scrim, { backgroundColor: theme.scrim }]} onPress={() => setRpeOpen(false)} accessibilityLabel="Close">
        <View style={[styles.sheet, { backgroundColor: theme.surface }]}>
          <SectionLabel>How hard was it? (RPE 1–10)</SectionLabel>
          <View style={styles.chips}>{[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => <Chip key={n} label={String(n)} selected={rpe === n} onPress={() => { setRpeOpen(false); void edit({ tags: withRpe(entry.tags, n) }); }} />)}</View>
          {rpe !== null ? <ActionButton label="Clear RPE" kind="ghost" onPress={() => { setRpeOpen(false); void edit({ tags: withRpe(entry.tags, null) }); }} /> : null}
        </View>
      </Pressable>
    </Modal>
  </View>;
}

function Heading({ label, action, onAction, hint }: { label: string; action?: string | undefined; onAction?: () => void; hint?: string }) {
  const theme = useTheme();
  return <View style={styles.heading}>
    <Text style={styles.headingText}>{label}</Text>
    {action && onAction ? <Pressable accessibilityRole="button" onPress={onAction} hitSlop={8}><Text style={{ fontSize: 12.5, color: theme.forest }}>{action}</Text></Pressable>
      : hint ? <Text muted style={{ fontSize: 12.5 }}>{hint}</Text> : null}
  </View>;
}

function TextPrompt({ visible, title, initial, onSubmit, onCancel }: { visible: boolean; title: string; initial: string; onSubmit: (value: string) => void; onCancel: () => void }) {
  const theme = useTheme();
  const [value, setValue] = useState(initial);
  const submit = () => { const trimmed = value.trim().slice(0, 80); if (trimmed) onSubmit(trimmed); };
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel} onShow={() => setValue(initial)}>
    <View style={[styles.scrim, { backgroundColor: theme.scrim }]}>
      <View style={[styles.sheet, { backgroundColor: theme.surface }]}>
        <SectionLabel>{title}</SectionLabel>
        <TextInput value={value} onChangeText={setValue} autoFocus onSubmitEditing={submit} accessibilityLabel={title}
          style={[styles.input, { borderColor: theme.border, color: theme.ink, backgroundColor: theme.paper }]} />
        <View style={styles.promptActions}>
          <ActionButton label="Cancel" kind="ghost" onPress={onCancel} />
          <ActionButton label="Save" kind="primary" onPress={submit} icon={<Check size={16} color={theme.onAccent} />} />
        </View>
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  top: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", height: 44 },
  back: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 },
  topActions: { flexDirection: "row", gap: 4 },
  topButton: { height: 44, paddingHorizontal: 10, justifyContent: "center" },
  topIcon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  title: { marginTop: 16, lineHeight: 36 },
  meta: { marginTop: 4, fontSize: 13 },
  map: { marginTop: 14 },
  mapPill: { position: "absolute", right: 10, bottom: 10, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, opacity: 0.94 },
  heading: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", marginTop: 26, marginBottom: 10 },
  headingText: { fontSize: 17, fontFamily: tokens.font.semibold },
  grid: { flexDirection: "row", flexWrap: "wrap", borderTopWidth: 1, borderBottomWidth: 1 },
  stat: { width: "33.333%", paddingVertical: 12, gap: 2 },
  statValue: { fontSize: 24, fontFamily: tokens.font.medium, fontVariant: ["tabular-nums"] },
  statUnit: { fontSize: 12 },
  statLabel: { fontSize: 10.5, letterSpacing: 0.6 },
  notes: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 14, lineHeight: 21, minHeight: 64, textAlignVertical: "top", fontFamily: tokens.font.body },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8, alignItems: "center" },
  moment: { flexDirection: "row", gap: 10, paddingVertical: 10, borderTopWidth: 1 },
  momentTime: { width: 52, fontSize: 13.5, fontFamily: tokens.font.medium, fontVariant: ["tabular-nums"] },
  momentText: { flex: 1, fontSize: 13.5, lineHeight: 19.5 },
  lapRow: { flexDirection: "row", paddingVertical: 9 },
  lapCell: { flex: 1, fontSize: 13, fontVariant: ["tabular-nums"] },
  lapHead: { fontSize: 10.5, letterSpacing: 0.5 },
  everything: { borderWidth: 1, borderRadius: 12, overflow: "hidden" },
  scrim: { flex: 1, justifyContent: "flex-end" },
  sheet: { padding: 16, paddingBottom: 32, borderTopLeftRadius: 16, borderTopRightRadius: 16, gap: 8 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, minHeight: 44, fontSize: 15 },
  promptActions: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
});
