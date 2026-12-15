import React, { useRef, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";
import { useLocalSearchParams, router } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { formatEntrySummary } from "../../domain";
import type { JournalEntry } from "../../contracts";
import {
  Divider,
  Button,
  FormError,
  IconButton,
  Loading,
  Screen,
  Status,
  Tag,
  Text,
  tokens,
  useTheme,
} from "../../design-system";
import { useApp } from "../../presentation";
import { readableError } from "../../presentation/dateFields";
import { NotesEditor } from "./NotesEditor";
export function EntryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state, reload, refresh } = useApp();
  const [editing, setEditing] = useState<JournalEntry | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const removeInFlight = useRef(false);
  const [checkingRules, setCheckingRules] = useState(false);
  const [ruleCheck, setRuleCheck] = useState<{ entryId: string; error: string | null } | null>(null);
  const ruleCheckInFlight = useRef(false);
  const theme = useTheme();
  const entry =
    state.status === "ready"
      ? state.entries.find((item) => item.id === id)
      : undefined;

  async function checkAdjustmentRules() {
    if (ruleCheckInFlight.current || state.status !== "ready" || state.runtime.synthetic ||
        !entry || entry.kind !== "session" ||
        (entry.provenance !== "manual" && entry.provenance !== "recorded")) return;
    ruleCheckInFlight.current = true;
    setCheckingRules(true);
    setRuleCheck(null);
    try {
      await state.runtime.automation.queueSessionCompleted(entry.id, entry.revision);
      setRuleCheck({ entryId: entry.id, error: null });
    } catch (failure) {
      setRuleCheck({ entryId: entry.id, error: readableError(failure) });
    } finally {
      ruleCheckInFlight.current = false;
      setCheckingRules(false);
    }
  }
  function confirmRemove() {
    if (state.status !== "ready" || !entry || !state.runtime.commands.setArchived || removeInFlight.current) return;
    const commands = state.runtime.commands;
    Alert.alert("Remove this entry?", "It will leave the Journal and your metrics. You can restore it under Data & Privacy → Removed entries.", [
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
  return (
    <Screen safeBottom>
      <View style={styles.back}>
        <IconButton
          label="Back to journal"
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace("/")
          }
        >
          <ChevronLeft
            color={theme.forest}
            size={tokens.layout.icon}
            strokeWidth={tokens.layout.stroke}
          />
        </IconButton>
        <Text accent>Journal</Text>
      </View>
      {state.status === "loading" ? (
        <Loading />
      ) : state.status === "error" ? (
        <Status title="Couldn’t open this entry" retry={reload} />
      ) : entry ? (
        <>
          <Text accessibilityRole="header" variant="session">
            {entry.title}
          </Text>
          <Text muted>
            {entry.localDate} · {entry.timeZone}
          </Text>
          <Text>{formatEntrySummary(entry)}</Text>
          {entry.provenance === "synthetic" && (
            <Tag>Synthetic development data</Tag>
          )}
          {entry.provenance === "imported" ? <Tag>Imported GPX</Tag> : null}
          {entry.provenance === "recorded" ? <Tag>Recorded on this device</Tag> : null}
          {entry.kind === "session" ? <Button label="Open session map" secondary onPress={() => router.push({ pathname: "/session-map", params: { id: entry.id } })} /> : null}
          {entry.schemaVersion === 3 && entry.telemetry ? <Text variant="small" muted>{entry.telemetry.packetCount} Bluetooth packets saved{entry.telemetry.truncated ? " · capture incomplete" : ""}</Text> : null}
          {state.status === "ready" && state.runtime.journalFiles ? <Button label="View or export session files" secondary onPress={() => router.push({ pathname: "/journal-files", params: { id: entry.id } })} /> : null}
          <Divider />
          <Text variant="heading">Your notes</Text>
          <Text style={styles.notes}>
            {entry.notes || "No personal notes."}
          </Text>
          {state.status === "ready" && !state.runtime.synthetic ? (
            <Button
              label={entry.kind === "session" ? "Edit session" : "Edit note"}
              onPress={() => setEditing(entry)}
              secondary
            />
          ) : (
            <Text variant="small" muted>
              Read-only development example.
            </Text>
          )}
          <View style={styles.tags}>
            {entry.tags.map((tag) => (
              <Tag key={tag}>{tag}</Tag>
            ))}
          </View>
          {state.status === "ready" && !state.runtime.synthetic && state.runtime.commands.setArchived ? <>
            <Button label={removing ? "Removing…" : "Remove from journal"} secondary disabled={removing} onPress={confirmRemove} />
            <FormError message={removeError} />
          </> : null}
          {state.status === "ready" && !state.runtime.synthetic && entry.kind === "session" &&
            (entry.provenance === "manual" || entry.provenance === "recorded") ? (
              <>
                <Divider />
                <Text variant="heading">Adjustment rules</Text>
                <Text variant="small" muted>
                  Your session is saved. Check it against your rules, including if a
                  previous rule check was interrupted. Training changes still need your approval.
                </Text>
                <Button
                  label={checkingRules ? "Queuing rule check…" : "Check adjustment rules"}
                  onPress={() => void checkAdjustmentRules()}
                  disabled={checkingRules}
                  secondary
                />
                {ruleCheck?.entryId === entry.id ? ruleCheck.error ? (
                  <FormError message={ruleCheck.error} />
                ) : (
                  <>
                    <Text variant="small" muted>Review and run any pending checks in Adjustment rules.</Text>
                    <Button label="Open adjustment rules" onPress={() => router.push("/rules")} secondary />
                  </>
                ) : null}
              </>
            ) : null}
          <Divider />
          <Text variant="caption" muted>
            STORED LOCALLY
          </Text>
          <Text variant="small" muted>
            {entry.provenance === "synthetic"
              ? "A fictional entry for development. No device or athlete data was used."
              : entry.provenance === "imported"
                ? `Original GPX preserved on this device: ${entry.source.name}. Duration is elapsed time, including gaps. Heart rate and power are not imported.`
                : "Personal entry saved on this device."}
          </Text>
        </>
      ) : (
        <Status
          title="Entry unavailable"
          message="Return to the journal to choose another entry."
        />
      )}
      {editing && state.status === "ready" && !state.runtime.synthetic ? (
        <NotesEditor
          entry={editing}
          commands={state.runtime.commands}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      ) : null}
    </Screen>
  );
}
const styles = StyleSheet.create({
  back: { flexDirection: "row", alignItems: "center" },
  notes: { lineHeight: tokens.space.xl },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: tokens.space.sm },
});
