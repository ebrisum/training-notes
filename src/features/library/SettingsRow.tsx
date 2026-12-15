import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import type { LucideIcon } from 'lucide-react-native';
import { Text, tokens, useTheme } from '../../design-system';
export function SettingsRow({ title, description, icon: Icon, value, onPress, disabled = false }: {
  title: string; description?: string; icon?: LucideIcon; value?: string; onPress?: () => void; disabled?: boolean;
}) {
  const theme = useTheme();
  const content = <>
    {Icon ? <Icon accessible={false} size={tokens.layout.icon} strokeWidth={tokens.layout.stroke} color={theme.secondaryText} /> : null}
    <View style={styles.body}><Text>{title}</Text>{description ? <Text variant="small" muted>{description}</Text> : null}</View>
    {value ? <Text variant="small" muted style={styles.value}>{value}</Text> : null}
    {onPress ? <ChevronRight accessible={false} size={tokens.layout.icon} strokeWidth={tokens.layout.stroke} color={theme.secondaryText} /> : null}
  </>;
  return onPress ? <Pressable accessibilityRole="button" accessibilityLabel={`${title}${description ? `, ${description}` : ''}`} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.row, { borderColor: theme.border, opacity: disabled ? tokens.opacity.disabled : pressed ? tokens.opacity.pressed : 1 }]}>{content}</Pressable> : <View style={[styles.row, { borderColor: theme.border }]}>{content}</View>;
}
const styles = StyleSheet.create({ row: { flexDirection: 'row', alignItems: 'center', gap: tokens.space.md, paddingVertical: tokens.space.lg, borderBottomWidth: tokens.layout.border, minHeight: tokens.layout.target + tokens.space.lg }, body: { flex: 1, gap: tokens.space.xs }, value: { flexShrink: 1, maxWidth: '40%' } });
