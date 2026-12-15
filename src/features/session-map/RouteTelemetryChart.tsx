import React, { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Circle, Line, Polyline, Text as SvgText } from "react-native-svg";
import { Text, tokens, useTheme } from "../../design-system";
import { projectSessionTelemetry, sessionMapDuration, sessionMapIndexAtTime } from "../../domain/sessionMap";
import type { SessionMapRoute, SessionTelemetryMetric } from "../../domain/sessionMap";

const width = tokens.layout.recordingTraceWidth;
const height = tokens.layout.recordingTraceHeight;
const padding = tokens.space.xl;

export function RouteTelemetryChart({ route, selected, onSelect, metric }: { route: SessionMapRoute; selected: number; onSelect: (index: number) => void; metric: SessionTelemetryMetric }) {
  const theme = useTheme(); const [measured, setMeasured] = useState<number>(width);
  const plot = useMemo(() => projectSessionTelemetry(route, metric, width, height, padding), [route, metric]);
  const cursor = plot.points[selected];
  function select(x: number) { onSelect(sessionMapIndexAtTime(route, (x * width / measured - padding) / (width - 2 * padding))); }
  return <View style={styles.container}>
    <View onLayout={event => setMeasured(event.nativeEvent.layout.width)} style={styles.chart} onStartShouldSetResponder={() => true} onResponderGrant={event => select(event.nativeEvent.locationX)} onResponderMove={event => select(event.nativeEvent.locationX)} accessible accessibilityRole="adjustable" accessibilityLabel={`${metric === "speed" ? "GPS speed" : "Sampled distance"} chart. Swipe or use the previous and next point controls.`} accessibilityValue={{ min: 1, max: route.points.length, now: selected + 1 }} accessibilityActions={[{ name: "increment", label: "Next GPS point" }, { name: "decrement", label: "Previous GPS point" }]} onAccessibilityAction={event => onSelect(Math.max(0, Math.min(route.points.length - 1, selected + (event.nativeEvent.actionName === "increment" ? 1 : -1))))}>
      <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
        <Line x1={padding} x2={width - padding} y1={height - padding} y2={height - padding} stroke={theme.border} strokeWidth={tokens.layout.border} />
        <Line x1={padding} x2={width - padding} y1={padding} y2={padding} stroke={theme.border} strokeWidth={tokens.layout.border} />
        <SvgText x={padding} y={padding - tokens.space.sm} fill={theme.secondaryText} fontSize={tokens.size.caption}>{plot.max.toFixed(1)} {plot.unit}</SvgText>
        <SvgText x={padding} y={height - tokens.space.xs} fill={theme.secondaryText} fontSize={tokens.size.caption}>0</SvgText>
        <SvgText x={width - padding} y={height - tokens.space.xs} textAnchor="end" fill={theme.secondaryText} fontSize={tokens.size.caption}>{sessionMapDuration(route.elapsedSeconds)}</SvgText>
        {plot.paths.map((path, index) => <Polyline key={index} points={path} fill="none" stroke={theme.forest} strokeWidth={tokens.layout.stroke} />)}
        {cursor ? <Line x1={cursor.x} x2={cursor.x} y1={padding} y2={height - padding} stroke={theme.secondaryText} strokeWidth={tokens.layout.border} /> : null}
        {cursor?.y != null ? <Circle cx={cursor.x} cy={cursor.y} r={tokens.space.xs} fill={theme.forest} /> : null}
      </Svg>
    </View>
    <Text variant="small" accessibilityLiveRegion="polite">{metric === "speed" ? "GPS speed" : "Sampled distance"} · {cursor?.value == null ? "Unavailable at this point" : `${cursor.value.toFixed(2)} ${plot.unit}`}</Text>
    <Text variant="small" muted>Elapsed time axis · Drag the chart to select the same original point on the map. Pauses and GPS outages remain gaps.</Text>
  </View>;
}
const styles = StyleSheet.create({ container: { gap: tokens.space.sm }, chart: { minHeight: tokens.layout.target } });
