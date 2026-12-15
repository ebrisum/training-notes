import React, { useState } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import type { DesignerDashboard } from "../../contracts/designer";
import { useDesignerTheme } from "../../design-system";
import { describeVersionChange, HISTORY_LIMIT, rangeLabel, restoreVersion, sportLabel, summarizeVersionChange } from "../../domain/designer";
import { Btn, DesignerScreen, Label, SampleBanner, ScreenTitle, T, TopBar } from "./ui";
import { useDesigner } from "./useDesigner";

const when = (at: string) => new Date(at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const titleOf = (module: DesignerDashboard["modules"][number]) => module.recipe?.title ?? module.sandbox?.title ?? module.id;

/** Dashboard › Version history: the last 20 versions, what changed, and restore (which is itself undoable). */
export function VersionHistoryScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  const designer = useDesigner();
  const theme = useDesignerTheme();
  const [open, setOpen] = useState<number | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const dashboard = designer.data?.snapshot.dashboards.find((item) => item.id === params.id) ?? null;
  if (!designer.data || !dashboard) return <DesignerScreen><TopBar back="Back" onBack={() => router.back()} /><T color={theme.muted} style={{ marginTop: 24 }}>{designer.error ?? (designer.data ? "This dashboard is no longer available." : "Opening…")}</T></DesignerScreen>;

  // Newest first: the current version, then the history. Each row says what the next save changed.
  const versions = [dashboard, ...[...(designer.data.snapshot.history[dashboard.id] ?? [])].reverse()];
  const restore = (version: DesignerDashboard) => Alert.alert(`Restore version ${version.version}?`, "The current layout is kept in this history, so you can switch back.", [
    { text: "Cancel", style: "cancel" },
    { text: "Restore", onPress: () => void designer.mutate((snapshot, now) => restoreVersion(snapshot, dashboard.id, version.version, now)).then((saved) => { if (saved) { setInfo(`Version ${version.version} is back as version ${dashboard.version + 1}.`); setOpen(null); } }) },
  ]);

  return <DesignerScreen>
    <TopBar back={dashboard.name} onBack={() => router.back()} />
    <ScreenTitle>Version history</ScreenTitle>
    <T size={13} color={theme.muted} style={{ marginTop: 4, lineHeight: 18 }}>Every saved change to {dashboard.name}. The last {HISTORY_LIMIT} versions are kept on this phone.</T>
    {designer.sample ? <SampleBanner /> : null}
    {info ? <T size={12.5} color={theme.accent} style={{ marginTop: 10 }} accessibilityLiveRegion="polite">{info}</T> : null}
    {designer.error ? <T size={12.5} color={theme.error} style={{ marginTop: 10 }}>{designer.error}</T> : null}
    <Label style={{ marginTop: 20, marginBottom: 8 }}>{versions.length} version{versions.length === 1 ? "" : "s"}</Label>
    {versions.map((version, index) => {
      const current = index === 0;
      const newer = index > 0 ? versions[index - 1]! : null;
      const older = versions[index + 1];
      const change = older ? summarizeVersionChange(describeVersionChange(older, version)) : "first saved version";
      const expanded = open === version.version;
      return <View key={`${version.version}-${index}`} style={[styles.row, { borderColor: theme.divider }]}>
        <Pressable testID={`version-${index}`} accessibilityRole="button" accessibilityState={{ expanded }} accessibilityLabel={`Version ${version.version}${current ? ", current" : ""}: ${change}`} onPress={() => setOpen(expanded ? null : version.version)} style={{ paddingVertical: 10 }}>
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
            <T size={14} weight={600}>Version {version.version}</T>
            {current ? <T size={11.5} weight={600} color={theme.accent} upper>Current</T> : null}
            <T size={12} color={theme.muted} style={{ marginLeft: "auto" }}>{when(version.updatedAt)}</T>
          </View>
          <T size={12.5} color={theme.inkSoft} style={{ marginTop: 3, lineHeight: 17 }}>{change[0]!.toUpperCase() + change.slice(1)}</T>
        </Pressable>
        {expanded ? <View style={{ paddingBottom: 12 }}>
          <T size={12} color={theme.muted}>{version.modules.length} modules · {sportLabel(version.scope.sport)} · {rangeLabel(version.scope.range).toLowerCase()}</T>
          {version.modules.map((module) => <T key={module.id} size={12.5} style={{ marginTop: 3 }}>[{module.size}] {titleOf(module)}{module.origin === "ai" ? " · AI-made" : ""}</T>)}
          {newer ? <T size={12} color={theme.muted} style={{ marginTop: 6 }}>Restoring {summarizeVersionChange(describeVersionChange(dashboard, version)).replace(/^added/, "brings back").replace(/removed/g, "drops")}.</T> : null}
          {!current ? <Btn testID="version-restore" kind="primary" label={`Restore version ${version.version}`} style={{ marginTop: 10 }} disabled={designer.readOnly || designer.busy} onPress={() => restore(version)} /> : null}
        </View> : null}
      </View>;
    })}
  </DesignerScreen>;
}

const styles = StyleSheet.create({ row: { borderTopWidth: 1 } });
