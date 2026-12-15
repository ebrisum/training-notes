import React, { useMemo, useState } from "react";
import { Alert, Pressable, StyleSheet, TextInput, useWindowDimensions, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import type { Capability, EmptyBehaviour, GroupBy, MeasureFn, ModuleRef, Recipe, SizeKey, VisualId } from "../../contracts/designer";
import { useDesignerTheme } from "../../design-system";
import {
  autoSubtitle, DESIGNER_LIMITS, deriveShape, durationLabel, insertModule, pushVersion, MEASURE_LABELS, metricLabel, moduleId,
  rangeLabel, sessionsLabel, sizeDims, sportLabel, validateRecipe, visualBlocker, visualDef, VISUALS, whereLabel,
} from "../../domain/designer";
import { ModuleCard } from "./ModuleCard";
import { Btn, DesignerScreen, Label, Pill, ScreenTitle, Segmented, T, TopBar, useFont } from "./ui";
import { useDesigner } from "./useDesigner";

const NUMERIC_FNS: readonly MeasureFn[] = ["mean", "time_weighted_mean", "sum", "median", "min", "max", "percentile", "count", "latest", "ratio", "distribution", "time_in_zones", "rolling_mean", "change_vs_previous"];
const RANGES = ["P7D", "P28D", "P90D", "P180D", "P365D"] as const;
const DURATIONS = [undefined, "PT30M", "PT45M", "PT60M", "PT90M"] as const;

export function starter(capabilities: readonly Capability[], visual?: string, metric?: string): Recipe {
  const main = capabilities.find((c) => c.metric === metric) ?? capabilities.find((c) => c.metric === "power") ?? capabilities.find((c) => c.metric === "duration")!;
  const numeric = main.type === "number_series";
  const type = (visual && VISUALS.some((v) => v.id === visual) ? visual : numeric ? "line" : "notes_tags") as VisualId;
  const def = visualDef(type);
  const byShape = def.accepts.includes("period_series") ? { by: "month" as GroupBy } : def.accepts.includes("pair_per_session") ? { by: "session" as GroupBy } : undefined;
  const fn: MeasureFn = !numeric ? "count" : def.accepts.includes("distribution") && !def.accepts.includes("value") ? "distribution" : main.aggregation === "mean_only" ? "time_weighted_mean" : "sum";
  const metric2 = def.requires?.includes("two_metrics") ? capabilities.find((c) => c.metric === "heart_rate" && c.metric !== main.metric)?.metric : undefined;
  return {
    schema: "module.recipe/1", title: (main.label ?? main.metric).slice(0, DESIGNER_LIMITS.titleMax),
    data: { metric: main.metric, ...(metric2 ? { metric2 } : {}) }, measure: { fn }, ...(byShape ? { group: { ...byShape, range: "P180D" } } : { group: { range: "P90D" } }),
    ...(type === "goal_ring" ? { goal: 10 } : {}),
    visual: { type, size: def.sizes.includes("L") ? "L" : def.sizes.includes("W") ? "W" : def.sizes[0]! }, empty: "gap",
  };
}

type RowKey = "metric" | "metric2" | "measure" | "sessions" | "where" | "range" | null;

/** Manual builder (screens/Builder.dc.html). Produces a Recipe and runs it through the same validator as AI drafts. */
export function BuilderScreen() {
  const params = useLocalSearchParams<{ id?: string; module?: string; visual?: string; metric?: string; draft?: string }>();
  const designer = useDesigner();
  const theme = useDesignerTheme();
  const font = useFont();
  const { width } = useWindowDimensions();
  const tablet = width >= 900;
  const dashboard = designer.data?.snapshot.dashboards.find((item) => item.id === params.id);
  const capabilities = useMemo(() => designer.data?.capabilities ?? [], [designer.data]);
  const editing = dashboard?.modules.find((m) => m.id === params.module);
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [open, setOpen] = useState<RowKey>(null);
  const [unitDraft, setUnitDraft] = useState({ label: "", unit: "", zones: "" });
  if (!recipe && designer.data && capabilities.length) {
    const fromDraft = designer.data.snapshot.drafts.find((d) => d.id === params.draft)?.module?.recipe;
    setRecipe(editing?.recipe ?? fromDraft ?? starter(capabilities, params.visual, params.metric));
  }

  if (!designer.data || !recipe) return <DesignerScreen><TopBar back="Add module" onBack={() => router.back()} /><T color={theme.muted} style={{ marginTop: 24 }}>{designer.error ?? "Opening…"}</T></DesignerScreen>;
  const scope = dashboard?.scope ?? { range: "P90D" };
  const update = (patch: Partial<Recipe>) => setRecipe((current) => current ? { ...current, ...patch } as Recipe : current);
  const main = capabilities.find((c) => c.metric === recipe.data.metric);
  const shape = deriveShape(recipe, capabilities);
  const def = visualDef(recipe.visual.type);
  const others = (dashboard?.modules ?? []).filter((m) => m.id !== editing?.id);
  const validation = validateRecipe(recipe, { capabilities, modules: others, adding: !editing, editingId: editing?.id });
  const previewModule: ModuleRef = { id: "preview", size: recipe.visual.size, tier: "recipe", recipe, origin: "user" };
  const previewState = designer.stateOf(previewModule, scope);
  const numericCaps = capabilities.filter((c) => c.type === "number_series" || c.type === "daily_value");
  const allowedFns = main && (main.type === "number_series" || main.type === "daily_value") ? NUMERIC_FNS.filter((fn) => !(fn === "sum" && main.aggregation === "mean_only") && !(fn === "time_in_zones" && !main.zones?.length)) : (["count"] as MeasureFn[]);
  const sizes: SizeKey[] = tablet ? ["S", "W", "T", "L", "XL"] : ["S", "W", "T", "L"];
  const unknownUnit = main && main.type === "number_series" && !main.unit && main.metric !== "sessions";

  const setVisual = (type: VisualId) => {
    const next = visualDef(type);
    const size = next.sizes.includes(recipe.visual.size) ? recipe.visual.size : next.sizes.includes("W") ? "W" : next.sizes[0]!;
    update({ visual: { ...recipe.visual, type, size }, ...(type === "goal_ring" && recipe.goal === undefined ? { goal: 10 } : {}) });
  };
  const setGroup = (by: GroupBy | undefined) => update({ group: { ...(by ? { by } : {}), ...(recipe.group?.range ? { range: recipe.group.range } : {}) }, ...(by !== "day" && recipe.measure.fn === "rolling_mean" ? { measure: { fn: "mean" } } : {}) });
  const row = (key: Exclude<RowKey, null>, label: string, value: string, first = false) => <Pressable key={key} accessibilityRole="button" accessibilityState={{ expanded: open === key }} accessibilityLabel={`${label}: ${value}`} onPress={() => setOpen(open === key ? null : key)} style={[styles.rr, { borderTopWidth: first ? 0 : 1, borderColor: theme.divider }]}>
    <T size={12.5} color={theme.muted} style={styles.rk}>{label}</T><T size={13.5} style={styles.rv} numberOfLines={2}>{value}</T>
  </Pressable>;
  const choices = (children: React.ReactNode) => <View style={[styles.choices, { borderColor: theme.divider, backgroundColor: theme.ground }]}>{children}</View>;

  const save = async () => {
    if (!validation.ok || !dashboard) return;
    if (unknownUnit && (unitDraft.label || unitDraft.unit) || unitDraft.zones) await saveMetricSetting();
    let note: string | null = null;
    const saved = await designer.mutate((snapshot, now) => {
      // Always build on the latest saved dashboard, so drafts approved meanwhile stay.
      const latest = snapshot.dashboards.find((item) => item.id === dashboard.id);
      if (!latest) throw new Error("This dashboard was removed while you were editing.");
      const stillThere = editing ? latest.modules.find((m) => m.id === editing.id) : undefined;
      if (editing && !stillThere) note = "The module you edited was removed meanwhile, so it was added again.";
      const module: ModuleRef = stillThere ? { ...stillThere, size: recipe.visual.size, recipe } : { id: moduleId(recipe.title, latest.modules.map((m) => m.id)), size: recipe.visual.size, tier: "recipe", recipe, origin: "user" };
      const modules = stillThere ? latest.modules.map((m) => m.id === stillThere.id ? module : m) : insertModule(latest.modules, module, recipe.placement);
      const next = pushVersion(snapshot, latest, { ...latest, modules, version: latest.version + 1, updatedAt: now });
      return { ...next, drafts: params.draft ? next.drafts.filter((d) => d.id !== params.draft) : next.drafts };
    });
    if (saved && note) Alert.alert("Saved", note);
    if (saved) router.dismissTo(`/designer?id=${dashboard.id}&edit=1` as never);
  };
  const saveMetricSetting = () => designer.mutate((snapshot) => {
    const zones = unitDraft.zones.split(/[,\s]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
    const current = snapshot.metricSettings.find((s) => s.metric === recipe.data.metric);
    const next = { metric: recipe.data.metric, ...(current ?? {}), ...(unitDraft.label ? { label: unitDraft.label.trim().slice(0, 32) } : {}), ...(unitDraft.unit ? { unit: unitDraft.unit.trim().slice(0, 12) } : {}), ...(zones.length ? { zones } : {}) };
    return { ...snapshot, metricSettings: [...snapshot.metricSettings.filter((s) => s.metric !== recipe.data.metric), next] };
  });

  return <DesignerScreen footer={<View style={{ flexDirection: "row", gap: 8 }}>
    <Btn label="Cancel" height={50} size={15} style={{ flex: 1 }} onPress={() => router.back()} />
    <Btn testID="builder-save" kind="primary" label={editing ? "Save changes" : "Add to dashboard"} height={50} size={15} style={{ flex: 1.6 }} disabled={!validation.ok || !dashboard || designer.readOnly || designer.busy} onPress={() => void save()} />
  </View>}>
    <TopBar back={editing ? dashboard?.name ?? "Dashboard" : "Add module"} onBack={() => router.back()} right={<T size={12} color={theme.muted}>Calculated on this phone</T>} />
    <ScreenTitle>{editing ? "Edit module" : "New module"}</ScreenTitle>

    <View style={[styles.preview, { height: recipe.visual.size === "S" ? 120 : recipe.visual.size === "W" ? 130 : 196 }]}>
      <ModuleCard module={previewModule} state={previewState} style={{ borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12 }} />
    </View>
    {!validation.ok ? <T size={12} color={theme.error} style={{ marginTop: 8 }}>{validation.message}</T> : null}

    <Label style={styles.lab}>Title</Label>
    <TextInput accessibilityLabel="Module title" value={recipe.title} maxLength={DESIGNER_LIMITS.titleMax} onChangeText={(title) => update({ title })} style={[styles.input, font(400), { borderColor: theme.line, backgroundColor: theme.surface, color: theme.ink }]} />
    <T size={11} color={theme.muted} style={{ marginTop: 4 }}>{[...recipe.title].length}/{DESIGNER_LIMITS.titleMax} · the subtitle is written for you: {autoSubtitle(recipe, scope, capabilities)}</T>

    <Label style={styles.lab}>Recipe</Label>
    <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.line }]}>
      {row("metric", "Metric", `${metricLabel(recipe.data.metric, capabilities)}${main?.unit ? ` · ${main.unit}` : main?.type === "number_series" ? " · unknown unit" : ""}${main?.sampleRate === "1Hz" ? " · per second" : ""}`, true)}
      {open === "metric" ? choices(<View style={styles.wrap}>{capabilities.map((c) => <Pill key={c.metric} height={36} label={c.label ?? c.metric} on={c.metric === recipe.data.metric} onPress={() => { update({ data: { ...recipe.data, metric: c.metric }, measure: { fn: c.type === "number_series" ? (c.aggregation === "mean_only" ? "time_weighted_mean" : "sum") : "count" } }); setUnitDraft({ label: "", unit: "", zones: "" }); }} />)}</View>) : null}
      {unknownUnit ? choices(<View style={{ gap: 6 }}>
        <T size={12} color={theme.draftText}>{main!.metric} has no unit yet. Name it to use it like any other metric.</T>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <TextInput accessibilityLabel="Name for this field" placeholder="Name, e.g. Core temperature" placeholderTextColor={theme.muted} value={unitDraft.label} onChangeText={(label) => setUnitDraft({ ...unitDraft, label })} style={[styles.input, font(400), { flex: 2, borderColor: theme.line, backgroundColor: theme.surface, color: theme.ink }]} />
          <TextInput accessibilityLabel="Unit" placeholder="Unit, e.g. °C" placeholderTextColor={theme.muted} value={unitDraft.unit} onChangeText={(unit) => setUnitDraft({ ...unitDraft, unit })} style={[styles.input, font(400), { flex: 1, borderColor: theme.line, backgroundColor: theme.surface, color: theme.ink }]} />
        </View>
        <Btn label="Save name and unit" onPress={() => void saveMetricSetting()} disabled={!unitDraft.label && !unitDraft.unit} />
      </View>) : null}
      {row("metric2", "2nd metric", recipe.data.metric2 ? metricLabel(recipe.data.metric2, capabilities) : "None")}
      {open === "metric2" ? choices(<View style={styles.wrap}>
        <Pill height={36} label="None" on={!recipe.data.metric2} onPress={() => update({ data: { ...recipe.data, metric2: undefined } as Recipe["data"] })} />
        {numericCaps.filter((c) => c.metric !== recipe.data.metric).map((c) => <Pill key={c.metric} height={36} label={c.label ?? c.metric} on={c.metric === recipe.data.metric2} onPress={() => update({ data: { ...recipe.data, metric2: c.metric } })} />)}
      </View>) : null}
      {row("measure", "Measure", recipe.measure.fn === "percentile" ? `${recipe.measure.p ?? 90}th percentile` : MEASURE_LABELS[recipe.measure.fn] ?? recipe.measure.fn)}
      {open === "measure" ? choices(<>
        <View style={styles.wrap}>{allowedFns.map((fn) => <Pill key={fn} height={36} label={MEASURE_LABELS[fn]!} on={recipe.measure.fn === fn} onPress={() => update({ measure: { fn, ...(fn === "percentile" ? { p: 90 } : {}), ...(fn === "rolling_mean" ? { window: "P28D" } : {}) }, ...(fn === "rolling_mean" ? { group: { by: "day", range: recipe.group?.range ?? "P90D" } } : {}) })} />)}</View>
        {main?.type === "number_series" ? <View style={{ marginTop: 8, gap: 6 }}>
          <T size={12} color={theme.muted}>Zone thresholds for {metricLabel(main.metric, capabilities).toLowerCase()}{main.zones?.length ? `: ${main.zones.join(", ")}` : " (none yet)"}</T>
          <View style={{ flexDirection: "row", gap: 6 }}>
            <TextInput accessibilityLabel="Zone thresholds" placeholder="e.g. 120, 140, 155, 170" placeholderTextColor={theme.muted} value={unitDraft.zones} onChangeText={(zones) => setUnitDraft({ ...unitDraft, zones })} style={[styles.input, font(400), { flex: 1, borderColor: theme.line, backgroundColor: theme.surface, color: theme.ink }]} />
            <Btn label="Set zones" onPress={() => void saveMetricSetting()} disabled={!unitDraft.zones.trim()} />
          </View>
        </View> : null}
      </>) : null}
      {row("sessions", "Sessions", `${sportLabel(recipe.data.sessions?.sport ?? scope.sport)} · ${recipe.data.sessions?.environment && recipe.data.sessions.environment !== "any" ? recipe.data.sessions.environment : "indoor & outdoor"}${recipe.data.sessions?.minDuration ? ` · ≥ ${durationLabel(recipe.data.sessions.minDuration)}` : ""}`)}
      {open === "sessions" ? choices(<>
        <View style={styles.wrap}>{[undefined, "cycling", "running", "swimming"].map((sport) => <Pill key={sport ?? "scope"} height={36} label={sport ? sportLabel(sport) : `Dashboard (${sportLabel(scope.sport)})`} on={recipe.data.sessions?.sport === sport} onPress={() => update({ data: { ...recipe.data, sessions: { ...recipe.data.sessions, sport } } })} />)}</View>
        <View style={[styles.wrap, { marginTop: 6 }]}>{(["any", "indoor", "outdoor"] as const).map((environment) => <Pill key={environment} height={36} label={environment === "any" ? "Indoor & outdoor" : environment[0]!.toUpperCase() + environment.slice(1)} on={(recipe.data.sessions?.environment ?? "any") === environment} onPress={() => update({ data: { ...recipe.data, sessions: { ...recipe.data.sessions, environment: environment === "any" ? undefined : environment } } })} />)}</View>
        <View style={[styles.wrap, { marginTop: 6 }]}>{DURATIONS.map((minDuration) => <Pill key={minDuration ?? "none"} height={36} label={minDuration ? `≥ ${durationLabel(minDuration)}` : "Any length"} on={recipe.data.sessions?.minDuration === minDuration} onPress={() => update({ data: { ...recipe.data, sessions: { ...recipe.data.sessions, minDuration } } })} />)}</View>
        <T size={11} color={theme.muted} style={{ marginTop: 6 }}>{sessionsLabel(recipe, scope)}</T>
      </>) : null}
      {row("where", "Only when", whereLabel(recipe, capabilities) ?? "Always")}
      {open === "where" ? choices(<WhereEditor recipe={recipe} capabilities={numericCaps} onChange={(where) => update({ data: { ...recipe.data, where } as Recipe["data"] })} />) : null}
      <View style={[styles.rr, { borderTopWidth: 1, borderColor: theme.divider }]}>
        <T size={12.5} color={theme.muted} style={styles.rk}>Group by</T>
        <View style={{ flex: 1, alignItems: "flex-end" }}>
          <View style={{ width: 236 }}><Segmented height={34} value={(recipe.group?.by ?? "none") as string} onChange={(key) => setGroup(key === "none" ? undefined : key as GroupBy)}
            options={[{ key: "none", label: "None" }, { key: "week", label: "Week" }, { key: "month", label: "Month" }, ...(recipe.data.metric2 ? [{ key: "session", label: "Session" }] : [{ key: "day", label: "Day" }])]} /></View>
        </View>
      </View>
      {row("range", "Time range", rangeLabel(recipe.group?.range ?? scope.range))}
      {open === "range" ? choices(<View style={styles.wrap}>{RANGES.map((range) => <Pill key={range} height={36} label={rangeLabel(range)} on={(recipe.group?.range ?? scope.range) === range} onPress={() => update({ group: { ...recipe.group, range } })} />)}</View>) : null}
    </View>

    <Label style={styles.lab}>Show as</Label>
    <View style={styles.wrap}>
      {VISUALS.filter((visual) => !visual.comingSoon || visual.id === "route_map").map((visual) => {
        const blocker = visualBlocker(visual.id, recipe, capabilities);
        if (blocker && visual.id !== recipe.visual.type) {
          const show = ["scatter", "route_map", "goal_ring", "zones"].includes(visual.id);
          return show ? <Pill key={visual.id} label={`${visual.id === "route_map" ? "Map" : visual.label} · ${blocker}`} on={false} disabled /> : null;
        }
        return <Pill key={visual.id} label={visual.label} on={recipe.visual.type === visual.id} onPress={() => setVisual(visual.id)} />;
      })}
    </View>
    <T size={11} color={theme.muted} style={{ marginTop: 6 }}>Only visuals that can show {shape.replace(/_/g, " ")} data are offered.</T>

    <Label style={styles.lab}>Size</Label>
    <View style={{ flexDirection: "row", gap: 6 }}>
      {sizes.map((size) => {
        const ok = def.sizes.includes(size), on = recipe.visual.size === size;
        return <Pressable key={size} accessibilityRole="button" accessibilityState={{ selected: on, disabled: !ok }} disabled={!ok} onPress={() => update({ visual: { ...recipe.visual, size } })}
          style={[styles.size, on ? { backgroundColor: theme.accent, borderColor: theme.accent } : ok ? { backgroundColor: theme.surface, borderColor: theme.control } : { backgroundColor: theme.disabledBg, borderColor: theme.disabledBorder, borderStyle: "dashed" }]}>
          <T size={13} weight={600} color={on ? theme.onAccent : ok ? theme.ink : theme.disabledText}>{size} · {sizeDims(size, tablet ? "tablet" : "phone").replace(/ /g, "")}</T>
        </Pressable>;
      })}
    </View>

    <Label style={styles.lab}>When there is no data</Label>
    <Segmented<EmptyBehaviour> value={recipe.empty ?? "gap"} onChange={(empty) => update({ empty })} options={[{ key: "gap", label: "Show a gap" }, { key: "explain", label: "Say why" }, { key: "hide", label: "Hide module" }]} />
    {recipe.visual.type === "goal_ring" ? <>
      <Label style={styles.lab}>Goal</Label>
      <TextInput accessibilityLabel="Goal value" keyboardType="decimal-pad" value={String(recipe.goal ?? "")} onChangeText={(text) => { const goal = Number(text.replace(",", ".")); update({ goal: Number.isFinite(goal) && text ? goal : undefined }); }} style={[styles.input, font(400), { borderColor: theme.line, backgroundColor: theme.surface, color: theme.ink }]} />
    </> : null}
  </DesignerScreen>;
}

function WhereEditor({ recipe, capabilities, onChange }: { recipe: Recipe; capabilities: readonly Capability[]; onChange: (where: Recipe["data"]["where"] | undefined) => void }) {
  const theme = useDesignerTheme();
  const font = useFont();
  const where = recipe.data.where;
  const [low, setLow] = useState(String(where?.between?.[0] ?? ""));
  const [high, setHigh] = useState(String(where?.between?.[1] ?? ""));
  const apply = (metric: string, lo: string, hi: string) => {
    const a = Number(lo), b = Number(hi);
    onChange(lo && hi && Number.isFinite(a) && Number.isFinite(b) && a <= b ? { metric, between: [a, b], minDwell: "PT60S" } : { metric });
  };
  return <View style={{ gap: 6 }}>
    <View style={styles.wrap}>
      <Pill height={36} label="Always" on={!where} onPress={() => onChange(undefined)} />
      {capabilities.map((c) => <Pill key={c.metric} height={36} label={c.label ?? c.metric} on={where?.metric === c.metric} onPress={() => apply(c.metric, low, high)} />)}
    </View>
    {where ? <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
      <TextInput accessibilityLabel="From" keyboardType="decimal-pad" placeholder="from" placeholderTextColor={theme.muted} value={low} onChangeText={(text) => { setLow(text); apply(where.metric, text, high); }} style={[styles.input, font(400), { flex: 1, borderColor: theme.line, backgroundColor: theme.surface, color: theme.ink }]} />
      <T size={13}>–</T>
      <TextInput accessibilityLabel="To" keyboardType="decimal-pad" placeholder="to" placeholderTextColor={theme.muted} value={high} onChangeText={(text) => { setHigh(text); apply(where.metric, low, text); }} style={[styles.input, font(400), { flex: 1, borderColor: theme.line, backgroundColor: theme.surface, color: theme.ink }]} />
    </View> : null}
    <T size={11} color={theme.muted}>Sessions are checked on their averages; per-second dwell needs recorded streams.</T>
  </View>;
}

const styles = StyleSheet.create({
  preview: { marginTop: 14 },
  lab: { marginTop: 18, marginBottom: 8 },
  card: { borderWidth: 1, borderRadius: 12, overflow: "hidden" },
  rr: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 50, paddingVertical: 6, paddingHorizontal: 14, gap: 10 },
  rk: { width: 92 },
  rv: { flex: 1, textAlign: "right" },
  choices: { paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: 1 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  size: { flex: 1, height: 44, borderRadius: 9, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  input: { height: 44, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 14 },
});
