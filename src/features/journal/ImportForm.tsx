import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { CommittedWriteError } from "../../contracts";
import type { ImportPort, SourcePicker, Sport } from "../../contracts";
import {
  Button,
  ChoiceGroup,
  Divider,
  FormError,
  Header,
  Screen,
  Tag,
  Text,
  tokens,
} from "../../design-system";
import { actionError, importPreviewView, sportOptions } from "./entryForm";
import type { ImportPreviewView } from "./entryForm";

export function ImportForm({
  importer,
  sourcePicker,
  timeZone,
  onCancel,
  onSaved,
  onBusyChange,
}: {
  importer: ImportPort;
  sourcePicker: SourcePicker;
  timeZone: string;
  onCancel: () => void;
  onSaved: (id: string) => Promise<void>;
  onBusyChange: (busy: boolean) => void;
}) {
  const [sport, setSport] = useState<Sport>("other");
  const [preview, setPreview] = useState<ImportPreviewView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const inFlight = useRef(false);
  const draftRef = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (draftRef.current) importer.cancel(draftRef.current);
    },
    [importer],
  );
  async function chooseFile() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    onBusyChange(true);
    setError(null);
    if (draftRef.current) importer.cancel(draftRef.current);
    draftRef.current = null;
    setPreview(null);
    try {
      const picked = await sourcePicker.pickGpx();
      if (picked.status === "cancelled") return;
      const draft = await importer.preview(picked.file, { sport, timeZone });
      draftRef.current = draft.draftId;
      setPreview(importPreviewView(draft));
    } catch (failure) {
      setError(actionError(failure));
    } finally {
      inFlight.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  }
  async function commit() {
    if (inFlight.current || (!preview && !savedId)) return;
    inFlight.current = true;
    setBusy(true);
    onBusyChange(true);
    setError(null);
    try {
      const id = savedId ?? (await importer.commit(preview!.draftId)).entry.id;
      if (draftRef.current) importer.cancel(draftRef.current);
      draftRef.current = null;
      setSavedId(id);
      try {
        await onSaved(id);
      } catch {
        setError(
          "Your session is saved locally. Reload the journal to open it; do not import another copy.",
        );
      }
    } catch (failure) {
      if (failure instanceof CommittedWriteError) {
        setSavedId(failure.entryId);
        if (draftRef.current) importer.cancel(draftRef.current);
        draftRef.current = null;
        setError(
          "Your session is saved locally, but its index needs recovery. Reload the journal to open it.",
        );
      } else setError(actionError(failure));
    } finally {
      inFlight.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  }
  return (
    <Screen safeBottom>
      <Header title={preview ? "Review import" : "Import activity file (GPX)"} />
      {!preview ? (
        <>
          <Text>
            Bring in a GPS route you have already recorded as a GPX file
            with timestamps. Review it before anything is added to your journal.
          </Text>
          <Text variant="small" muted>
            The app calculates elapsed time and distance from the track.
            This GPX import does not add heart rate or power.
          </Text>
          <Text variant="small" muted>
            The selected file is read on this device. It is not uploaded.
          </Text>
          <ChoiceGroup
            label="Activity"
            value={sport}
            options={sportOptions}
            onChange={setSport}
            disabled={busy}
          />
          <Text variant="small" muted>
            Dates will use {timeZone}. GPX does not determine your activity
            type.
          </Text>
          <Button
            label={busy ? "Reading file…" : "Choose GPX activity file"}
            onPress={() => void chooseFile()}
            disabled={busy}
          />
        </>
      ) : (
        <>
          {savedId ? (
            <Tag>Saved on this device</Tag>
          ) : preview.duplicate ? (
            <Tag>Already in your journal</Tag>
          ) : (
            <Tag>Import preview · not saved</Tag>
          )}
          <Text variant="session" accessibilityRole="header">
            {preview.title}
          </Text>
          <Text>{preview.summary}</Text>
          <Text variant="small" muted>
            {preview.localDate} · {preview.timeZone}
          </Text>
          <Divider />
          <Text variant="heading">Original file</Text>
          <Text>{preview.sourceName}</Text>
          <Text variant="small" muted>
            {preview.sourceKilobytes} KB · {preview.pointCount} points ·{" "}
            {preview.segmentCount} segments
          </Text>
          {!savedId && !preview.duplicate ? (
            <Text variant="small" muted>
              Confirm to keep this original GPX with the session.
            </Text>
          ) : null}
          {preview.warnings.map((warning, index) => (
            <Text key={`${index}-${warning}`} variant="small">
              {warning}
            </Text>
          ))}
          <Divider />
          <Button
            label={
              busy
                ? "Saving…"
                : savedId
                  ? "Reload and open entry"
                  : preview.duplicate
                    ? "Open existing session"
                    : "Confirm import"
            }
            onPress={() => void commit()}
            disabled={busy}
          />
          {!savedId ? (
            <Button
              label="Choose another file"
              onPress={() => void chooseFile()}
              disabled={busy}
              secondary
            />
          ) : null}
        </>
      )}
      <FormError message={error} />
      <View style={styles.actions}>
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
const styles = StyleSheet.create({ actions: { gap: tokens.space.md } });
