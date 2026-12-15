import React, { useCallback, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import type { DesignerSave } from "../../contracts/designer";
import { useDesignerTheme } from "../../design-system";
import { readableError } from "../../presentation/dateFields";
import { Btn, DesignerScreen, Label, SampleBanner, ScreenTitle, T, TopBar } from "./ui";
import { useDesigner } from "./useDesigner";

/**
 * Dashboards › Saves and recovery. Every save of the designer file stays on the phone as its own
 * revision (an upgrade to a new file version only ever adds one), so any of them can be brought back.
 */
export function DesignerSavesScreen() {
  const designer = useDesigner();
  const theme = useDesignerTheme();
  const [saves, setSaves] = useState<readonly DesignerSave[] | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const port = designer.runtime?.designer;

  const refresh = useCallback(() => { if (port) void port.saves().then(setSaves, (failure: unknown) => setMessage({ text: readableError(failure), error: true })); }, [port]);
  useFocusEffect(refresh);

  const restore = (save: DesignerSave) => Alert.alert("Restore this save?", `Your dashboards and settings go back to how they were${save.savedAt ? ` on ${new Date(save.savedAt).toLocaleString()}` : ""}. Drafts, permissions and AI activity stay as they are. The current state stays in this list.`, [
    { text: "Cancel", style: "cancel" },
    { text: "Restore", onPress: () => void port?.restore(save.revision).then(() => { setMessage({ text: `Restored save ${save.revision}.`, error: false }); refresh(); void designer.reload(); }, (failure: unknown) => setMessage({ text: readableError(failure), error: true })) },
  ]);

  return <DesignerScreen>
    <TopBar back="Dashboards" onBack={() => router.back()} />
    <ScreenTitle>Saves and recovery</ScreenTitle>
    <T size={13} color={theme.muted} style={{ marginTop: 4, lineHeight: 18 }}>Each change is stored as a new save; older saves are never overwritten. After an app update your dashboards are upgraded in a new save, so the save before the update is always here.</T>
    {designer.sample ? <SampleBanner /> : null}
    {message ? <T size={12.5} color={message.error ? theme.error : theme.accent} style={{ marginTop: 10 }}>{message.text}</T> : null}
    <Label style={{ marginTop: 20, marginBottom: 8 }}>Recent saves{saves ? ` · ${saves.length}` : ""}</Label>
    {!saves ? <T color={theme.muted}>Reading saves…</T> : null}
    {saves && !saves.length ? <T color={theme.muted}>Nothing saved yet.</T> : null}
    {saves?.map((save, index) => <View key={save.revision} style={[styles.row, { borderColor: theme.divider }]}>
      <View style={{ flex: 1 }}>
        <T size={13.5} weight={600}>{index === 0 ? "Current · " : ""}Save {save.revision}</T>
        <T size={12} color={theme.muted}>{save.savedAt ? new Date(save.savedAt).toLocaleString() : "Before version stamps"} · {save.dashboards} dashboards · {save.modules} modules{save.appVersion ? ` · app ${save.appVersion}` : ""}</T>
      </View>
      {index > 0 ? <Btn label="Restore" disabled={designer.readOnly || designer.busy} onPress={() => restore(save)} /> : null}
    </View>)}
  </DesignerScreen>;
}

const styles = StyleSheet.create({ row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 56, paddingVertical: 8, borderTopWidth: 1 } });
