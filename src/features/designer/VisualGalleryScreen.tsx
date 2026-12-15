import React, { useMemo } from "react";
import { View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import type { EngineSession, ModuleRef, ModuleState } from "../../contracts/designer";
import { useDesignerTheme } from "../../design-system";
import { deriveCapabilities, GRID, runModule, SIZE_SPANS, VISUALS } from "../../domain/designer";
import { starter } from "./BuilderScreen";
import { ModuleCard } from "./ModuleCard";
import { DesignerScreen, Label, ScreenTitle, T, TopBar } from "./ui";

const TODAY = "2026-12-15";

/** Deterministic sample journal: 150 days of rides with a gap in September-like stretch. */
function sampleSessions(): EngineSession[] {
  const out: EngineSession[] = [];
  const end = Date.parse(`${TODAY}T00:00:00Z`);
  for (let day = 0; day < 150; day += 1) {
    if (day % 3 === 1 || (day > 60 && day < 80)) continue;
    const date = new Date(end - day * 86_400_000).toISOString().slice(0, 10);
    const wave = Math.sin(day / 9);
    const indoor = day % 2 === 0;
    out.push({
      id: `s${day}`, sport: day % 7 === 0 ? "run" : "bike", localDate: date, startedAt: `${date}T07:00:00Z`,
      durationSeconds: 2700 + Math.round((wave + 1) * 1800), environment: indoor ? "indoor" : "outdoor",
      tags: day % 5 === 0 ? ["intervals"] : ["endurance"], notes: day % 4 === 0 ? "Legs felt good" : "", hasTrack: !indoor,
      values: { power: 180 + Math.round(wave * 25 + (150 - day) / 6), heart_rate: 132 + Math.round(wave * 9), distance: 30 + Math.round(wave * 12), cadence: 86 + Math.round(wave * 4), speed: null },
    });
  }
  return out;
}

/** Dev-only: every visual at every allowed size with sample data, plus every module state (SPEC §5 checklist). */
export function VisualGalleryScreen() {
  const theme = useDesignerTheme();
  const { width } = useWindowDimensions();
  const sessions = useMemo(() => sampleSessions(), []);
  const capabilities = useMemo(() => deriveCapabilities(sessions, [{ metric: "heart_rate", zones: [120, 135, 150, 165] }]), [sessions]);
  const columnWidth = (Math.min(width, 520) - GRID.phone.padding * 2 - GRID.phone.gap) / 2;
  const box = (size: ModuleRef["size"]) => {
    const [cols, rows] = SIZE_SPANS[size].phone;
    return { width: cols * columnWidth + (cols - 1) * GRID.phone.gap, height: rows * GRID.phone.rowHeight + (rows - 1) * GRID.phone.gap };
  };
  const card = (module: ModuleRef, state: ModuleState | undefined, key: string) => <View key={key} style={[box(module.size), { marginBottom: 8 }]}>
    <ModuleCard module={module} state={state} style={{ flex: 1 }} />
  </View>;

  const base = starter(capabilities, "line", "power");
  const sample: ModuleRef = { id: "sample", size: "W", tier: "recipe", origin: "user", recipe: { ...base, visual: { ...base.visual, size: "W" } } };
  const states: { label: string; state: ModuleState | undefined; module?: ModuleRef }[] = [
    { label: "Loading", state: undefined },
    { label: "Ready", state: runModule({ module: sample, scope: { range: "P180D" }, capabilities, sessions, today: TODAY }) },
    { label: "No data", state: runModule({ module: sample, scope: { range: "P180D" }, capabilities, sessions: [], today: TODAY }) },
    { label: "Device missing", state: { kind: "device_missing", metric: "running_power", message: "Connect a device with running power", subtitle: "Running power · 90 days" } },
    { label: "Broken", state: { kind: "broken", message: "This module points at a metric that no longer exists.", subtitle: "" } },
    { label: "AI-made", state: runModule({ module: sample, scope: { range: "P180D" }, capabilities, sessions, today: TODAY }), module: { ...sample, origin: "ai" } },
  ];

  return <DesignerScreen>
    <TopBar back="Dashboards" onBack={() => router.back()} />
    <ScreenTitle>Visual gallery</ScreenTitle>
    <T size={12.5} color={theme.muted} style={{ marginTop: 4 }}>Development check: every visual at every size it allows, with sample data.</T>
    <Label style={{ marginTop: 18, marginBottom: 8 }}>States</Label>
    {states.map((item, index) => <View key={item.label}><T size={11.5} color={theme.muted}>{item.label}</T>{card(item.module ?? sample, item.state, `state${index}`)}</View>)}
    {VISUALS.map((visual) => {
      const recipe = starter(capabilities, visual.id, visual.accepts.includes("distribution") ? "heart_rate" : visual.id === "notes_tags" || visual.id === "calendar" ? "sessions" : "power");
      return <View key={visual.id}>
        <Label style={{ marginTop: 18, marginBottom: 8 }}>{`${visual.label} · ${visual.category}${visual.comingSoon ? " · coming soon" : ""}`}</Label>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: GRID.phone.gap }}>
          {visual.sizes.map((size) => {
            const module: ModuleRef = { id: `${visual.id}-${size}`, size, tier: "recipe", origin: "user", recipe: { ...recipe, visual: { ...recipe.visual, size } } };
            return card(module, runModule({ module, scope: { range: "P180D" }, capabilities, sessions, today: TODAY }), module.id);
          })}
        </View>
      </View>;
    })}
  </DesignerScreen>;
}
