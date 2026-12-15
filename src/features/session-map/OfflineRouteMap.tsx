import React, { useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Circle, G, Polyline, Rect, Text as SvgText } from "react-native-svg";
import { Button, Text, tokens, useTheme } from "../../design-system";
import { projectSessionMapLayers, SESSION_MAP_FIT, sessionMapViewport } from "../../domain/sessionMap";
import type { SessionMapRoute, SessionMapViewport } from "../../domain/sessionMap";

const width = tokens.layout.recordingTraceWidth;
export function OfflineRouteMap({ route, plannedRoute, expanded = false, selected, onSelect }: { route: SessionMapRoute; plannedRoute?: SessionMapRoute | undefined; expanded?: boolean; selected: number; onSelect: (index: number) => void }) {
  const height = tokens.layout.recordingTraceHeight * (expanded ? 3 : 2);
  const theme = useTheme();
  const layers = useMemo(() => projectSessionMapLayers(route, plannedRoute, width, height, tokens.space.xl), [route, plannedRoute, height]);
  const projection = layers.actual;
  const endpoints = projection.points.length ? projection.points : layers.planned.points;
  const [view, setView] = useState(SESSION_MAP_FIT);
  const [measured, setMeasured] = useState<number>(width);
  const start = useRef<{ x: number; y: number; view: SessionMapViewport } | null>(null);
  const cursor = projection.points[selected];
  function move(x: number, y: number) { setView(value => sessionMapViewport(value, value.zoom, value.x + x, value.y + y, width, height)); }
  return <View style={styles.container}>
    <Text variant="caption" muted>OFFLINE ROUTE · NO STREET TILES</Text>
    <View onLayout={event => setMeasured(event.nativeEvent.layout.width)} onStartShouldSetResponder={() => true} onResponderTerminationRequest={() => false}
      onResponderGrant={event => { start.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY, view }; }}
      onResponderMove={event => { const from = start.current; if (from) setView(sessionMapViewport(from.view, from.view.zoom, from.view.x + (event.nativeEvent.pageX - from.x) * width / measured, from.view.y + (event.nativeEvent.pageY - from.y) * width / measured, width, height)); }}
      onResponderRelease={event => {
        const from = start.current; start.current = null;
        if (!from || Math.abs(event.nativeEvent.pageX - from.x) + Math.abs(event.nativeEvent.pageY - from.y) > tokens.layout.dashboardGestureSlop) return;
        const x = event.nativeEvent.locationX * width / measured, y = event.nativeEvent.locationY * width / measured;
        let nearest = 0, best = Infinity;
        for (const [index, point] of projection.points.entries()) {
          const distance = ((point.x - width / 2) * from.view.zoom + width / 2 + from.view.x - x) ** 2 + ((point.y - height / 2) * from.view.zoom + height / 2 + from.view.y - y) ** 2;
          if (distance < best) { best = distance; nearest = index; }
        }
        onSelect(nearest);
      }}
      style={[styles.viewport, { aspectRatio: width / height, backgroundColor: theme.surface, borderColor: theme.border }]} accessible accessibilityRole="image" accessibilityLabel={`Offline route with ${route.points.length} original GPS samples. Use the pan, zoom and timeline buttons to explore.`}>
      <Svg width="100%" height="100%" viewBox={`0 0 ${width} ${height}`}>
        <Rect width={width} height={height} fill={theme.surface} />
        <G transform={`translate(${width / 2 + view.x},${height / 2 + view.y}) scale(${view.zoom}) translate(${-width / 2},${-height / 2})`}>
          {layers.planned.paths.map((path, index) => <Polyline key={`planned-${index}`} points={path} stroke={theme.secondaryText} strokeWidth={tokens.layout.stroke / view.zoom} strokeDasharray={[tokens.space.xs / view.zoom, tokens.space.xs / view.zoom]} fill="none" />)}
          {projection.paths.map((path, index) => <Polyline key={index} points={path} stroke={theme.forest} strokeWidth={tokens.layout.stroke / view.zoom} fill="none" />)}
          {endpoints[0] ? <Circle cx={endpoints[0].x} cy={endpoints[0].y} r={tokens.space.xs / view.zoom} stroke={theme.forest} strokeWidth={tokens.layout.border / view.zoom} fill={theme.surface} /> : null}
          {endpoints.at(-1) ? <Rect x={endpoints.at(-1)!.x - tokens.space.xs / view.zoom} y={endpoints.at(-1)!.y - tokens.space.xs / view.zoom} width={tokens.space.sm / view.zoom} height={tokens.space.sm / view.zoom} fill={theme.forest} /> : null}
          {endpoints[0] ? <SvgText x={endpoints[0].x} y={endpoints[0].y - tokens.space.md / view.zoom} fontSize={tokens.size.caption / view.zoom} fill={theme.ink}>S</SvgText> : null}
          {endpoints.at(-1) ? <SvgText x={endpoints.at(-1)!.x} y={endpoints.at(-1)!.y + tokens.space.lg / view.zoom} fontSize={tokens.size.caption / view.zoom} fill={theme.ink}>F</SvgText> : null}
          {cursor ? <Circle cx={cursor.x} cy={cursor.y} r={tokens.space.sm / view.zoom} fill={theme.forest} stroke={theme.surface} strokeWidth={tokens.layout.stroke / view.zoom} /> : null}
        </G>
      </Svg>
    </View>
    <View style={styles.controls}><Button label="Zoom in" secondary onPress={() => setView(value => sessionMapViewport(value, value.zoom * 1.5, value.x, value.y, width, height))} /><Button label="Zoom out" secondary onPress={() => setView(value => sessionMapViewport(value, value.zoom / 1.5, value.x, value.y, width, height))} /><Button label="Fit route" secondary onPress={() => setView(SESSION_MAP_FIT)} /></View>
    <View style={styles.controls}><Button label="Pan left" secondary onPress={() => move(tokens.space.section, 0)} /><Button label="Pan right" secondary onPress={() => move(-tokens.space.section, 0)} /><Button label="Pan up" secondary onPress={() => move(0, tokens.space.section)} /><Button label="Pan down" secondary onPress={() => move(0, -tokens.space.section)} /></View>
    <Text variant="small" muted>{route.points.length ? "Drag to pan or tap the route to select an original GPS point. Gaps and paused segments stay separate." : "Planned geometry only. Drag to pan; no recording or telemetry is implied."}</Text>
    <Text variant="small" muted>S · Start · F · Finish · Solid route · Selected point{plannedRoute?.points.length ? " · Dashed planned route" : ""}</Text>
  </View>;
}
const styles = StyleSheet.create({ container: { gap: tokens.space.md }, viewport: { borderWidth: tokens.layout.border, overflow: "hidden", borderRadius: tokens.radius.button }, controls: { flexDirection: "row", flexWrap: "wrap", gap: tokens.space.sm } });
