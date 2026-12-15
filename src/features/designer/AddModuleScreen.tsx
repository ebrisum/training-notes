import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import Svg, { Circle, Path } from "react-native-svg";
import { useDesignerTheme } from "../../design-system";
import { capabilityChip, packModules, VISUALS, type VisualCategory } from "../../domain/designer";
import { Thumb } from "./thumbs";
import { Chip, DesignerScreen, DraftCallout, ScreenTitle, Segmented, T, TopBar, useFont } from "./ui";
import { useDesigner } from "./useDesigner";

const CATEGORIES: readonly VisualCategory[] = ["Numbers", "Trends", "Zones & distribution", "Relationships & sessions", "Notes & tags"];

/** Module catalogue (screens/AddModule.dc.html). */
export function AddModuleScreen() {
  const params = useLocalSearchParams<{ id?: string; category?: string }>();
  const designer = useDesigner();
  const theme = useDesignerTheme();
  const font = useFont();
  const [query, setQuery] = useState("");
  const dashboard = designer.data?.snapshot.dashboards.find((item) => item.id === params.id);
  const capabilities = designer.data?.capabilities ?? [];
  const free = dashboard ? packModules(dashboard.modules, "phone").free[0] : undefined;
  const q = query.trim().toLowerCase();
  const matches = (text: string) => !q || text.toLowerCase().includes(q);
  const visibleCapabilities = capabilities.filter((c) => matches(`${c.metric} ${c.label ?? ""} ${c.sources.join(" ")}`));
  const open = (visual?: string) => router.push(`/designer-builder?id=${params.id ?? ""}${visual ? `&visual=${visual}` : ""}` as never);

  return <DesignerScreen>
    <TopBar back={dashboard?.name ?? "Dashboard"} onBack={() => router.back()} right={free ? <T size={12} color={theme.muted}>Free: {free.cols} × {free.rows}</T> : undefined} />
    <ScreenTitle>Add module</ScreenTitle>
    <View style={[styles.search, { borderColor: theme.line, backgroundColor: theme.surface }]}>
      <Svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke={theme.muted} strokeWidth={1.6}><Circle cx={7} cy={7} r={4.5} /><Path d="m10.5 10.5 3 3" /></Svg>
      <TextInput accessibilityLabel="Search visuals, metrics, devices" placeholder="Search visuals, metrics, devices" placeholderTextColor={theme.muted} value={query} onChangeText={setQuery} style={[{ flex: 1, fontSize: 14, color: theme.ink, paddingVertical: 0 }, font(400)]} />
    </View>
    <View style={{ marginTop: 12 }}>
      <Segmented options={[{ key: "catalogue", label: "Catalogue" }, { key: "metric", label: "From a metric" }, { key: "ai", label: "Ask AI" }] as const} value="catalogue"
        onChange={(key) => { if (key === "metric") open(); if (key === "ai") router.push(`/designer-ai?ask=${params.id ?? ""}` as never); }} />
    </View>

    <View style={styles.cat}><T size={11} upper color={theme.muted}>Your data on this phone</T><T size={11} color={theme.muted}>{capabilities.length} metrics</T></View>
    <View style={styles.chips}>
      {visibleCapabilities.map((capability) => <Chip key={capability.metric} label={capabilityChip(capability)} dashed={!capability.unit && capability.type === "number_series" && capability.metric !== "sessions"} tone="draft" onPress={() => router.push(`/designer-builder?id=${params.id ?? ""}&metric=${capability.metric}` as never)} />)}
    </View>
    <T size={11.5} color={theme.muted} style={{ marginTop: 8, lineHeight: 16 }}>Unknown fields from a new sensor are usable as a plain number series until you name their unit.</T>

    {CATEGORIES.filter((category) => !params.category || params.category === category).map((category) => {
      const visuals = VISUALS.filter((visual) => visual.category === category && (matches(visual.label) || matches(category)));
      if (!visuals.length) return null;
      return <View key={category}>
        <View style={styles.cat}><T size={11} upper color={theme.muted}>{category}</T><T size={11} color={theme.muted}>{visuals.length}</T></View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -16 }} contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
          {visuals.map((visual) => <Pressable key={visual.id} accessibilityRole="button" accessibilityLabel={`${visual.label}, sizes ${visual.sizes.join(", ")}${visual.comingSoon ? ", coming soon" : ""}`} disabled={visual.comingSoon} onPress={() => open(visual.id)}
            style={[styles.tile, { backgroundColor: theme.surface, borderColor: theme.line, opacity: visual.comingSoon ? 0.55 : 1 }]}>
            <Thumb id={visual.id} theme={theme} />
            <T size={12} weight={600} style={{ marginTop: 4 }}>{visual.label}</T>
            <T size={10.5} color={theme.muted}>{visual.comingSoon ? "Coming soon" : `${visual.sizes.join(" · ")}${visual.requires?.includes("gps") ? " · GPS only" : ""}`}</T>
          </Pressable>)}
        </ScrollView>
      </View>;
    })}

    <DraftCallout title="Not in the list? Ask your AI" body="Describe it in Claude or ChatGPT. It sees your metric list, never your sessions, and sends a draft you approve here." onPress={() => router.push(`/designer-ai?ask=${params.id ?? ""}` as never)} />
  </DesignerScreen>;
}

const styles = StyleSheet.create({
  search: { marginTop: 14, flexDirection: "row", alignItems: "center", gap: 8, height: 44, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12 },
  cat: { marginTop: 18, marginBottom: 8, flexDirection: "row", justifyContent: "space-between" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  tile: { width: 108, borderWidth: 1, borderRadius: 10, padding: 8, gap: 3 },
});
