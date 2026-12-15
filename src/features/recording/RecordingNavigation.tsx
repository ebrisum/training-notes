import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { BookOpen, CalendarDays, LayoutDashboard, Plus, Settings } from 'lucide-react-native';
import { Text, tokens, useTheme } from '../../design-system';
export type RecordingDestination = 'journal' | 'dashboards' | 'record' | 'calendar' | 'settings';
const destinations = [{ id: 'journal', label: 'Journal', icon: BookOpen }, { id: 'dashboards', label: 'Dashboard', icon: LayoutDashboard }, { id: 'record', label: 'Record', icon: null }, { id: 'calendar', label: 'Calendar', icon: CalendarDays }, { id: 'settings', label: 'Settings', icon: Settings }] as const;
const NAV_HEIGHT = 84;
const RECORD_SIZE = 52;
/** Flat bottom bar from docs/core-screens: ink + semibold for the active tab, a 52 px accent circle (no label) for Record. */
export function RecordingNavigation({ active, onNavigate, onLongPress, disabledRecord = false, bottomInset = 0, leftInset = 0, rightInset = 0 }: { active: RecordingDestination; onNavigate: (destination: RecordingDestination) => void; onLongPress?: (destination: RecordingDestination) => void; disabledRecord?: boolean; bottomInset?: number; leftInset?: number; rightInset?: number }) {
  const theme = useTheme();
  return <View style={[styles.bar, { backgroundColor: theme.paper, borderColor: theme.border, paddingBottom: bottomInset, paddingLeft: leftInset, paddingRight: rightInset }]}>
    {destinations.map(item => {
      if (item.icon === null) {
        return <View key={item.id} style={styles.slot}>
          <Pressable accessibilityRole="button" accessibilityLabel="Record" accessibilityState={{ disabled: disabledRecord }} disabled={disabledRecord} onPress={() => onNavigate('record')} onLongPress={() => onLongPress?.('record')} hitSlop={6} style={({ pressed }) => [styles.record, { backgroundColor: disabledRecord ? theme.disabledSurface : theme.forest, opacity: pressed ? tokens.opacity.pressed : 1 }]}>
            <Plus accessible={false} color={disabledRecord ? theme.disabledText : theme.onAccent} size={26} strokeWidth={2} />
          </Pressable>
        </View>;
      }
      const selected = active === item.id;
      const color = selected ? theme.ink : theme.inkMid;
      return <Pressable key={item.id} accessibilityRole="tab" accessibilityLabel={item.label} accessibilityState={{ selected }} onPress={() => onNavigate(item.id)} onLongPress={() => onLongPress?.(item.id)} style={({ pressed }) => [styles.slot, { opacity: pressed ? tokens.opacity.pressed : 1 }]}>
        <item.icon accessible={false} color={color} size={tokens.layout.icon} strokeWidth={tokens.layout.stroke} />
        <Text numberOfLines={1} style={{ color, fontSize: 11, fontFamily: selected ? tokens.font.semibold : tokens.font.body }}>{item.label}</Text>
      </Pressable>;
    })}
  </View>;
}
const styles = StyleSheet.create({ bar: { flexDirection: 'row', alignItems: 'center', minHeight: NAV_HEIGHT, borderTopWidth: tokens.layout.border }, slot: { flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 4 }, record: { width: RECORD_SIZE, height: RECORD_SIZE, borderRadius: RECORD_SIZE / 2, alignItems: 'center', justifyContent: 'center', marginTop: -4 } });
