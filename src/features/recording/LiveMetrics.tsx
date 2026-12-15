import React from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import type { SessionField } from '../../contracts/sessionStudio';
import { Text, tokens, useTheme } from '../../design-system';
import type { LiveMetricValue } from './liveMetricView';
export function LiveMetrics({ fields, values }: { fields: readonly SessionField[]; values: Record<SessionField, LiveMetricValue> }) {
  const theme = useTheme(); const { fontScale } = useWindowDimensions();
  return <View style={styles.grid}>{fields.map(field => {
    const metric = values[field]; const primary = field === 'elapsed' || field === 'power';
    return <View key={field} style={[styles.metric, (primary || fontScale > tokens.layout.largeTextScale) && styles.full, { borderColor: theme.border, backgroundColor: theme.surface }]}>
      <Text variant="caption" muted>{metric.label}</Text>
      <Text accessibilityLabel={`${metric.label} ${metric.value} ${metric.unit}`} style={[field === 'power' ? styles.power : field === 'elapsed' ? styles.elapsed : styles.value, { color: theme.forest }]}>{metric.value}</Text>
      <Text variant="caption" muted>{metric.unit}{metric.detail ? ` · ${metric.detail}` : ''}</Text>
    </View>;
  })}</View>;
}
const styles = StyleSheet.create({ grid: { flexDirection: 'row', flexWrap: 'wrap', gap: tokens.space.md }, metric: { flexGrow: 1, flexBasis: '28%', minWidth: tokens.layout.target * 2, alignItems: 'center', padding: tokens.space.lg, borderWidth: tokens.layout.border, borderRadius: tokens.radius.panel }, full: { flexBasis: '100%' }, power: { fontSize: tokens.size.livePower }, elapsed: { fontSize: tokens.size.liveElapsed }, value: { fontSize: tokens.size.title } });
