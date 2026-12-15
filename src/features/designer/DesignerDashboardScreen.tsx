import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import type { DashboardScope, DesignerDashboard, ModuleRef, SizeKey } from "../../contracts/designer";
import { useDesignerTheme } from "../../design-system";
import {
  canAdd, DESIGNER_LIMITS, duplicate, saveDashboardEdit, moveBy, moveTo, rangeLabel, recipeRows, removeModule, resize,
  sizeDims, sportLabel, visualDef, visualKind, waitingDrafts, type FormFactor,
} from "../../domain/designer";
import { DashboardGrid } from "./DashboardGrid";
import { Arrow, Btn, Chip, DesignerScreen, Label, Pill, ScreenTitle, Sparkle, T, TopBar, UndoIcon, SampleBanner } from "./ui";
import { useDesigner } from "./useDesigner";

const SPORTS = [undefined, "cycling", "running", "swimming"] as const;
const RANGES = ["P28D", "P90D", "P180D", "P365D"] as const;
const SIZE_ORDER: readonly SizeKey[] = ["S", "W", "T", "L", "XL"];

export function DesignerDashboardScreen() {
  const params = useLocalSearchParams<{ id?: string; edit?: string; select?: string }>();
  const designer = useDesigner();
  const theme = useDesignerTheme();
  const { width } = useWindowDimensions();
  const tablet = width >= 900;
  const [previewChoice, setPreview] = useState<FormFactor | null>(null);
  const preview: FormFactor = tablet ? previewChoice ?? "tablet" : "phone";
  const dashboard = designer.data?.snapshot.dashboards.find((item) => item.id === params.id) ?? null;
  const [editing, setEditing] = useState(params.edit === "1");
  const [working, setWorking] = useState<readonly ModuleRef[] | null>(null);
  const [scope, setScope] = useState<DashboardScope | null>(null);
  const [stack, setStack] = useState<{ modules: readonly ModuleRef[]; scope: DashboardScope }[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(params.select ?? null);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // Adopt the saved dashboard as the working copy whenever a new version loads outside edit mode (derived state, no effect).
  const [syncedFrom, setSyncedFrom] = useState<typeof dashboard>(null);
  if (dashboard && dashboard !== syncedFrom && (!editing || working === null)) {
    setSyncedFrom(dashboard); setWorking(dashboard.modules); setScope(dashboard.scope);
    if (!editing) setStack([]);
  }

  if (!designer.data || !dashboard || !working || !scope) {
    return <DesignerScreen><TopBar back="Dashboards" onBack={() => router.back()} /><T color={theme.muted} style={{ marginTop: 24 }}>{designer.error ?? (designer.data ? "This dashboard is no longer available." : "Opening…")}</T></DesignerScreen>;
  }
  const drafts = waitingDrafts(designer.data.snapshot, new Date().toISOString(), dashboard.id);
  const modules = working;
  const selected = modules.find((m) => m.id === selectedId) ?? null;
  const changed = JSON.stringify(modules) !== JSON.stringify(dashboard.modules) || JSON.stringify(scope) !== JSON.stringify(dashboard.scope);

  const change = (next: readonly ModuleRef[], nextScope: DashboardScope = scope) => { setStack((s) => [...s, { modules, scope }].slice(-50)); setWorking(next); setScope(nextScope); setNotice(null); setInfo(null); };
  const undo = () => {
    const last = stack.at(-1);
    if (last) { setWorking(last.modules); setScope(last.scope); setStack((s) => s.slice(0, -1)); return; }
    const previous = designer.data!.snapshot.history[dashboard.id]?.at(-1);
    if (!previous) { setNotice("Nothing to undo."); return; }
    void designer.mutate((snapshot, now) => {
      const last = snapshot.history[dashboard.id]?.at(-1);
      if (!last) return snapshot;
      return {
        ...snapshot,
        dashboards: snapshot.dashboards.map((item) => item.id === dashboard.id ? { ...last, version: item.version + 1, updatedAt: now } : item),
        history: { ...snapshot.history, [dashboard.id]: (snapshot.history[dashboard.id] ?? []).slice(0, -1) },
      };
    }).then(() => { setWorking(null); setInfo(`Restored version ${previous.version}.`); });
  };
  const persist = async (): Promise<boolean> => {
    if (!changed) return true;
    // Save against the version editing started from; anything saved meanwhile is merged in, not lost.
    const base = syncedFrom ?? dashboard;
    let notes: readonly string[] = [];
    const saved = await designer.mutate((snapshot, now) => {
      const result = saveDashboardEdit(snapshot, base, { modules, scope }, now);
      notes = result.notes;
      return result.snapshot;
    });
    if (saved) { setStack([]); setWorking(null); setInfo(notes.length ? `Saved and merged: ${notes.join(" ")}` : null); }
    return !!saved;
  };
  const done = async () => { if (await persist()) { setEditing(false); setSelectedId(null); } };
  const cancel = () => { setWorking(dashboard.modules); setScope(dashboard.scope); setStack([]); setEditing(false); setSelectedId(null); };
  const go = async (path: string) => { if (editing && !(await persist())) return; router.push(path as never); };
  const addModule = () => {
    const full = canAdd(modules, "S");
    if (full) { setNotice(full); return; }
    void go(`/designer-add?id=${dashboard.id}`);
  };
  const setSize = (size: SizeKey) => {
    if (!selected) return;
    if (size === "XL" && selected.size !== "XL" && modules.filter((m) => m.size === "XL").length >= DESIGNER_LIMITS.xlPerDashboard) { setNotice(`At most ${DESIGNER_LIMITS.xlPerDashboard} XL modules per dashboard.`); return; }
    change(resize(modules, selected.id, size));
  };
  const allowed = selected ? (selected.recipe ? visualDef(selected.recipe.visual.type).sizes : (["L", "XL"] as const)) : [];
  const gridForm: FormFactor = tablet ? preview : "phone";
  const sizes = SIZE_ORDER.filter((size) => gridForm === "tablet" || size !== "XL");

  const grid = (gridWidth: number) => <DashboardGrid modules={modules} scope={scope} form={gridForm} width={gridWidth} editing={editing} selectedId={selectedId} drafts={editing ? drafts : []}
    stateOf={designer.stateOf} onSelect={setSelectedId} onReorder={(id, index) => change(moveTo(modules, id, index))} onResize={(id, size) => change(resize(modules, id, size))}
    onAdd={designer.readOnly ? undefined : addModule} onReviewDraft={(draft) => void go(`/designer-draft?draft=${draft.id}`)} onDragActive={setDragging}
    onFix={designer.readOnly ? undefined : (module) => void go(`/designer-builder?id=${dashboard.id}&module=${module.id}`)} onRemove={designer.readOnly ? undefined : (module) => change(removeModule(modules, module.id))} />;

  const sizePicker = selected ? <>
    <Label style={{ marginTop: 12 }}>Size</Label>
    <View style={{ flexDirection: "row", gap: 6, marginTop: 6 }}>
      {sizes.map((size) => {
        const ok = allowed.includes(size), on = selected.size === size;
        return <Pressable key={size} accessibilityRole="button" accessibilityLabel={`Size ${size}, ${sizeDims(size, gridForm)}${ok ? "" : ", not available for this visual"}`} accessibilityState={{ selected: on, disabled: !ok }} disabled={!ok} onPress={() => setSize(size)}
          style={[styles.size, on ? { backgroundColor: theme.accent, borderColor: theme.accent } : ok ? { backgroundColor: theme.ground, borderColor: theme.control } : { backgroundColor: theme.disabledBg, borderColor: theme.disabledBorder, borderStyle: "dashed" }]}>
          <T size={13} weight={600} color={on ? theme.onAccent : ok ? theme.ink : theme.disabledText}>{size}</T>
          <T size={10.5} color={on ? theme.onAccent : ok ? theme.ink : theme.disabledText}>{sizeDims(size, gridForm)}</T>
        </Pressable>;
      })}
    </View>
    <T size={11.5} color={theme.muted} style={{ marginTop: 8 }}>Allowed for this module: {allowed.filter((s) => gridForm === "tablet" || s !== "XL").join(", ")}. Sizes the visual can’t fill stay locked.{gridForm === "tablet" && allowed.includes("XL") ? " XL (4 × 2) exists on tablet only; the phone shows it as L." : ""}</T>
  </> : null;
  const kind = selected?.recipe ? visualKind(selected.recipe) : selected?.tier === "sandbox" ? "Sandbox · experimental" : "";

  if (tablet) {
    const gridWidth = Math.max(320, width - 220 - 290 - 48 - 32);
    const phoneWidth = Math.min(gridWidth, 358);
    return <SafeAreaView edges={["top", "left", "right", "bottom"]} style={{ flex: 1, backgroundColor: theme.ground }}>
      <View style={[styles.tabletHeader, { borderColor: theme.line }]}>
        <Pressable accessibilityRole="link" onPress={() => router.back()}><T size={14}>‹ Dashboards</T></Pressable>
        <T display size={24} style={{ marginLeft: 16 }}>{dashboard.name}</T>
        <T size={12.5} color={theme.muted} style={{ marginLeft: 12 }}>{sportLabel(scope.sport)} · {rangeLabel(scope.range).toLowerCase()} · {scope.devices?.length ? scope.devices.join(", ") : "all devices"}</T>
        {designer.sample ? <View style={{ marginLeft: 10, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: theme.draftBadgeBg }}><T size={10.5} upper weight={600} color={theme.draftIcon}>Sample data</T></View> : null}
        <View style={{ flex: 1 }} />
        {editing ? <View style={[styles.formToggle, { backgroundColor: theme.segment }]}>
          {(["phone", "tablet"] as const).map((form) => <Pressable key={form} accessibilityRole="button" accessibilityState={{ selected: preview === form }} onPress={() => setPreview(form)} style={[styles.formItem, preview === form ? { backgroundColor: theme.surface } : null]}><T size={12.5} weight={preview === form ? 600 : 400}>{form === "phone" ? "Phone · 2 col" : "Tablet · 4 col"}</T></Pressable>)}
        </View> : null}
        {editing ? <><Btn kind="ghost" label="Undo" onPress={undo} /><Btn kind="ghost" label="Cancel" onPress={cancel} /><Btn kind="primary" label="Done" height={38} onPress={() => void done()} disabled={designer.busy} style={{ paddingHorizontal: 18 }} /></>
          : <><Btn kind="ghost" label="Share" onPress={() => router.push(`/designer-templates?share=${dashboard.id}` as never)} /><Btn kind="primary" label="Edit layout" height={38} disabled={designer.readOnly} onPress={() => setEditing(true)} style={{ paddingHorizontal: 18 }} /></>}
      </View>
      <View style={{ flex: 1, flexDirection: "row" }}>
        {editing ? <ScrollView style={[styles.palette, { borderColor: theme.line }]} contentContainerStyle={{ padding: 12 }}>
          <Pressable onPress={addModule} style={[styles.search, { borderColor: theme.line, backgroundColor: theme.surface }]}><T size={13} color={theme.muted}>Search visuals</T></Pressable>
          <T size={10.5} upper color={theme.muted} style={styles.pk}>Drag onto the grid</T>
          {["Numbers", "Trends", "Zones & distribution", "Relationships & sessions", "Notes & tags"].map((category) => <Pressable key={category} accessibilityRole="button" onPress={() => void go(`/designer-add?id=${dashboard.id}&category=${encodeURIComponent(category)}`)} style={styles.pal}>
            <View style={[styles.ik, { backgroundColor: theme.accentSoft }]}><View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: theme.accent }} /></View><T size={13}>{category}</T>
          </Pressable>)}
          <T size={10.5} upper color={theme.muted} style={styles.pk}>Waiting for you</T>
          <Pressable accessibilityRole="button" onPress={() => void go(drafts[0] ? `/designer-draft?draft=${drafts[0].id}` : "/designer-ai")} style={styles.pal}>
            <View style={[styles.ik, { backgroundColor: theme.draftBadgeBg }]}><Sparkle color={theme.draftIcon} size={14} /></View><T size={13} style={{ flex: 1 }}>AI drafts</T><T size={12} weight={600} color={theme.draftText}>{drafts.length}</T>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => void go(`/designer-builder?id=${dashboard.id}`)} style={styles.pal}>
            <View style={[styles.ik, { backgroundColor: theme.accentSoft }]}><View style={{ width: 10, height: 2, backgroundColor: theme.accent }} /></View><T size={13}>Build from a metric</T>
          </Pressable>
        </ScrollView> : null}
        <ScrollView scrollEnabled={!dragging} style={{ flex: 1 }} contentContainerStyle={{ padding: 24 }}>
          {editing ? <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 10 }}>
            <T size={11.5} color={theme.muted}>{gridForm === "tablet" ? "4 columns · rows of 84 px · 10 px gaps" : "2 columns · rows of 84 px · 8 px gaps"}</T>
            <T size={11.5} color={theme.muted}>{gridForm === "tablet" ? "The phone shows the same order in 2 columns" : "Same order as the tablet"}</T>
          </View> : null}
          {notice ? <T size={12.5} color={theme.error} style={{ marginBottom: 8 }}>{notice}</T> : null}
          {info ? <T size={12.5} color={theme.accent} style={{ marginBottom: 8 }}>{info}</T> : null}
          {grid(gridForm === "tablet" ? (editing ? gridWidth : width - 48) : phoneWidth)}
        </ScrollView>
        {editing ? <ScrollView style={[styles.inspector, { borderColor: theme.line, backgroundColor: theme.surface }]} contentContainerStyle={{ padding: 16 }}>
          <Label>Selected</Label>
          {selected ? <>
            <T size={17} weight={600} style={{ marginTop: 4 }}>{selected.recipe?.title ?? selected.sandbox?.title}</T>
            <T size={12} color={theme.muted}>{kind} · {selected.tier === "recipe" ? "recipe module" : "sandbox module"}</T>
            <View style={{ marginTop: 10 }}>
              {selected.recipe ? recipeRows(selected.recipe, scope, designer.data.capabilities).map((row) => <View key={row.key} style={[styles.ir, { borderColor: theme.divider }]}><T size={12.5} color={theme.muted} style={{ width: 96 }}>{row.label}</T><T size={12.5} style={{ flex: 1 }}>{row.value}</T></View>) : null}
              {selected.recipe?.visual.colorBy ? <View style={[styles.ir, { borderColor: theme.divider }]}><T size={12.5} color={theme.muted} style={{ width: 96 }}>Colour by</T><T size={12.5} style={{ flex: 1 }}>{selected.recipe.visual.colorBy === "month" ? "Month · light to dark" : selected.recipe.visual.colorBy}</T></View> : null}
              {selected.recipe?.visual.type === "scatter" ? <View style={[styles.ir, { borderColor: theme.divider }]}><T size={12.5} color={theme.muted} style={{ width: 96 }}>Trend line</T><T size={12.5} style={{ flex: 1 }}>{selected.recipe.visual.trendLine ? "On · straight fit" : "Off"}</T></View> : null}
            </View>
            {sizePicker}
            <View style={{ flexDirection: "row", gap: 6, marginTop: 12 }}>
              <Btn label="Edit recipe" style={{ flex: 1 }} onPress={() => void go(`/designer-builder?id=${dashboard.id}&module=${selected.id}`)} disabled={selected.tier !== "recipe"} />
              <Btn label="Duplicate" style={{ flex: 1 }} onPress={() => change(duplicate(modules, selected.id))} />
              <Btn kind="danger" label="Remove" onPress={() => { change(removeModule(modules, selected.id)); setSelectedId(null); }} />
            </View>
          </> : <T size={12.5} color={theme.muted} style={{ marginTop: 8 }}>Tap a module to see its recipe and size.</T>}
        </ScrollView> : null}
      </View>
    </SafeAreaView>;
  }

  const contentWidth = width - 32;
  return <DesignerScreen scrollEnabled={!dragging} footer={editing ? <View style={styles.actions}>
    <Btn kind="ground" label="Cancel" height={50} size={15} style={{ flex: 1 }} onPress={cancel} />
    <Btn testID="dashboard-add-module" label="Add module" height={50} size={15} style={{ flex: 1.25 }} onPress={addModule} />
    <Btn testID="dashboard-done" kind="primary" label="Done" height={50} size={15} style={{ flex: 1 }} disabled={designer.busy} onPress={() => void done()} />
  </View> : undefined}>
    <TopBar back="Dashboards" onBack={() => editing && changed ? setNotice("Tap Done to keep your changes or Cancel to discard them.") : router.back()} right={editing
      ? <Pressable accessibilityRole="button" onPress={undo} style={styles.undo}><UndoIcon color={theme.ink} /><T size={14}>Undo</T></Pressable>
      : <View style={{ flexDirection: "row" }}>
          <Btn kind="ghost" label="Share" onPress={() => router.push(`/designer-templates?share=${dashboard.id}` as never)} />
          <Btn testID="dashboard-edit" kind="ghost" label="Edit" disabled={designer.readOnly} onPress={() => setEditing(true)} />
        </View>} />
    <ScreenTitle>{dashboard.name}</ScreenTitle>
    <T size={13} color={theme.muted} style={{ marginTop: 4 }}>{editing ? "Editing layout · tap to select, drag to move, corner to resize" : `${modules.length} modules · ${sportLabel(scope.sport)} · ${rangeLabel(scope.range).toLowerCase()}`}</T>
    {designer.sample ? <SampleBanner /> : null}
    {editing ? <View style={styles.scope}>
      <T size={11} upper color={theme.muted} style={{ marginRight: 2 }}>Scope</T>
      <Chip label={sportLabel(scope.sport)} /><Chip label={rangeLabel(scope.range)} /><Chip label={scope.devices?.length ? scope.devices.join(", ") : "All devices"} />
      <Pressable accessibilityRole="button" onPress={() => setScopeOpen(!scopeOpen)} hitSlop={8}><T size={12.5} color={theme.accent} style={{ paddingHorizontal: 4, paddingVertical: 6 }}>{scopeOpen ? "Close" : "Edit"}</T></Pressable>
    </View> : null}
    {editing && scopeOpen ? <ScopeEditor scope={scope} onChange={(next) => change(modules, next)} /> : null}
    {notice ? <T size={12.5} color={theme.error} style={{ marginTop: 10 }}>{notice}</T> : null}
    {info ? <T size={12.5} color={theme.accent} style={{ marginTop: 10 }} accessibilityLiveRegion="polite">{info}</T> : null}
    {designer.error ? <T size={12.5} color={theme.error} style={{ marginTop: 10 }}>{designer.error}</T> : null}
    <View style={{ marginTop: 14 }}>{grid(contentWidth)}</View>
    {editing && selected ? <View style={[styles.panel, { backgroundColor: theme.surface, borderColor: theme.line }]}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <T size={14.5} weight={600} numberOfLines={1} style={{ flex: 1 }}>{selected.recipe?.title ?? selected.sandbox?.title}</T>
        <T size={12} color={theme.muted}>{kind}</T>
      </View>
      {sizePicker}
      <View style={{ flexDirection: "row", gap: 6, marginTop: 12 }}>
        <Btn label="Edit data" style={{ flex: 1 }} disabled={selected.tier !== "recipe"} onPress={() => void go(`/designer-builder?id=${dashboard.id}&module=${selected.id}`)} />
        <Btn label="Duplicate" style={{ flex: 1 }} onPress={() => change(duplicate(modules, selected.id))} />
        <Btn accessibilityLabel="Move up" style={{ width: 44 }} onPress={() => change(moveBy(modules, selected.id, -1))}><Arrow up color={theme.ink} /></Btn>
        <Btn accessibilityLabel="Move down" style={{ width: 44 }} onPress={() => change(moveBy(modules, selected.id, 1))}><Arrow up={false} color={theme.ink} /></Btn>
        <Btn kind="danger" label="Remove" onPress={() => { change(removeModule(modules, selected.id)); setSelectedId(null); }} />
      </View>
    </View> : null}
    {!editing ? <View style={{ marginTop: 16, gap: 8 }}>
      {drafts.length ? <Pressable accessibilityRole="button" onPress={() => router.push(`/designer-draft?draft=${drafts[0]!.id}` as never)} style={[styles.draftRow, { borderColor: theme.draftBorder, backgroundColor: theme.draftBg }]}>
        <Sparkle color={theme.draftIcon} /><T size={13} style={{ flex: 1 }}>{drafts.length} draft{drafts.length > 1 ? "s" : ""} waiting for review</T><T size={13} weight={600} color={theme.accent}>Review</T>
      </Pressable> : null}
      <PinToggle dashboard={dashboard} disabled={designer.readOnly || designer.busy} onToggle={(pinned) => void designer.mutate((snapshot) => ({ ...snapshot, dashboards: snapshot.dashboards.map((item) => item.id === dashboard.id ? { ...item, pinnedInJournal: pinned } : item) }))} />
      <Pressable testID="dashboard-history" accessibilityRole="button" onPress={() => router.push(`/designer-history?id=${dashboard.id}` as never)} style={[styles.draftRow, { borderColor: theme.line, backgroundColor: theme.surface, borderStyle: "solid" }]}>
        <T size={13} style={{ flex: 1 }}>Version history</T><T size={13} color={theme.muted}>v{dashboard.version} · {(designer.data?.snapshot.history[dashboard.id] ?? []).length} earlier</T>
      </Pressable>
    </View> : null}
  </DesignerScreen>;
}

function PinToggle({ dashboard, disabled, onToggle }: { dashboard: DesignerDashboard; disabled: boolean; onToggle: (pinned: boolean) => void }) {
  const theme = useDesignerTheme();
  return <Pressable accessibilityRole="switch" accessibilityState={{ checked: dashboard.pinnedInJournal, disabled }} disabled={disabled} onPress={() => onToggle(!dashboard.pinnedInJournal)} style={[styles.draftRow, { borderColor: theme.line, backgroundColor: theme.surface, borderStyle: "solid" }]}>
    <T size={13} style={{ flex: 1 }}>Pinned in Journal</T><T size={13} weight={600} color={dashboard.pinnedInJournal ? theme.accent : theme.muted}>{dashboard.pinnedInJournal ? "On" : "Off"}</T>
  </Pressable>;
}

function ScopeEditor({ scope, onChange }: { scope: DashboardScope; onChange: (scope: DashboardScope) => void }) {
  const theme = useDesignerTheme();
  return <View style={[styles.panel, { backgroundColor: theme.surface, borderColor: theme.line, marginTop: 10 }]}>
    <Label>Sport</Label>
    <View style={styles.wrap}>{SPORTS.map((sport) => <Pill key={sport ?? "all"} height={36} label={sportLabel(sport)} on={scope.sport === sport} onPress={() => onChange({ ...scope, sport })} />)}</View>
    <Label style={{ marginTop: 12 }}>Time range</Label>
    <View style={styles.wrap}>{RANGES.map((range) => <Pill key={range} height={36} label={rangeLabel(range)} on={scope.range === range} onPress={() => onChange({ ...scope, range })} />)}</View>
    <T size={11.5} color={theme.muted} style={{ marginTop: 8 }}>Every module inherits this scope unless its recipe sets its own range.</T>
  </View>;
}

const styles = StyleSheet.create({
  undo: { height: 44, paddingHorizontal: 10, flexDirection: "row", alignItems: "center", gap: 6 },
  scope: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 14 },
  panel: { marginTop: 16, borderWidth: 1, borderRadius: 14, padding: 14 },
  size: { flex: 1, height: 48, borderRadius: 9, borderWidth: 1, alignItems: "center", justifyContent: "center", gap: 1 },
  actions: { flexDirection: "row", gap: 8 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 },
  draftRow: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 10, borderWidth: 1.5, borderStyle: "dashed" },
  tabletHeader: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 24, height: 64, borderBottomWidth: 1 },
  formToggle: { flexDirection: "row", borderRadius: 8, padding: 2, marginRight: 8 },
  formItem: { height: 32, paddingHorizontal: 12, borderRadius: 6, justifyContent: "center" },
  palette: { width: 220, flexGrow: 0, borderRightWidth: 1 },
  inspector: { width: 290, flexGrow: 0, borderLeftWidth: 1 },
  search: { height: 38, borderWidth: 1, borderRadius: 8, justifyContent: "center", paddingHorizontal: 10 },
  pk: { marginTop: 14, marginBottom: 4, marginHorizontal: 8, letterSpacing: 0.6 },
  pal: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 40, paddingHorizontal: 8, borderRadius: 8 },
  ik: { width: 26, height: 26, borderRadius: 6, alignItems: "center", justifyContent: "center" },
  ir: { flexDirection: "row", gap: 8, paddingVertical: 8, borderTopWidth: 1 },
});

