import React, { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { CommittedWriteError } from "../../contracts";
import type { JournalCommandPort } from "../../contracts";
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
import type { EntryFormValues } from "./entryForm";

export function NewEntryForm({
  kind,
  timeZone,
  commands,
  onCancel,
  onSaved,
  onBusyChange,
}: {
  kind: "note" | "session";
  timeZone: string;
  commands: JournalCommandPort;
  onCancel: () => void;
  onSaved: (id: string) => Promise<void>;
  onBusyChange: (busy: boolean) => void;
}) {
  const [values, setValues] = useState<EntryFormValues>({
    kind,
    title: "",
    notes: "",
    tags: "",
    sport: "other",
    durationMinutes: "",
    distanceKilometers: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const inFlight = useRef(false);
  const update = <K extends keyof EntryFormValues>(
    key: K,
    value: EntryFormValues[K],
  ) => setValues((current) => ({ ...current, [key]: value }));
  async function save() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    onBusyChange(true);
    setError(null);
    try {
      const id =
        savedId ?? (await commands.create(entryFormInput(values, timeZone))).id;
      setSavedId(id);
      try {
        await onSaved(id);
      } catch {
        setError(
          "Your entry is saved locally. Reload the journal to open it; do not save another copy.",
        );
      }
    } catch (failure) {
      if (failure instanceof CommittedWriteError) {
        setSavedId(failure.entryId);
        setError(
          "Your entry is saved locally, but its local index needs recovery. Reload the journal before trying another entry.",
        );
      } else setError(actionError(failure));
    } finally {
      inFlight.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  }
  return (
    <Screen keyboard safeBottom>
      <Header title={kind === "note" ? "Add note" : "Log a completed session"} />
      <Text variant="small" muted>
        {kind === "session" ? "Enter a completed session manually. " : ""}
        Saved for today in {timeZone}. No account is needed.
      </Text>
      <Field label="Title">
        <Input
          accessibilityLabel="Entry title"
          autoFocus
          value={values.title}
          onChangeText={(value) => update("title", value)}
          maxLength={500}
          editable={!busy && !savedId}
          returnKeyType="next"
        />
      </Field>
      {kind === "session" ? (
        <>
          <ChoiceGroup
            label="Activity"
            value={values.sport}
            options={sportOptions}
            onChange={(value) => update("sport", value)}
            disabled={busy || !!savedId}
          />
          <Field label="Duration (minutes)">
            <Input
              accessibilityLabel="Duration in minutes"
              value={values.durationMinutes}
              onChangeText={(value) => update("durationMinutes", value)}
              keyboardType="decimal-pad"
              editable={!busy && !savedId}
            />
          </Field>
          <Field
            label="Distance (km)"
            hint="Leave blank if you do not know the distance."
          >
            <Input
              accessibilityLabel="Distance in kilometers, optional"
              value={values.distanceKilometers}
              onChangeText={(value) => update("distanceKilometers", value)}
              keyboardType="decimal-pad"
              editable={!busy && !savedId}
            />
          </Field>
          <Field label="Average power (W)" hint="Optional">
            <Input
              accessibilityLabel="Average power in watts"
              value={values.averagePower ?? ""}
              onChangeText={(value) => update("averagePower", value)}
              keyboardType="decimal-pad"
              editable={!busy && !savedId}
            />
          </Field>
          <Field label="Average heart rate (bpm)" hint="Optional">
            <Input
              accessibilityLabel="Average heart rate in beats per minute"
              value={values.averageHeartRate ?? ""}
              onChangeText={(value) => update("averageHeartRate", value)}
              keyboardType="decimal-pad"
              editable={!busy && !savedId}
            />
          </Field>
        </>
      ) : null}
      <Field label="Your notes">
        <Input
          accessibilityLabel="Your notes"
          value={values.notes}
          onChangeText={(value) => update("notes", value)}
          multiline
          style={styles.notes}
          editable={!busy && !savedId}
          textAlignVertical="top"
        />
      </Field>
      <Field label="Tags" hint="Separate tags with commas.">
        <Input
          accessibilityLabel="Tags separated by commas"
          value={values.tags}
          onChangeText={(value) => update("tags", value)}
          editable={!busy && !savedId}
          autoCapitalize="none"
        />
      </Field>
      <FormError message={error} />
      <View style={styles.actions}>
        <Button
          label={
            busy
              ? "Saving…"
              : savedId
                ? "Reload and open entry"
                : "Save locally"
          }
          onPress={() => void save()}
          disabled={busy}
        />
        <Button
          label={savedId ? "Close" : "Cancel"}
          onPress={onCancel}
          disabled={busy}
          secondary
        />
      </View>
    </Screen>
  );
}
const styles = StyleSheet.create({
  notes: { minHeight: tokens.space.spacious * 2 },
  actions: { gap: tokens.space.md },
});
