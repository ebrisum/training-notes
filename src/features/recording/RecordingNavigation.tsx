import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { BookOpen, CalendarDays, LayoutDashboard, Settings } from 'lucide-react-native';
import Svg, { Path } from 'react-native-svg';
import { RecordButton, Text, tokens, useTheme } from '../../design-system';
export type RecordingDestination = 'journal' | 'dashboards' | 'record' | 'calendar' | 'settings';
const destinations = [{ id: 'journal', label: 'Journal', icon: BookOpen }, { id: 'dashboards', label: 'Dashboard', icon: LayoutDashboard }, { id: 'record', label: 'Record', icon: null }, { id: 'calendar', label: 'Calendar', icon: CalendarDays }, { id: 'settings', label: 'Settings', icon: Settings }] as const;
export function RecordingNavigation({ active, onNavigate, onLongPress, disabledRecord = false, bottomInset = 0, leftInset = 0, rightInset = 0 }: { active: RecordingDestination; onNavigate: (destination: RecordingDestination) => void; onLongPress?: (destination: RecordingDestination) => void; disabledRecord?: boolean; bottomInset?: number; leftInset?: number; rightInset?: number }) {
  const theme = useTheme();
  return <View style={[styles.bar, { backgroundColor: theme.paper, paddingBottom: bottomInset, paddingLeft: leftInset, paddingRight: rightInset }]}>
    <View pointerEvents="none" style={[styles.base, { backgroundColor: theme.surface, borderColor: theme.border }]} />
    <View style={styles.row}>{destinations.map(item => item.id === 'record' ? <View key={item.id} style={styles.recordSlot}>
      <View pointerEvents="none" style={styles.curve}><Svg width={tokens.layout.recordCurveWidth} height={tokens.layout.recordCurveHeight} viewBox="0 0 112 32"><Path d="M0 31 C24 31 24 1 56 1 C88 1 88 31 112 31 L112 32 H0 Z" fill={theme.surface} /><Path d="M0 31 C24 31 24 1 56 1 C88 1 88 31 112 31" fill="none" stroke={theme.border} strokeWidth={tokens.layout.border} /></Svg></View>
      <View style={styles.recordAction}><RecordButton variant="raised" disabled={disabledRecord} onPress={() => onNavigate('record')} /></View>
    </View> : <Pressable key={item.id} accessibilityRole="tab" accessibilityLabel={item.label} accessibilityState={{ selected: active === item.id }} onPress={() => onNavigate(item.id)} onLongPress={() => onLongPress?.(item.id)} style={({ pressed }) => [styles.tab, { opacity: pressed ? tokens.opacity.pressed : 1 }]}>
      <item.icon accessible={false} color={active === item.id ? theme.forest : theme.secondaryText} size={tokens.layout.icon} strokeWidth={tokens.layout.stroke} /><Text variant="caption" numberOfLines={1} adjustsFontSizeToFit style={{ color: active === item.id ? theme.forest : theme.secondaryText }}>{item.label}</Text>
    </Pressable>)}</View>
  </View>;
}
const styles = StyleSheet.create({ bar: { paddingTop: tokens.layout.recordRaise, overflow: 'visible' }, base: { position: 'absolute', top: tokens.layout.recordRaise, bottom: 0, left: 0, right: 0, borderTopWidth: tokens.layout.border }, row: { flexDirection: 'row', alignItems: 'flex-start', minHeight: tokens.layout.tabBar }, tab: { flex: 1, minHeight: tokens.layout.tabBar, paddingVertical: tokens.space.sm, alignItems: 'center', justifyContent: 'center', gap: tokens.space.xs }, recordSlot: { flex: 1, minHeight: tokens.layout.tabBar + tokens.layout.recordRaise, marginTop: -tokens.layout.recordRaise, overflow: 'visible' }, curve: { position: 'absolute', top: tokens.layout.recordRaise - tokens.layout.recordCurveHeight + tokens.layout.border, left: '50%', transform: [{ translateX: -tokens.layout.recordCurveWidth / 2 }] }, recordAction: { position: 'absolute', left: 0, right: 0, top: 0 } });

