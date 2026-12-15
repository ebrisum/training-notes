import React, { useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Line, Polyline, Rect, Text as SvgText } from "react-native-svg";
import { Chip, Text, tokens, useTheme } from "../../design-system";
import { clockSeconds } from "../../domain/sessionSummary";
import { downsample, STREAM_LABELS, type SessionStreams, type StreamChannel } from "../../domain/sessionStreams";

const CHART_HEIGHT = 150;
const BASE = 130;
const BUCKETS = 180;

/** Up to two channels at once, each on its own scale; tap and hold to read values. */
export function SessionChart({ streams, channels, shaded }: { streams: SessionStreams; channels: readonly StreamChannel[]; shaded: readonly (readonly [number, number])[] }) {
  const theme = useTheme();
  const [selected, setSelected] = useState<readonly StreamChannel[]>(() => channels.slice(0, 2));
  const [width, setWidth] = useState(358);
  const [cursor, setCursor] = useState<number | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const colors = [theme.forest, theme.series[1] ?? theme.inkMid];
  const lines = useMemo(() => selected.map((channel) => {
    const values = downsample(streams.channels[channel] ?? [], BUCKETS);
    let min = Infinity, max = -Infinity;
    for (const v of values) if (v !== null) { min = Math.min(min, v); max = Math.max(max, v); }
    const span = max - min || 1;
    const paths: string[] = []; let current: string[] = [];
    values.forEach((v, i) => {
      if (v === null) { if (current.length > 1) paths.push(current.join(" ")); current = []; return; }
      current.push(`${((i / Math.max(1, values.length - 1)) * width).toFixed(1)},${(BASE - 8 - ((v - min) / span) * (BASE - 24)).toFixed(1)}`);
    });
    if (current.length > 1) paths.push(current.join(" "));
    return { channel, values, paths };
  }), [selected, streams, width]);
  function toggle(channel: StreamChannel) {
    setSelected((current) => current.includes(channel) ? current.filter((c) => c !== channel) : [...current, channel].slice(-2));
  }
  const toIndex = (x: number) => Math.max(0, Math.min(BUCKETS - 1, Math.round((x / width) * (BUCKETS - 1))));
  const seconds = streams.seconds;
  const cursorSecond = cursor === null ? null : Math.round((cursor / Math.max(1, BUCKETS - 1)) * seconds);
  return <View>
    <View style={styles.chips}>{channels.map((channel) => <Chip key={channel} label={STREAM_LABELS[channel].label} selected={selected.includes(channel)} onPress={() => toggle(channel)} />)}</View>
    <View onLayout={(event) => setWidth(Math.max(100, event.nativeEvent.layout.width))}
      onStartShouldSetResponder={() => true}
      onResponderGrant={(event) => { const x = event.nativeEvent.locationX; hold.current = setTimeout(() => setCursor(toIndex(x)), 250); }}
      onResponderMove={(event) => { if (cursor !== null) setCursor(toIndex(event.nativeEvent.locationX)); }}
      onResponderRelease={() => { if (hold.current) clearTimeout(hold.current); setCursor(null); }}
      onResponderTerminate={() => { if (hold.current) clearTimeout(hold.current); setCursor(null); }}
      accessible accessibilityRole="image" accessibilityLabel={`Chart of ${selected.map((c) => STREAM_LABELS[c].label.toLowerCase()).join(" and ") || "no channel"} over ${clockSeconds(seconds)}`}>
      <Svg width="100%" height={CHART_HEIGHT} viewBox={`0 0 ${width} ${CHART_HEIGHT}`}>
        {shaded.map(([from, to], i) => <Rect key={i} x={(from / Math.max(1, seconds)) * width} y={0} width={Math.max(2, ((to - from) / Math.max(1, seconds)) * width)} height={BASE} fill={theme.warning} opacity={0.08} />)}
        <Line x1={0} y1={BASE} x2={width} y2={BASE} stroke={theme.border} />
        {lines.map((line, i) => line.paths.map((path, j) => <Polyline key={`${line.channel}${j}`} points={path} fill="none" stroke={colors[i]} strokeWidth={1.8} />))}
        {cursor !== null ? <Line x1={(cursor / (BUCKETS - 1)) * width} y1={0} x2={(cursor / (BUCKETS - 1)) * width} y2={BASE} stroke={theme.ink} strokeWidth={1} /> : null}
        <SvgText x={0} y={146} fontSize={10} fill={theme.inkMid}>0:00</SvgText>
        <SvgText x={width / 2 - 12} y={146} fontSize={10} fill={theme.inkMid}>{clockSeconds(seconds / 2)}</SvgText>
        <SvgText x={width - 30} y={146} fontSize={10} fill={theme.inkMid}>{clockSeconds(seconds)}</SvgText>
      </Svg>
    </View>
    {cursor !== null && cursorSecond !== null ? <Text variant="small" style={styles.readout}>
      {clockSeconds(cursorSecond)} · {lines.map((line) => { const v = line.values[cursor]; return `${STREAM_LABELS[line.channel].label} ${v === null || v === undefined ? "—" : `${v.toFixed(line.channel === "distance" || line.channel === "speed" ? 1 : 0)} ${STREAM_LABELS[line.channel].unit}`}`; }).join(" · ")}
    </Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: tokens.space.sm },
  readout: { marginTop: 4, fontVariant: ["tabular-nums"] },
});
