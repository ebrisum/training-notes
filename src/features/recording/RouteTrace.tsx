import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Polyline } from 'react-native-svg';
import { Text, tokens, useTheme } from '../../design-system';
import { routeTrace } from './routeTraceGeometry';
import type { TracePoint } from './routeTraceGeometry';
export function RouteTrace({ points }: { points: readonly TracePoint[] }) {
  const theme = useTheme();
  const trace = useMemo(() => routeTrace(points, tokens.layout.recordingTraceWidth, tokens.layout.recordingTraceHeight, tokens.space.lg), [points]);
  return <View style={styles.container}>
    <Text variant="caption" muted>ROUTE · OFFLINE TRACE</Text>
    {trace.last ? <Svg accessibilityLabel="Recorded GPS route trace, without map tiles" accessibilityRole="image" width="100%" height={tokens.layout.recordingTraceHeight} viewBox={`0 0 ${tokens.layout.recordingTraceWidth} ${tokens.layout.recordingTraceHeight}`}>
      {trace.paths.map((path, index) => <Polyline key={index} points={path} stroke={theme.forest} strokeWidth={tokens.layout.stroke} fill="none" />)}
      <Circle cx={trace.last.x} cy={trace.last.y} r={tokens.space.xs} fill={theme.forest} />
    </Svg> : <Text variant="small" muted>Waiting for a GPS fix. The route appears as points arrive.</Text>}
    <Text variant="small" muted>No map tiles are downloaded. Paused segments remain separate.</Text>
  </View>;
}
const styles = StyleSheet.create({ container: { gap: tokens.space.sm } });

