import React, { useCallback, useRef, useState } from "react";
import { Modal } from "react-native";
import { router } from "expo-router";
import type { AppRuntime } from "../../presentation";
import { Button, Header, Screen, Text } from "../../design-system";
import { ImportForm } from "./ImportForm";
import { NewEntryForm } from "./NewEntryForm";

export function CreationDialog({
  runtime,
  onClose,
  onSaved,
}: {
  runtime: AppRuntime;
  onClose: () => void;
  onSaved: (id: string) => Promise<void>;
}) {
  const [mode, setMode] = useState<"menu" | "note" | "session" | "import">(
    "menu",
  );
  const busy = useRef(false);
  const setBusy = useCallback((value: boolean) => {
    busy.current = value;
  }, []);
  const close = () => {
    if (!busy.current) onClose();
  };
  return (
    <Modal
      visible
      transparent={false}
      animationType="none"
      onRequestClose={close}
    >
      {mode === "menu" ? (
        <Screen safeBottom>
          <Header title="New entry" />
          {runtime.recording && (
            <Button label="Record a session" onPress={() => {
              close();
              router.push("/recording");
            }} />
          )}
          <Button label="Add note" onPress={() => setMode("note")} />
          <Button
            label="Log a completed session"
            onPress={() => setMode("session")}
            secondary
          />
          <Button
            label="Import activity file (GPX)"
            onPress={() => setMode("import")}
            secondary
          />
          <Text variant="small" muted>
            GPX import is an optional way to bring in a GPS route you have
            already recorded.
          </Text>
          <Button label="Cancel" onPress={close} secondary />
        </Screen>
      ) : mode === "import" ? (
        <ImportForm
          importer={runtime.importer}
          sourcePicker={runtime.sourcePicker}
          timeZone={runtime.timeZone}
          onCancel={close}
          onSaved={onSaved}
          onBusyChange={setBusy}
        />
      ) : (
        <NewEntryForm
          kind={mode}
          commands={runtime.commands}
          timeZone={runtime.timeZone}
          onCancel={close}
          onSaved={onSaved}
          onBusyChange={setBusy}
        />
      )}
    </Modal>
  );
}
