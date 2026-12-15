import React, { useRef, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";
import { useLocalSearchParams, router } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import type { JournalEntry } from "../../contracts";
import { Button, Divider, FormError, IconButton, Loading, Screen, Status, Tag, Text, tokens, useTheme } from "../../design-system";
import { useApp } from "../../presentation";
import { readableError } from "../../presentation/dateFields";
import { NotesEditor } from "./NotesEditor";
import { SessionSummary } from "./SessionSummary";

/** Sessions open the session summary (SPEC §6); notes keep this simple reading view. */
export function EntryScreen() {
  const { id, saved, edit } = useLocalSearchParams<{ id: string; saved?: string; edit?: string }>();
  const { state, reload, refresh } = useApp();
  const [editing, setEditing] = useState<JournalEntry | null>(null);
  const [autoEdit, setAutoEdit] = useState(edit === "1");
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const removeInFlight = useRef(false);
  const theme = useTheme();
  const entry = state.status === "ready" ? state.entries.find((item) => item.id === id) : undefined;

  if (entry?.kind === "session")
    return <Screen safeBottom keyboard><SessionSummary key={entry.id} entry={entry} justSaved={saved === "1"} /></Screen>;

  function confirmRemove() {
    if (state.status !== "ready" || !entry || !state.runtime.commands.setArchived || removeInFlight.current) return;
    const commands = state.runtime.commands;
    Alert.alert("Remove this entry?", "It will leave the Journal. You can restore it under Data & Privacy → Removed entries.", [
      { text: "Cancel", style: "cancel" }, { text: "Remove", style: "destructive", onPress: () => {
        if (removeInFlight.current) return;
        removeInFlight.current = true;
        setRemoving(true); setRemoveError(null);
        void commands.setArchived?.(entry.id, entry.revision, true).then(async () => {
          await refresh(); router.replace("/");
        }).catch((error) => setRemoveError(readableError(error))).finally(() => { setRemoving(false); removeInFlight.current = false; });
      } },
    ]);
  }
  const editable = state.status === "ready" && !state.runtime.synthetic;
  return (
    <Screen safeBottom>
      <View style={styles.back}>
        <IconButton label="Back to journal" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}>
          <ChevronLeft color={theme.ink} size={tokens.layout.icon} strokeWidth={tokens.layout.stroke} />
        </IconButton>
        <Text>Journal</Text>
      </View>
      {state.status === "loading" ? <Loading /> : state.status === "error" ? <Status title="Couldn’t open this entry" retry={reload} /> : entry ? (
        <>
          <Text accessibilityRole="header" variant="title">{entry.title}</Text>
          <Text muted>{entry.localDate} · Note</Text>
          {entry.provenance === "synthetic" ? <Tag>Sample data</Tag> : null}
          <Text style={styles.notes}>{entry.notes || "No personal notes."}</Text>
          <View style={styles.tags}>{entry.tags.map((tag) => <Tag key={tag}>{tag}</Tag>)}</View>
          {editable ? <Button label="Edit note" onPress={() => setEditing(entry)} secondary /> : <Text variant="small" muted>Read-only sample.</Text>}
          {editable && state.runtime.commands.setArchived ? <>
            <Button label={removing ? "Removing…" : "Remove from journal"} secondary disabled={removing} onPress={confirmRemove} />
            <FormError message={removeError} />
          </> : null}
          <Divider />
          <Text variant="small" muted>Stored on this phone.</Text>
        </>
      ) : <Status title="Entry unavailable" message="Return to the journal to choose another entry." />}
      {autoEdit && !editing && entry && editable ? <NotesEditor entry={entry} commands={state.runtime.commands} onClose={() => setAutoEdit(false)} onSaved={refresh} /> : null}
      {editing && editable ? <NotesEditor entry={editing} commands={state.runtime.commands} onClose={() => setEditing(null)} onSaved={refresh} /> : null}
    </Screen>
  );
}
const styles = StyleSheet.create({
  back: { flexDirection: "row", alignItems: "center" },
  notes: { lineHeight: tokens.space.xl },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: tokens.space.sm },
});
