import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text, tokens, useTheme } from '../../design-system';
export function SetupCard({ title, children }: { title: string; children: React.ReactNode }) { const theme = useTheme(); return <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}><Text accessibilityRole="header" variant="heading">{title}</Text>{children}</View>; }
const styles = StyleSheet.create({ card: { borderWidth: tokens.layout.border, borderRadius: tokens.radius.panel, padding: tokens.space.lg, gap: tokens.space.md }, tiles: { flexDirection: 'row', gap: tokens.space.md }, tile: { flex: 1, minHeight: tokens.layout.setupTileHeight, borderRadius: tokens.radius.panel, borderWidth: tokens.layout.border, alignItems: 'center', justifyContent: 'center', gap: tokens.space.sm, padding: tokens.space.md } });
