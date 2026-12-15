import React, { useRef, useState } from "react";
import { Alert, Modal, StyleSheet } from "react-native";
import { CommittedWriteError, RevisionConflictError } from "../../contracts";
import type { JournalCommandPort, JournalEntry } from "../../contracts";
import {
  Button,
  ChoiceGroup,
  Field,
  FormError,
  Header,
  Input,
  Screen,
  Text,
  tokens,
} from "../../design-system";
import { actionError, entryFormInput, sportOptions } from "./entryForm";

export function NotesEditor({
  entry,
  commands,
  onClose,
  onSaved,
}: {
  entry: JournalEntry;
  commands: JournalCommandPort;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [notes, setNotes] = useState(entry.notes);
  const [title, setTitle] = useState(entry.title);
  const [tags, setTags] = useState(entry.tags.join(", "));
  const manual = entry.kind === "session" && entry.provenance === "manual" ? entry : null;
  const [sport, setSport] = useState(manual?.sport ?? "other");
  const [minutes, setMinutes] = useState(manual ? String(manual.durationSeconds / 60) : "");
  const [distance, setDistance] = useState(manual?.distanceMeters != null ? String(manual.distanceMeters / 1000) : "");
  const [power, setPower] = useState(manual?.averagePowerWatts != null ? String(manual.averagePowerWatts) : "");
  const [heartRate, setHeartRate] = useState(manual?.averageHeartRateBpm != null ? String(manual.averageHeartRateBpm) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [conflict, setConflict] = useState(false);
  const inFlight = useRef(false);
  async function reviewLatest() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await onSaved();
      onClose();
    } catch {
      setError(
        "Couldn’t reload the latest entry. Your unsaved text is still here; try again.",
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  function close() {
    if (inFlight.current) return;
    if (!conflict) {
      onClose();
      return;
    }
    Alert.alert(
      "Discard your edit?",
      "Close the editor without saving these changes.",
      [
        { text: "Keep editing", style: "cancel" },
        { text: "Discard edit", style: "destructive", onPress: onClose },
      ],
    );
  }
  async function save() {
    if (inFlight.current) return;
    if (conflict) {
      await reviewLatest();
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      if (!saved) {
        if (commands.edit) {
          const input = entryFormInput({ kind: manual ? "session" : "note", title, notes, tags, sport, durationMinutes: minutes,
            distanceKilometers: distance, averagePower: power, averageHeartRate: heartRate }, entry.timeZone);
          await commands.edit(entry.id, entry.revision, { title: input.title, notes: input.notes, tags: input.tags,
            ...(input.kind === "session" ? { manual: { sport: input.sport, durationSeconds: input.durationSeconds, distanceMeters: input.distanceMeters,
              averagePowerWatts: input.averagePowerWatts, averageHeartRateBpm: input.averageHeartRateBpm } } : {}) });
        } else await commands.updateNotes(entry.id, entry.revision, notes);
        setSaved(true);
      }
      try {
        await onSaved();
        onClose();
      } catch {
        setError(
          "Your changes are saved locally. Reload the journal before editing again.",
        );
      }
    } catch (failure) {
      if (failure instanceof CommittedWriteError) {
        setSaved(true);
        setError(
          "Your changes are saved locally, but the index needs recovery. Reload the journal before editing again.",
        );
      } else {
        const message = actionError(failure);
        const stale = failure instanceof RevisionConflictError;
        setConflict(stale);
        setError(
          stale
            ? "This entry changed while you were editing. Your text is still here. Reviewing the latest entry will discard this unsaved edit."
            : message,
        );
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal
      visible
      transparent={false}
      animationType="none"
      onRequestClose={close}
    >
      <Screen keyboard safeBottom>
        <Header title={entry.kind === "session" ? "Edit session" : "Edit note"} />
        {commands.edit ? <><Field label="Title"><Input value={title} editable={!busy && !saved} onChangeText={setTitle} maxLength={500} /></Field>
          <Field label="Tags, separated by commas"><Input value={tags} editable={!busy && !saved} onChangeText={setTags} /></Field>
          {manual ? <><ChoiceGroup label="Sport" value={sport} options={sportOptions} disabled={busy || saved} onChange={setSport} />
            <Field label="Duration (min)"><Input keyboardType="decimal-pad" value={minutes} editable={!busy && !saved} onChangeText={setMinutes} /></Field>
            <Field label="Distance (km)"><Input keyboardType="decimal-pad" value={distance} editable={!busy && !saved} onChangeText={setDistance} /></Field>
            <Field label="Average power (W)"><Input keyboardType="decimal-pad" value={power} editable={!busy && !saved} onChangeText={setPower} /></Field>
            <Field label="Average heart rate (bpm)"><Input keyboardType="decimal-pad" value={heartRate} editable={!busy && !saved} onChangeText={setHeartRate} /></Field>
          </> : entry.kind === "session" ? <Text variant="small" muted>Recorded measurements are preserved when you edit the title, notes or tags.</Text> : null}
        </> : null}
        <Field label="Personal notes">
          <Input
            accessibilityLabel="Edit personal notes"
            multiline
            style={styles.notes}
            value={notes}
            onChangeText={setNotes}
            editable={!busy && !saved}
            textAlignVertical="top"
          />
        </Field>
        <FormError message={error} />
        <Button
          label={
            busy
              ? "Saving…"
              : conflict
                ? "Discard edit and review latest"
                : saved
                  ? "Reload journal"
                  : "Save changes"
          }
          onPress={() => void save()}
          disabled={busy}
        />
        <Button
          label={conflict ? "Discard and close" : saved ? "Close" : "Cancel"}
          onPress={close}
          disabled={busy}
          secondary
        />
      </Screen>
    </Modal>
  );
}
const styles = StyleSheet.create({
  notes: { minHeight: tokens.space.spacious * 3 },
});
