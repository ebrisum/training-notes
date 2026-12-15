import React, { useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Svg, { Circle, G, Polyline, Rect } from "react-native-svg";
import { Navigation } from "lucide-react-native";
import { projectSessionMapLayers } from "../../domain/sessionMap";
import type { SessionMapRoute } from "../../domain/sessionMap";
import { useTheme } from "../../design-system";

const FOLLOW_ZOOM = 2.5;

/**
 * Live map module for recording (SPEC §3): accent track, start marker, current position with halo and a
 * re-centre button. Offline drawing from the recorded GPS points; dragging pans and stops following.
 */
export function LiveRouteMap({ route, plannedRoute, children }: { route: SessionMapRoute; plannedRoute?: SessionMapRoute | undefined; children?: React.ReactNode }) {
  const theme = useTheme();
  const [size, setSize] = useState({ width: 390, height: 352 });
  const [follow, setFollow] = useState(true);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; pan: { x: number; y: number } } | null>(null);
  const layers = useMemo(() => projectSessionMapLayers(route, plannedRoute, size.width, size.height, 32), [route, plannedRoute, size]);
  const points = layers.actual.points;
  const current = points.at(-1);
  const start = points[0];
  const zoom = follow && current ? FOLLOW_ZOOM : 1;
  const offset = follow && current ? { x: size.width / 2 - current.x * zoom, y: size.height / 2 - current.y * zoom } : pan;
  const transform = `translate(${offset.x},${offset.y}) scale(${zoom})`;
  return <View style={styles.fill} onLayout={(event) => setSize({ width: Math.max(1, event.nativeEvent.layout.width), height: Math.max(1, event.nativeEvent.layout.height) })}
    onStartShouldSetResponder={() => true} onResponderGrant={(event) => { drag.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY, pan: follow ? offset : pan }; }}
    onResponderMove={(event) => { const from = drag.current; if (!from) return; const dx = event.nativeEvent.pageX - from.x, dy = event.nativeEvent.pageY - from.y; if (Math.abs(dx) + Math.abs(dy) < 6) return; setFollow(false); setPan({ x: from.pan.x + dx, y: from.pan.y + dy }); }}
    onResponderRelease={() => { drag.current = null; }}
    accessible accessibilityRole="image" accessibilityLabel={route.points.length ? `Live route, ${route.points.length} GPS points` : "Waiting for the first GPS fix"}>
    <Svg width="100%" height="100%" viewBox={`0 0 ${size.width} ${size.height}`}>
      <Rect width={size.width} height={size.height} fill={theme.quiet} />
      <G transform={transform}>
        {layers.planned.paths.map((path, index) => <Polyline key={`p${index}`} points={path} stroke={theme.secondaryText} strokeWidth={3 / zoom} strokeDasharray={[6 / zoom, 6 / zoom]} fill="none" />)}
        {layers.actual.paths.map((path, index) => <Polyline key={`a${index}`} points={path} stroke={theme.forest} strokeWidth={5 / zoom} strokeLinecap="round" strokeLinejoin="round" fill="none" />)}
        {start ? <Circle cx={start.x} cy={start.y} r={6 / zoom} fill={theme.surface} stroke={theme.forest} strokeWidth={3 / zoom} /> : null}
        {current ? <><Circle cx={current.x} cy={current.y} r={14 / zoom} fill={theme.forest} opacity={0.18} /><Circle cx={current.x} cy={current.y} r={7 / zoom} fill={theme.forest} stroke={theme.surface} strokeWidth={2.5 / zoom} /></> : null}
      </G>
    </Svg>
    {children}
    <Pressable accessibilityRole="button" accessibilityLabel="Re-centre map" onPress={() => { setFollow(true); setPan({ x: 0, y: 0 }); }} style={[styles.recentre, { backgroundColor: theme.surface }]}>
      <Navigation accessible={false} size={18} color={follow ? theme.forest : theme.ink} strokeWidth={1.6} />
    </Pressable>
  </View>;
}

const styles = StyleSheet.create({
  fill: { flex: 1, overflow: "hidden" },
  recentre: { position: "absolute", right: 16, bottom: 16, width: 44, height: 44, borderRadius: 12, alignItems: "center", justifyContent: "center", opacity: 0.94 },
});
