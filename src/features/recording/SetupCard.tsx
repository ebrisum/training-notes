import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Bike, Footprints } from 'lucide-react-native';
import type { RouteSport } from '../../contracts/sessionStudio';
import { Text, tokens, useTheme } from '../../design-system';
export function SetupCard({ title, children }: { title: string; children: React.ReactNode }) { const theme = useTheme(); return <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}><Text accessibilityRole="header" variant="heading">{title}</Text>{children}</View>; }
export function ActivityTiles({ value, onChange, disabled }: { value: RouteSport; onChange: (sport: RouteSport) => void; disabled: boolean }) {
  const theme = useTheme();
  return <View style={styles.tiles}>{([{ id: 'run', label: 'Running', icon: Footprints }, { id: 'bike', label: 'Cycling', icon: Bike }] as const).map(item => <Pressable key={item.id} accessibilityRole="radio" accessibilityLabel={item.label} accessibilityState={{ selected: value === item.id, disabled }} disabled={disabled} onPress={() => onChange(item.id)} style={({ pressed }) => [styles.tile, { backgroundColor: value === item.id ? theme.forest : theme.paper, borderColor: value === item.id ? theme.forest : theme.border, opacity: disabled ? tokens.opacity.disabled : pressed ? tokens.opacity.pressed : 1 }]}><item.icon accessible={false} color={value === item.id ? theme.onAccent : theme.forest} size={tokens.size.title} strokeWidth={tokens.layout.stroke} /><Text style={{ color: value === item.id ? theme.onAccent : theme.forest }}>{item.label}</Text></Pressable>)}</View>;
}
const styles = StyleSheet.create({ card: { borderWidth: tokens.layout.border, borderRadius: tokens.radius.panel, padding: tokens.space.lg, gap: tokens.space.md }, tiles: { flexDirection: 'row', gap: tokens.space.md }, tile: { flex: 1, minHeight: tokens.layout.setupTileHeight, borderRadius: tokens.radius.panel, borderWidth: tokens.layout.border, alignItems: 'center', justifyContent: 'center', gap: tokens.space.sm, padding: tokens.space.md } });
