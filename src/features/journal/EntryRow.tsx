import React, { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { router } from "expo-router";
import { NotebookPen } from "lucide-react-native";
import type { JournalEntry } from "../../contracts";
import { formatEntryDay } from "../../domain";
import { journalRow, KEPT_EMPTY_TAG } from "../../domain/journalView";
import { Chip, Text, tokens, useTheme } from "../../design-system";
import { useApp } from "../../presentation";
import { readableError } from "../../presentation/dateFields";
import { EntryThumbnail } from "./EntryThumbnail";

const visibleTag = (tag: string) => tag !== KEPT_EMPTY_TAG && !/^rpe-\d+$/.test(tag);

/** One Journal row (SPEC §5): date column · title, meta, excerpt or chips · thumbnail. */
export function EntryRow({ entry }: { entry: JournalEntry }) {
  const theme = useTheme();
  const { state, refresh } = useApp();
  const runtime = state.status === "ready" && !state.runtime.synthetic ? state.runtime : undefined;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const date = formatEntryDay(entry);
  const row = journalRow(entry);
  const open = () => router.push({ pathname: "/entry/[id]", params: entry.kind === "note" ? { id: entry.id, edit: "1" } : { id: entry.id } });

  function act(work: () => Promise<unknown>) {
    if (busy || !runtime) return;
    setBusy(true); setError(null);
    void work().then(() => refresh()).catch((failure) => setError(readableError(failure))).finally(() => setBusy(false));
  }
  const edit = (patch: { tags?: readonly string[]; activity?: string; unlinkPlan?: boolean }) => act(async () => {
    if (!runtime?.commands.edit) throw new Error("Editing isn’t available here.");
    await runtime.commands.edit(entry.id, entry.revision, { title: entry.title, notes: entry.notes, tags: [...(patch.tags ?? entry.tags)],
      ...(patch.activity ? { activity: patch.activity } : {}), ...(patch.unlinkPlan ? { unlinkPlan: true } : {}) });
  });

  return (
    <View style={[styles.wrap, { borderTopColor: theme.divider }, row.kind === "empty" && { opacity: 0.75 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${entry.title}, ${entry.localDate}`} onPress={open}
        style={({ pressed }) => [styles.row, { opacity: pressed ? tokens.opacity.pressed : 1 }]}>
        <View style={styles.date}>
          <Text muted style={styles.weekday}>{date.weekday}</Text>
          <Text style={styles.day}>{date.day}</Text>
        </View>
        <View style={styles.body}>
          <View style={styles.titleLine}>
            {row.kind === "note" ? <NotebookPen size={14} color={theme.inkMid} strokeWidth={1.6} /> : null}
            <Text style={styles.title} numberOfLines={1}>{entry.title}</Text>
          </View>
          {row.kind !== "note" ? <Text muted style={styles.meta}>{row.meta}</Text> : null}
          {(row.kind === "note" || row.kind === "session") && row.excerpt ? <Text style={styles.excerpt} numberOfLines={2}>{row.excerpt}</Text> : null}
          {row.kind === "session" && row.matches && !row.excerpt ? <View style={styles.chips}><Chip label={row.matches} tone="soft" selected /></View> : null}
          {row.kind === "note" && row.tags.filter(visibleTag).length ? <View style={styles.chips}>{row.tags.filter(visibleTag).slice(0, 4).map((tag) => <Chip key={tag} label={tag} tone="soft" selected />)}</View> : null}
        </View>
        <EntryThumbnail entry={entry} />
      </Pressable>
      {runtime && row.kind === "empty" ? <View style={styles.actions}>
        <Chip label="Keep" onPress={() => edit({ tags: [...entry.tags, KEPT_EMPTY_TAG].slice(0, 20) })} />
        <Chip label="Discard" tone="warning" onPress={() => act(async () => { await runtime.commands.setArchived?.(entry.id, entry.revision, true); })} />
      </View> : null}
      {runtime && row.kind === "mismatch" ? <View style={styles.actions}>
        <Chip label={row.changeLabel} onPress={() => edit({ activity: row.plannedActivity })} />
        <Chip label="Unlink" onPress={() => edit({ unlinkPlan: true })} />
      </View> : null}
      {error ? <Text variant="small" style={{ color: theme.error, marginLeft: 58, marginBottom: 8 }}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderTopWidth: 1 },
  row: { flexDirection: "row", gap: 12, paddingVertical: 12, minHeight: 64, alignItems: "flex-start" },
  date: { width: 46 },
  weekday: { fontSize: 10.5, letterSpacing: 0.6, fontFamily: tokens.font.medium },
  day: { fontSize: 20, fontFamily: tokens.font.medium, fontVariant: ["tabular-nums"] },
  body: { flex: 1, gap: 2 },
  titleLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { fontSize: 15, fontFamily: tokens.font.semibold, flexShrink: 1 },
  meta: { fontSize: 12.5 },
  excerpt: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
  actions: { flexDirection: "row", gap: 8, marginLeft: 58, marginBottom: 12 },
});
