import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { router } from "expo-router";
import type { JournalEntry } from "../../contracts";
import { formatEntryDay, formatEntrySummary } from "../../domain";
import { Text, tokens, useTheme } from "../../design-system";
export function EntryRow({ entry }: { entry: JournalEntry }) {
  const theme = useTheme();
  const date = formatEntryDay(entry);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${entry.title}, ${entry.localDate}, ${formatEntrySummary(entry)}`}
      onPress={() =>
        router.push({ pathname: "/entry/[id]", params: { id: entry.id } })
      }
      style={({ pressed }) => [
        styles.row,
        {
          borderColor: theme.border,
          opacity: pressed ? tokens.opacity.pressed : 1,
        },
      ]}
    >
      <View style={styles.date}>
        <Text variant="caption" muted>
          {date.weekday}
        </Text>
        <Text variant="heading">{date.day}</Text>
      </View>
      <View style={styles.body}>
        <Text accent>{entry.title}</Text>
        <Text variant="small" muted>
          {formatEntrySummary(entry)}
        </Text>
        <Text variant="small" numberOfLines={2}>
          {entry.notes}
        </Text>
      </View>
    </Pressable>
  );
}
const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    gap: tokens.space.lg,
    paddingVertical: tokens.space.lg,
    borderTopWidth: tokens.layout.border,
    minHeight: tokens.layout.target,
  },
  date: { width: tokens.layout.dateColumn, gap: tokens.space.xs },
  body: { flex: 1, gap: tokens.space.xs },
});
