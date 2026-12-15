import React, { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Circle, Polyline, Rect } from "react-native-svg";
import { useTheme } from "../../design-system";
import { projectSessionMapLayers, type SessionMapRoute } from "../../domain/sessionMap";

/** Static, offline route drawing fitted to its box (session summary map module). */
export function RouteThumbnail({ route, height = 168 }: { route: SessionMapRoute; height?: number }) {
  const theme = useTheme();
  const [width, setWidth] = useState(height < 80 ? 64 : 358);
  const layers = useMemo(() => route.points.length > 1 ? projectSessionMapLayers(route, undefined, width, height, height < 80 ? 5 : 18) : null, [route, width, height]);
  const start = layers?.actual.points[0];
  return <View style={[styles.box, { height, backgroundColor: theme.quiet }]} onLayout={(event) => setWidth(Math.max(60, event.nativeEvent.layout.width))}
    accessible accessibilityRole="image" accessibilityLabel={`Route map, ${route.points.length} GPS points`}>
    <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
      <Rect width={width} height={height} fill={theme.quiet} />
      {layers?.actual.paths.map((path, index) => <Polyline key={index} points={path} stroke={theme.forest} strokeWidth={height < 80 ? 2 : 4} strokeLinejoin="round" strokeLinecap="round" fill="none" />)}
      {start ? <Circle cx={start.x} cy={start.y} r={height < 80 ? 2 : 5} fill={theme.surface} stroke={theme.forest} strokeWidth={height < 80 ? 1.2 : 2.5} /> : null}
    </Svg>
  </View>;
}

const styles = StyleSheet.create({ box: { borderRadius: 12, overflow: "hidden" } });
