import React, { useMemo, useState } from "react";
import { SectionList, StyleSheet, View } from "react-native";
import { router } from "expo-router";
import { applyJournalFilter, groupEntriesByWeek, mostUsedSport, SPORT_NAMES, type JournalFilter } from "../../domain/journalView";
import { ActionButton, Chip, Input, Loading, Screen, ScreenTitle, Status, Text, tokens, useTheme } from "../../design-system";
import { useApp } from "../../presentation";
import { CreationDialog } from "./CreationDialog";
import { EntryRow } from "./EntryRow";

/** Journal (SPEC §5): weeks Mon–Sun with totals, search, filter chips. */
export function JournalScreen() {
  const theme = useTheme();
  const { state, reload, refresh } = useApp();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<JournalFilter>("all");
  const [creationVisible, setCreationVisible] = useState(false);
  const entries = state.status === "ready" ? state.entries : null;
  const today = new Date().toLocaleDateString("en-CA");
  const sport = useMemo(() => (entries ? mostUsedSport(entries) : null), [entries]);
  const sections = useMemo(() => entries
    ? groupEntriesByWeek(applyJournalFilter(entries, filter, query), today).map((week) => ({ key: week.key, title: week.title, totals: week.totals, data: week.entries }))
    : [], [entries, filter, query, today]);
  const writable = state.status === "ready" && !state.runtime.synthetic;
  const filters: { value: JournalFilter; label: string }[] = [
    { value: "all", label: "All" }, { value: "sessions", label: "Sessions" }, { value: "notes", label: "Notes" },
    ...(sport ? [{ value: sport, label: SPORT_NAMES[sport] }] : []),
  ];

  const header = <View style={styles.header}>
    <ScreenTitle right={<View style={styles.actions}>
      <ActionButton label="Note" disabled={!writable} onPress={() => setCreationVisible(true)} />
      <ActionButton label="Record" kind="primary" disabled={!writable} onPress={() => router.push("/recording")} />
    </View>}>Journal</ScreenTitle>
    <Input accessibilityLabel="Search notes, tags and sports" placeholder="Search notes, tags, sports" value={query} onChangeText={setQuery} autoCorrect={false} clearButtonMode="while-editing" />
    <View style={styles.chips}>{filters.map((item) => <Chip key={item.value} label={item.label} selected={filter === item.value} onPress={() => setFilter(item.value)} />)}</View>
    {state.status === "ready" && state.runtime.synthetic ? <Text variant="small" muted>Sample data · read-only. Switch to personal mode to add your own entries.</Text> : null}
    {state.status === "ready" && state.refreshError ? <Status title="Couldn’t refresh" message={state.refreshError} retry={reload} /> : null}
  </View>;

  return (
    <Screen scroll={false}>
      <SectionList
        sections={sections}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        stickySectionHeadersEnabled={false}
        refreshing={state.status === "ready" && state.refreshing}
        onRefresh={reload}
        ListHeaderComponent={header}
        renderSectionHeader={({ section }) => <View style={styles.week}>
          <Text accessibilityRole="header" style={styles.weekTitle}>{section.title}</Text>
          <Text muted style={styles.weekTotals}>{section.totals}</Text>
        </View>}
        renderSectionFooter={() => <View style={{ borderTopWidth: 1, borderTopColor: theme.divider }} />}
        renderItem={({ item }) => <EntryRow entry={item} />}
        ListEmptyComponent={state.status === "loading" ? <Loading /> : state.status === "error"
          ? <Status title="Couldn’t open your journal" message="Your local files are preserved. Try opening them again." retry={reload} />
          : <Status title={query || filter !== "all" ? "Nothing matches" : "Your journal is ready"}
            message={query || filter !== "all" ? "Try another word or filter." : "Choose Record for a live session, or Note for a note, a completed session or an activity file."} />}
      />
      {creationVisible && state.status === "ready" && !state.runtime.synthetic ? (
        <CreationDialog runtime={state.runtime} onClose={() => setCreationVisible(false)}
          onSaved={async (id) => { await refresh(); setCreationVisible(false); router.push({ pathname: "/entry/[id]", params: { id } }); }} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: tokens.space.xl, paddingTop: tokens.space.lg, paddingBottom: tokens.space.section, width: "100%", maxWidth: tokens.layout.contentMax, alignSelf: "center" },
  header: { gap: 12, marginBottom: 4 },
  actions: { flexDirection: "row", alignItems: "center", gap: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  week: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", paddingTop: 22, paddingBottom: 8, gap: 8 },
  weekTitle: { fontSize: 13, fontFamily: tokens.font.semibold, flexShrink: 1 },
  weekTotals: { fontSize: 12 },
});
