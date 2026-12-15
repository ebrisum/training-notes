import React, { useMemo, useState } from "react";
import { SectionList, StyleSheet, View } from "react-native";
import { router } from "expo-router";
import { filterEntries, groupEntriesByMonth } from "../../domain";
import {
  Header,
  Button,
  RecordButton,
  Input,
  Loading,
  Screen,
  Status,
  Tag,
  Text,
  tokens,
} from "../../design-system";
import { useApp } from "../../presentation";
import { EntryRow } from "./EntryRow";
import { CreationDialog } from "./CreationDialog";
export function JournalScreen() {
  const { state, reload, refresh } = useApp();
  const [query, setQuery] = useState("");
  const [creationVisible, setCreationVisible] = useState(false);
  const sections = useMemo(
    () =>
      state.status === "ready"
        ? groupEntriesByMonth(filterEntries(state.entries, query)).map(
            (group) => ({
              title: group.title,
              data: group.entries,
              key: group.key,
            }),
          )
        : [],
    [state, query],
  );
  const header = (
    <View style={styles.header}>
      <Header
        title="Journal"
        action={
          <View style={styles.actions}>
            <RecordButton disabled={state.status !== "ready" || state.runtime.synthetic} onPress={() => router.push('/recording')} />
            <Button label="Add" secondary disabled={state.status !== "ready" || state.runtime.synthetic} onPress={() => setCreationVisible(true)} />
          </View>
        }
      />
      <Input
        accessibilityLabel="Search notes and tags"
        placeholder="Search notes and tags"
        value={query}
        onChangeText={setQuery}
        autoCorrect={false}
        clearButtonMode="while-editing"
      />
      {state.status === "ready" && state.runtime.synthetic && (
        <>
          <Tag>Synthetic development data</Tag>
          <Text variant="small" muted>
            Read-only examples. Switch to personal mode to add your own entries.
          </Text>
        </>
      )}
      {state.status === "ready" && state.refreshError ? (
        <Status
          title="Couldn’t refresh"
          message={state.refreshError}
          retry={reload}
        />
      ) : null}
    </View>
  );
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
        renderSectionHeader={({ section }) => (
          <Text
            accessibilityRole="header"
            variant="caption"
            muted
            style={styles.month}
          >
            {section.title.toUpperCase()}
          </Text>
        )}
        renderItem={({ item }) => <EntryRow entry={item} />}
        ListEmptyComponent={
          state.status === "loading" ? (
            <Loading />
          ) : state.status === "error" ? (
            <Status
              title="Couldn’t open your journal"
              message="Your local files are preserved. Try opening them again."
              retry={reload}
            />
          ) : (
            <Status
              title={query ? "No matching entries" : "Your journal is ready"}
              message={
                query
                  ? "Try another title, note or tag."
                  : "Choose Record for a live session, or Add for a note, completed session or activity file."
              }
            />
          )
        }
      />
      {creationVisible &&
      state.status === "ready" &&
      !state.runtime.synthetic ? (
        <CreationDialog
          runtime={state.runtime}
          onClose={() => setCreationVisible(false)}
          onSaved={async (id) => {
            await refresh();
            setCreationVisible(false);
            router.push({ pathname: "/entry/[id]", params: { id } });
          }}
        />
      ) : null}
    </Screen>
  );
}
const styles = StyleSheet.create({
  list: {
    paddingHorizontal: tokens.space.xl,
    paddingTop: tokens.space.xl,
    paddingBottom: tokens.space.section,
    width: "100%",
    maxWidth: tokens.layout.contentMax,
    alignSelf: "center",
  },
  header: { gap: tokens.space.lg, marginBottom: tokens.space.lg },
  actions: { flexDirection: 'row', alignItems: 'center', gap: tokens.space.sm },
  month: { paddingTop: tokens.space.xl, paddingBottom: tokens.space.sm },
});
