import React, { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Polyline } from "react-native-svg";
import type { JournalEntry } from "../../contracts";
import type { JournalFilesPort } from "../../contracts/sessionData";
import { buildSessionStreams, downsample, sessionWindow } from "../../domain/sessionStreams";
import { useTheme } from "../../design-system";
import { useApp } from "../../presentation";
import { RouteThumbnail, SessionMapReader } from "../session-map";
import type { SessionMapRoute } from "../../domain/sessionMap";

const W = 64, H = 44;
/** Loaded once per entry revision; rows scroll in and out of view often. */
const cache = new Map<string, { route?: SessionMapRoute; line?: string }>();

async function load(entry: JournalEntry, source: ConstructorParameters<typeof SessionMapReader>[0], files: JournalFilesPort | undefined) {
  const key = `${entry.id}:${entry.revision}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let value: { route?: SessionMapRoute; line?: string } = {};
  try {
    const route = new SessionMapReader(source).read(entry);
    if (route.points.length > 1) value = { route };
  } catch { /* no route */ }
  if (!value.route && entry.kind === "session" && entry.schemaVersion === 3 && entry.telemetry && files?.sensorPackets) {
    try {
      const { startMs, endMs } = sessionWindow(entry);
      const streams = buildSessionStreams({ startMs, endMs, packets: await files.sensorPackets(entry.id), timeline: entry.timeline });
      const series = streams.channels.power ?? streams.channels.heart_rate;
      if (series) {
        const values = downsample(series, 32);
        let min = Infinity, max = -Infinity;
        for (const v of values) if (v !== null) { min = Math.min(min, v); max = Math.max(max, v); }
        const span = max - min || 1;
        value = { line: values.flatMap((v, i) => v === null ? [] : [`${((i / (values.length - 1)) * (W - 8) + 4).toFixed(1)},${(H - 6 - ((v - min) / span) * (H - 12)).toFixed(1)}`]).join(" ") };
      }
    } catch { /* no line */ }
  }
  if (cache.size > 200) cache.clear();
  cache.set(key, value);
  return value;
}

/** Route outline for GPS sessions, power (or HR) line for indoor ones, nothing for notes. */
export function EntryThumbnail({ entry }: { entry: JournalEntry }) {
  const theme = useTheme();
  const { state } = useApp();
  const runtime = state.status === "ready" ? state.runtime : undefined;
  const [value, setValue] = useState(() => cache.get(`${entry.id}:${entry.revision}`) ?? null);
  useEffect(() => {
    if (!runtime || entry.kind !== "session") return;
    let active = true;
    void load(entry, runtime.sessionMapSource, runtime.journalFiles).then((loaded) => { if (active) setValue(loaded); });
    return () => { active = false; };
  }, [entry, runtime]);
  if (entry.kind !== "session" || !value || (!value.route && !value.line)) return null;
  return <View style={[styles.box, { backgroundColor: theme.quiet }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    {value.route ? <RouteThumbnail route={value.route} height={H} /> : <Svg width={W} height={H}><Polyline points={value.line} fill="none" stroke={theme.forest} strokeWidth={1.6} /></Svg>}
  </View>;
}

const styles = StyleSheet.create({ box: { width: W, height: H, borderRadius: 8, overflow: "hidden" } });
