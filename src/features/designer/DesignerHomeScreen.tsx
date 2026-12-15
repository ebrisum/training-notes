import React from "react";
import { Pressable, StyleSheet, Switch, View } from "react-native";
import { router } from "expo-router";
import { useDesignerTheme } from "../../design-system";
import { packModules, rangeLabel, sportLabel, waitingDrafts } from "../../domain/designer";
import { Btn, DesignerScreen, Label, SampleBanner, ScreenTitle, Sparkle, T } from "./ui";
import { useDesigner } from "./useDesigner";

/** Dashboard tab: your dashboards, drafts waiting, new dashboard from a template. */
export function DesignerHomeScreen() {
  const designer = useDesigner();
  const theme = useDesignerTheme();
  const snapshot = designer.data?.snapshot;
  const drafts = snapshot ? waitingDrafts(snapshot, new Date().toISOString()) : [];
  return <DesignerScreen>
    <View style={styles.top}><T size={13} color={theme.muted}>{designer.sample ? "Sample data · calculated on this phone" : designer.readOnly ? "Read-only development examples" : "Calculated on this phone"}</T></View>
    <ScreenTitle>Dashboards</ScreenTitle>
    <T size={13} color={theme.muted} style={{ marginTop: 4 }}>You decide what each dashboard shows. The app decides how it looks.</T>
    {designer.sample ? <SampleBanner onSwitchOff={() => void designer.setMode("personal")} /> : null}
    {designer.error ? <T size={12.5} color={theme.error} style={{ marginTop: 12 }}>{designer.error}</T> : null}
    {!snapshot ? <T color={theme.muted} style={{ marginTop: 24 }}>{designer.appStatus === "error" ? "Couldn’t open local storage." : "Opening…"}</T> : <>
      {drafts.length ? <Pressable accessibilityRole="button" onPress={() => router.push("/designer-ai")} style={[styles.drafts, { borderColor: theme.draftBorder, backgroundColor: theme.draftBg }]}>
        <View style={[styles.icon, { backgroundColor: theme.draftBadgeBg }]}><Sparkle color={theme.draftIcon} /></View>
        <View style={{ flex: 1 }}><T size={10.5} upper color={theme.draftIcon}>Drafts waiting</T><T size={13.5} weight={600}>{drafts.length} from your AI · not installed</T></View>
        <T size={13} weight={600} color={theme.accent}>Review</T>
      </Pressable> : null}
      <Label style={{ marginTop: 18, marginBottom: 8 }}>Your dashboards · {snapshot.dashboards.length}</Label>
      {!snapshot.dashboards.length ? <T size={13} color={theme.muted}>No dashboards yet. Start from a template or a blank page.</T> : null}
      <View style={{ gap: 8 }}>
        {snapshot.dashboards.map((dashboard) => {
          const packed = packModules(dashboard.modules, "phone");
          return <Pressable key={dashboard.id} accessibilityRole="button" accessibilityLabel={`Open ${dashboard.name}`} onPress={() => router.push(`/designer?id=${dashboard.id}` as never)} style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.line }]}>
            <View style={[styles.mini, { backgroundColor: theme.ground }]}>
              {packed.placed.slice(0, 8).map((p) => <View key={p.id} style={{ position: "absolute", left: 3 + p.col * 22, top: 3 + p.row * 10, width: p.cols * 22 - 3, height: p.rows * 10 - 3, borderRadius: 2, backgroundColor: theme.ramp[2] }} />)}
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <T size={14.5} weight={600}>{dashboard.name}</T>
              <T size={12} color={theme.muted}>{dashboard.modules.length} modules · {sportLabel(dashboard.scope.sport)} · {rangeLabel(dashboard.scope.range).toLowerCase()}</T>
              {dashboard.pinnedInJournal ? <T size={11} color={theme.accent}>Pinned in Journal</T> : null}
            </View>
          </Pressable>;
        })}
      </View>
      <Btn testID="designer-new-dashboard" kind="primary" label="New dashboard" height={50} size={15} disabled={designer.readOnly} style={{ marginTop: 16 }} onPress={() => router.push("/designer-templates")} />
      <Label style={{ marginTop: 22, marginBottom: 4 }}>More</Label>
      {[
        { label: "AI connection", detail: `${designer.data?.device.pairing ? `Paired · ${designer.data.device.pairing.keyId}` : "Not paired"} · ${snapshot.grants.length} standing permissions`, path: "/designer-ai" },
        { label: "Saves and recovery", detail: "Bring back an earlier save of all dashboards", path: "/designer-saves" },
        { label: "Installed recipe dashboards", detail: "Recipes from Settings → Recipes", path: "/dashboards-classic" },
        ...(__DEV__ ? [{ label: "Visual gallery (dev)", detail: "Every visual, size and state", path: "/designer-gallery" }] : []),
      ].map((row) => <Pressable key={row.path} accessibilityRole="button" onPress={() => router.push(row.path as never)} style={[styles.row, { borderColor: theme.divider }]}>
        <View style={{ flex: 1 }}><T size={13.5}>{row.label}</T><T size={11.5} color={theme.muted}>{row.detail}</T></View><T size={16} color={theme.muted}>›</T>
      </Pressable>)}
      <View style={[styles.row, { borderColor: theme.divider }]}>
        <View style={{ flex: 1, paddingRight: 12 }}>
          <T size={13.5}>Try with sample data</T>
          <T size={11.5} color={theme.muted}>Six months of generated rides, runs and swims, with their own dashboards. For trying layouts and your AI connection. Your journal is not touched.</T>
        </View>
        <Switch testID="designer-sample-switch" accessibilityLabel="Try with sample data" value={designer.sample} disabled={designer.busy} trackColor={{ true: theme.accent, false: theme.line }} thumbColor={theme.surface} onValueChange={(on) => void designer.setMode(on ? "sample" : "personal")} />
      </View>
    </>}
  </DesignerScreen>;
}

const styles = StyleSheet.create({
  top: { height: 44, justifyContent: "center", alignItems: "flex-end" },
  drafts: { marginTop: 16, flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 10, borderWidth: 1.5, borderStyle: "dashed" },
  icon: { width: 34, height: 34, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  card: { flexDirection: "row", gap: 12, alignItems: "center", padding: 12, borderRadius: 12, borderWidth: 1 },
  mini: { width: 50, height: 56, borderRadius: 6, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", minHeight: 52, borderTopWidth: 1, paddingVertical: 6 },
});
