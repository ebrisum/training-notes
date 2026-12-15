import React, { useEffect, useMemo, useState } from "react";
import { FlatList, Modal, Pressable, StyleSheet, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import Svg, { Line, Polyline, Rect } from "react-native-svg";
import { Check, ChevronLeft } from "lucide-react-native";
import type { JournalEntry } from "../../contracts";
import type { SensorPacket } from "../../contracts/sessionData";
import type { ExportFormat, SavedMoment, SessionFolderView } from "../../contracts/sessionFolder";
import { analyzeSession, type SessionAnalysis } from "../../domain/sessionAnalysis";
import { EXPORT_FILES, formatBytes } from "../../domain/sessionFiles";
import { buildSessionMapRoute } from "../../domain/sessionMap";
import { downsample, meanOf, STREAM_LABELS, type StreamChannel } from "../../domain/sessionStreams";
import { clockSeconds } from "../../domain/sessionSummary";
import { ActionButton, Card, FormError, Loading, Screen, SectionLabel, Status, Text, tokens, useTheme } from "../../design-system";
import { useApp } from "../../presentation";
import { readableError } from "../../presentation/dateFields";
import { SessionMapReader } from "../session-map";

const CHARTABLE: readonly StreamChannel[] = ["power", "heart_rate", "cadence", "speed", "distance"];
const LANE = 56;
const ROW = 26;
const MAX_TICKED = 3;

export function SessionDataScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state, reload } = useApp();
  if (state.status !== "ready") return <Screen safeBottom>{state.status === "loading" ? <Loading /> : <Status title="Couldn’t open your journal" retry={reload} />}</Screen>;
  const entry = state.entries.find((item) => item.id === id);
  if (!entry || entry.kind !== "session") return <Screen safeBottom><Status title="Session unavailable" message="Open a saved session from the Journal." /></Screen>;
  return <SessionData key={`${entry.id}:${entry.revision}`} entry={entry} />;
}

function SessionData({ entry }: { entry: JournalEntry }) {
  const theme = useTheme();
  const { state } = useApp();
  const runtime = state.status === "ready" ? state.runtime : undefined;
  const [data, setData] = useState<{ analysis: SessionAnalysis; packets: readonly SensorPacket[] } | null>(null);
  const [folder, setFolder] = useState<SessionFolderView | null>(null);
  const [saved, setSaved] = useState<readonly SavedMoment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ticked, setTicked] = useState<readonly StreamChannel[] | null>(null);
  const [range, setRange] = useState<[number, number] | null>(null);
  const [compare, setCompare] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [width, setWidth] = useState(358);
  const [dragFrom, setDragFrom] = useState<number | null>(null);

  useEffect(() => {
    if (!runtime) return;
    let active = true;
    void (async () => {
      try {
        let route = buildSessionMapRoute([]);
        try { route = new SessionMapReader(runtime.sessionMapSource).read(entry); } catch { /* indoor or no GPX */ }
        const packets = (await runtime.journalFiles?.sensorPackets?.(entry.id)) ?? [];
        if (active) setData({ analysis: analyzeSession(entry, route, packets), packets });
      } catch (failure) { if (active) setError(readableError(failure)); }
      try {
        const view = await runtime.sessionFolders?.prepare(entry.id);
        const moments = await runtime.sessionFolders?.savedMoments(entry.id);
        if (active) { setFolder(view ?? null); setSaved(moments ?? []); }
      } catch (failure) { if (active) setError((prior) => prior ?? readableError(failure)); }
    })();
    return () => { active = false; };
  }, [entry, runtime]);

  const streams = data?.analysis.streams ?? null;
  const available = useMemo(() => CHARTABLE.filter((c) => streams?.channels[c]?.some((v) => v !== null)), [streams]);
  const selected = ticked ?? available.slice(0, MAX_TICKED);
  const seconds = streams?.seconds ?? 0;
  const lanes = useMemo(() => selected.map((channel) => {
    const values = downsample(streams?.channels[channel] ?? [], 200);
    let min = Infinity, max = -Infinity;
    for (const v of values) if (v !== null) { min = Math.min(min, v); max = Math.max(max, v); }
    const span = max - min || 1;
    const paths: string[] = []; let current: string[] = [];
    values.forEach((v, i) => {
      if (v === null) { if (current.length > 1) paths.push(current.join(" ")); current = []; return; }
      current.push(`${((i / Math.max(1, values.length - 1)) * width).toFixed(1)},${(LANE - 6 - ((v - min) / span) * (LANE - 12)).toFixed(1)}`);
    });
    if (current.length > 1) paths.push(current.join(" "));
    return { channel, paths };
  }), [selected, streams, width]);

  if (!data && !error) return <Screen safeBottom><Loading /></Screen>;
  const colors = [theme.forest, theme.series[1] ?? theme.inkMid, theme.warning];
  const toSecond = (x: number) => Math.max(0, Math.min(seconds, Math.round((x / width) * seconds)));
  const sel: [number, number] = range ?? [0, seconds];
  const length = sel[1] - sel[0];
  const before: [number, number] = [Math.max(0, sel[0] - length), sel[0]];
  const averages = (r: [number, number]) => selected.map((c) => {
    const v = meanOf(streams?.channels[c], r[0], r[1]);
    return v === null ? `— ${STREAM_LABELS[c].unit}` : `${v.toFixed(c === "speed" || c === "distance" ? 1 : 0)} ${STREAM_LABELS[c].unit}`;
  }).join(" · ");
  const columns: readonly StreamChannel[] = selected.length ? selected : available;
  const rows = Math.max(0, seconds - sel[0]);
  const gapsInRange = (data?.analysis.gaps ?? []).filter((gap) => gap.start < sel[1] && gap.start + gap.seconds > sel[0]);
  const devices = deviceFor(data?.packets ?? []);
  const laps = entry.kind === "session" && entry.schemaVersion === 3 ? entry.timeline?.laps.length ?? 0 : 0;
  const pauses = data?.analysis.pauses.length ?? 0;

  function tick(channel: StreamChannel) {
    setTicked((current) => {
      const now = current ?? selected;
      if (now.includes(channel)) return now.filter((c) => c !== channel);
      return now.length >= MAX_TICKED ? now : [...now, channel];
    });
  }
  function saveMoment() {
    const folders = runtime?.sessionFolders;
    if (!folders || !range) { setNotice("Drag on the chart to choose a range first."); return; }
    void folders.saveMoment(entry.id, range[0], range[1], `${clockSeconds(range[0])}–${clockSeconds(range[1])}`)
      .then((moment) => { setSaved((list) => [...list, moment]); setNotice(`Saved as a moment: ${moment.label}`); })
      .catch((failure) => setError(readableError(failure)));
  }
  function exportAs(format: ExportFormat) {
    setExportOpen(false);
    void runtime?.sessionFolders?.exportFile(entry.id, format).catch((failure) => setError(readableError(failure)));
  }
  function saveToFiles() {
    void runtime?.sessionFolders?.saveToFiles?.(entry.id).then((result) => setNotice(result === "saved" ? "Session folder copied to the place you picked." : null))
      .catch((failure) => setError(readableError(failure)));
  }

  return <Screen safeBottom>
    <Pressable accessibilityRole="button" accessibilityLabel="Back to session" onPress={() => router.back()} style={styles.back}>
      <ChevronLeft size={16} color={theme.ink} strokeWidth={1.6} /><Text style={{ fontSize: 15 }} numberOfLines={1}>{entry.title}</Text>
    </Pressable>
    <Text accessibilityRole="header" variant="title" style={{ marginTop: 8 }}>Recorded data</Text>
    <Text muted style={{ marginTop: 4, fontSize: 13 }}>Every second, as the sensors sent it. Gaps stay gaps.</Text>
    <FormError message={error} />
    {notice ? <Text variant="small" accent style={{ marginTop: 6 }}>{notice}</Text> : null}

    <SectionLabel style={styles.section} right={<Text muted style={{ fontSize: 12 }}>tick to show below</Text>}>Channels</SectionLabel>
    <View style={[styles.box, { borderColor: theme.border, backgroundColor: theme.surface }]}>
      {available.map((channel, index) => {
        const on = selected.includes(channel);
        const count = streams?.channels[channel]?.filter((v) => v !== null).length ?? 0;
        const color = colors[selected.indexOf(channel)] ?? theme.forest;
        const source = channel === "distance" || (channel === "speed" && !devices.speed) ? "GPS" : devices[channel] ?? "sensor";
        const blocked = !on && selected.length >= MAX_TICKED;
        return <Pressable key={channel} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: blocked }} onPress={() => tick(channel)}
          style={[styles.channel, index > 0 && { borderTopWidth: 1, borderTopColor: theme.divider }, blocked && { opacity: 0.55 }]}>
          <View style={[styles.check, { borderColor: on ? color : theme.control, backgroundColor: on ? color : "transparent" }]}>{on ? <Check size={13} color={theme.onAccent} strokeWidth={2.4} /> : null}</View>
          <View style={{ flex: 1 }}><Text style={styles.channelName}>{STREAM_LABELS[channel].label}</Text>
            <Text muted style={styles.channelDetail}>1 Hz · {count.toLocaleString("en-GB")} · {source}</Text></View>
        </Pressable>;
      })}
      {streams?.channels.latitude ? <View style={[styles.channel, { borderTopWidth: 1, borderTopColor: theme.divider }]}>
        <View style={[styles.check, { borderColor: theme.divider }]} />
        <View style={{ flex: 1 }}><Text style={styles.channelName}>Position</Text>
          <Text muted style={styles.channelDetail}>1 Hz · {streams.channels.latitude.filter((v) => v !== null).length.toLocaleString("en-GB")} · GPS</Text></View>
      </View> : null}
      <View style={[styles.channel, { borderTopWidth: 1, borderTopColor: theme.divider }]}>
        <View style={[styles.check, { borderColor: theme.divider }]} />
        <View style={{ flex: 1 }}><Text style={styles.channelName}>Laps & events</Text>
          <Text muted style={styles.channelDetail}>{laps} lap{laps === 1 ? "" : "s"} · {pauses} pause{pauses === 1 ? "" : "s"}</Text></View>
      </View>
      {!available.length ? <Text muted style={{ padding: 14 }}>Nothing was recorded per second for this session — only its totals.</Text> : null}
    </View>

    {streams && selected.length ? <>
      <SectionLabel style={styles.section} right={<Text muted style={{ fontSize: 12 }}>drag on the chart</Text>}>Selection</SectionLabel>
      <View onLayout={(event) => setWidth(Math.max(100, event.nativeEvent.layout.width))}
        onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true}
        onResponderGrant={(event) => { const s = toSecond(event.nativeEvent.locationX); setDragFrom(s); setRange(null); setCompare(false); }}
        onResponderMove={(event) => { if (dragFrom === null) return; const s = toSecond(event.nativeEvent.locationX); if (Math.abs(s - dragFrom) >= 1) setRange([Math.min(dragFrom, s), Math.max(dragFrom, s)]); }}
        onResponderRelease={() => setDragFrom(null)} onResponderTerminationRequest={() => false}
        accessible accessibilityRole="adjustable" accessibilityLabel={`Charts of ${selected.map((c) => STREAM_LABELS[c].label.toLowerCase()).join(", ")}. Selected ${clockSeconds(sel[0])} to ${clockSeconds(sel[1])}.`}>
        <Svg width="100%" height={lanes.length * LANE + 4} viewBox={`0 0 ${width} ${lanes.length * LANE + 4}`}>
          {range ? <Rect x={(range[0] / seconds) * width} y={0} width={Math.max(2, ((range[1] - range[0]) / seconds) * width)} height={lanes.length * LANE} fill={theme.forest} opacity={0.1} /> : null}
          {lanes.map((lane, i) => <React.Fragment key={lane.channel}>
            <Line x1={0} y1={(i + 1) * LANE} x2={width} y2={(i + 1) * LANE} stroke={theme.divider} />
            {lane.paths.map((path, j) => <Polyline key={j} points={path.split(" ").map((p) => { const [x, y] = p.split(","); return `${x},${Number(y) + i * LANE}`; }).join(" ")} fill="none" stroke={colors[i]} strokeWidth={1.6} />)}
          </React.Fragment>)}
        </Svg>
        <View style={styles.axis}><Text muted style={styles.axisText}>0:00</Text><Text muted style={styles.axisText}>{clockSeconds(seconds / 2)}</Text><Text muted style={styles.axisText}>{clockSeconds(seconds)}</Text></View>
      </View>
      <Card style={{ marginTop: 10 }}>
        <Text style={{ fontFamily: tokens.font.semibold }}>{clockSeconds(sel[0])}–{clockSeconds(sel[1])} · {formatLength(length)}</Text>
        <Text style={styles.mono}>{averages(sel)}</Text>
        {compare && range ? <Text muted style={styles.mono}>{clockSeconds(before[0])}–{clockSeconds(before[1])}: {averages(before)}</Text> : null}
        <View style={styles.cardActions}>
          <ActionButton label="Save as moment" onPress={saveMoment} disabled={!runtime?.sessionFolders || !range} />
          <ActionButton label={`Compare with ${clockSeconds(before[0])}–${clockSeconds(before[1])}`} kind="ghost" disabled={!range || before[1] - before[0] < 1} onPress={() => setCompare((on) => !on)} />
        </View>
        {saved.length ? <Text muted variant="small">{saved.length} saved moment{saved.length === 1 ? "" : "s"}: {saved.slice(-3).map((m) => m.label).join(", ")}</Text> : null}
      </Card>

      <SectionLabel style={styles.section} right={<Text muted style={{ fontSize: 12 }}>{clockSeconds(sel[0])} onward</Text>}>Second by second</SectionLabel>
      <View style={[styles.table, { borderColor: theme.border, backgroundColor: theme.surface }]}>
        <View style={[styles.tableRow, { borderBottomWidth: 1, borderBottomColor: theme.divider }]}>
          <Text muted style={[styles.cell, styles.timeCell]}>Time</Text>
          {columns.map((c) => <Text key={c} muted style={styles.cell}>{STREAM_LABELS[c].unit}</Text>)}
        </View>
        <FlatList data={rowIndexes(rows)} keyExtractor={(i) => String(i)} nestedScrollEnabled style={{ height: Math.min(320, Math.max(ROW, rows * ROW)) }}
          getItemLayout={(_, index) => ({ length: ROW, offset: ROW * index, index })} initialNumToRender={16} windowSize={7} maxToRenderPerBatch={40}
          renderItem={({ item }) => {
            const s = sel[0] + item;
            return <View style={styles.tableRow}>
              <Text style={[styles.cell, styles.timeCell, !streams.active[s] && { color: theme.inkMid }]}>{clockSeconds(s)}</Text>
              {columns.map((c) => { const v = streams.channels[c]?.[s] ?? null; return <Text key={c} style={styles.cell}>{v === null ? "—" : v.toFixed(c === "speed" || c === "distance" ? 1 : 0)}</Text>; })}
            </View>;
          }} />
      </View>
      <Text muted variant="small" style={{ marginTop: 6 }}>
        — = no sample received{gapsInRange.length ? ` (${gapsInRange.map((g) => `${STREAM_LABELS[g.channel].label.toLowerCase()} dropout, ${g.seconds} s`).slice(0, 3).join("; ")})` : ""}. Not filled in.{pauses ? " Grey times are paused." : ""}
      </Text>
    </> : null}

    <SectionLabel style={styles.section}>Files on this phone</SectionLabel>
    {folder ? <View style={[styles.box, { borderColor: theme.border, backgroundColor: theme.surface }]}>
      {folder.files.map((file, index) => <View key={file.name} style={[styles.channel, index > 0 && { borderTopWidth: 1, borderTopColor: theme.divider }]}>
        <View style={{ flex: 1 }}><Text style={[styles.channelName, { fontFamily: tokens.font.mono, fontSize: 13 }]}>{file.name}</Text>
          <Text muted style={styles.channelDetail}>{file.role} · {formatBytes(file.bytes)}</Text></View>
      </View>)}
      <Text muted variant="small" style={{ padding: 14, paddingTop: 0 }}>Folder: TrainingNotes/sessions/{folder.folder}</Text>
    </View> : runtime?.sessionFolders ? <Loading /> : <Text muted>Files are not kept for sample data.</Text>}
    {runtime?.sessionFolders ? <View style={styles.fileActions}>
      <ActionButton label="Save to Files" onPress={saveToFiles} style={{ flex: 1 }} />
      <ActionButton label="Export…" kind="primary" onPress={() => setExportOpen(true)} style={{ flex: 1 }} />
    </View> : null}

    <Modal visible={exportOpen} transparent animationType="fade" onRequestClose={() => setExportOpen(false)}>
      <Pressable style={styles.scrim} onPress={() => setExportOpen(false)} accessibilityLabel="Close">
        <View style={[styles.sheet, { backgroundColor: theme.surface }]}>
          <SectionLabel>Export as</SectionLabel>
          {(Object.keys(EXPORT_FILES) as ExportFormat[]).map((format) => <ActionButton key={format} label={EXPORT_FILES[format].label} onPress={() => exportAs(format)} />)}
          <ActionButton label="Cancel" kind="ghost" onPress={() => setExportOpen(false)} />
        </View>
      </Pressable>
    </Modal>
  </Screen>;
}

function rowIndexes(count: number): number[] {
  return Array.from({ length: count }, (_, i) => i);
}
function formatLength(seconds: number): string {
  if (seconds >= 3600) return `${Math.floor(seconds / 3600)} h ${Math.round((seconds % 3600) / 60)} min`;
  if (seconds >= 60) return `${Math.round(seconds / 60)} min`;
  return `${seconds} s`;
}
/** First device that sent a value for each channel. */
function deviceFor(packets: readonly SensorPacket[]): Partial<Record<StreamChannel, string>> {
  const out: Partial<Record<StreamChannel, string>> = {};
  const keys: [keyof SensorPacket["readings"], StreamChannel][] = [["heartRateBpm", "heart_rate"], ["powerWatts", "power"], ["cadenceRpm", "cadence"], ["speedMetersPerSecond", "speed"]];
  for (const packet of packets) for (const [key, channel] of keys) if (!out[channel] && typeof packet.readings[key] === "number") out[channel] = packet.deviceName;
  return out;
}

const styles = StyleSheet.create({
  back: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 },
  section: { marginTop: 22 },
  box: { borderWidth: 1, borderRadius: 12, overflow: "hidden" },
  channel: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 14, paddingVertical: 8 },
  check: { width: 20, height: 20, borderRadius: 5, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  channelName: { fontSize: 14, fontFamily: tokens.font.medium },
  channelDetail: { fontSize: 12, marginTop: 2 },
  axis: { flexDirection: "row", justifyContent: "space-between", marginTop: 2 },
  axisText: { fontSize: 10 },
  mono: { fontFamily: tokens.font.mono, fontSize: 12.5, marginTop: 6 },
  cardActions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
  table: { borderWidth: 1, borderRadius: 12, overflow: "hidden" },
  tableRow: { flexDirection: "row", height: ROW, alignItems: "center", paddingHorizontal: 12 },
  cell: { flex: 1, fontFamily: tokens.font.mono, fontSize: 12.5, textAlign: "right" },
  timeCell: { flex: 1.3, textAlign: "left" },
  fileActions: { flexDirection: "row", gap: 8, marginTop: 12 },
  scrim: { flex: 1, backgroundColor: "rgba(30,34,31,0.35)", justifyContent: "flex-end" },
  sheet: { padding: 16, paddingBottom: 32, borderTopLeftRadius: 16, borderTopRightRadius: 16, gap: 8 },
});
