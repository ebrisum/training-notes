import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal, PanResponder, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { ChevronLeft, GripVertical, Plus, X } from "lucide-react-native";
import type { ActivityProfile, ActivityProfileSet, ProfilePageType } from "../../contracts/activityProfile";
import type { SensorCapability } from "../../contracts/sensors";
import {
  PAGE_LABELS, PAGE_SLOT_LIMITS, PAGE_TYPES, SECTION_LABELS, SUMMARY_SECTIONS,
  addPage, alertsLabel, autoLapLabel, moveSummaryMetric, profileName, removePage, setSlot, toggleSection, toggleSummaryMetric,
} from "../../domain/activityProfile";
import { MODULE_PREFIX, liveMetricChoices, metricById, metricLabel, summaryMetrics } from "../../domain/metricRegistry";
import { VISUALS } from "../../domain/designer";
import { ActionButton, Card, Chip, FormError, Loading, Screen, ScreenTitle, SectionLabel, Text, ToggleRow, tokens, useTheme } from "../../design-system";
import { useApp } from "../../presentation";
import { readableError } from "../../presentation/dateFields";

const ROW = 48;
const MODULES = VISUALS.filter((visual) => !visual.comingSoon);
const MODULE_TITLES: Record<string, string> = Object.fromEntries(MODULES.map((visual) => [visual.id, visual.label]));
const LAP_OPTIONS: ActivityProfile["autoLap"][] = [{ by: "off" }, { by: "distance", value: 1000 }, { by: "distance", value: 5000 }, { by: "time", value: 300 }, { by: "time", value: 600 }];
const ALERT_OPTIONS: ActivityProfile["alerts"][] = ["vibrate", "sound", "off"];
const label = (id: string) => metricLabel(id, MODULE_TITLES);

type Picker = { page: number; slot: number } | null;

export function RecordSettingsScreen() {
  const { state } = useApp();
  const runtime = state.status === "ready" ? state.runtime : undefined;
  const service = runtime?.activityProfiles;
  const theme = useTheme();
  const { profile: requested } = useLocalSearchParams<{ profile?: string }>();
  const [set, setSet] = useState<ActivityProfileSet | null>(null);
  const [selected, setSelected] = useState<string | null>(typeof requested === "string" ? requested : null);
  const [error, setError] = useState<string | null>(null);
  const [picker, setPicker] = useState<Picker>(null);
  const [catalogue, setCatalogue] = useState(false);
  const [addingPage, setAddingPage] = useState(false);
  const [capabilities, setCapabilities] = useState<ReadonlySet<SensorCapability>>(new Set());
  const saving = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (!service) return;
    let live = true;
    service.load().then((loaded) => { if (live) { setSet(loaded); setSelected((current) => (current && loaded.profiles.some((item) => item.id === current) ? current : loaded.profiles[0]?.id ?? null)); } }).catch((failure) => { if (live) setError(readableError(failure)); });
    runtime?.sensors?.registry?.known().then((known) => { if (live) setCapabilities(new Set(known.flatMap((sensor) => sensor.capabilities))); }).catch(() => undefined);
    return () => { live = false; };
  }, [runtime, service]);

  const profile = set?.profiles.find((item) => item.id === selected) ?? null;
  /** Optimistic: the screen shows the change at once; saves run one after another on the latest revision. */
  const change = useCallback((edit: (current: ActivityProfile) => ActivityProfile) => {
    if (!service || !set || !profile) return;
    let next: ActivityProfile;
    try { next = edit(profile); } catch (failure) { setError(readableError(failure)); return; }
    setError(null);
    setSet({ ...set, profiles: set.profiles.map((item) => (item.id === next.id ? next : item)) });
    saving.current = saving.current.then(async () => {
      try {
        const latest = await service.load();
        const saved = await service.saveProfile(next, latest.revision);
        setSet(saved);
      } catch (failure) { setError(readableError(failure)); }
    });
  }, [profile, service, set]);

  const availability = useMemo(() => ({ capabilities, gps: profile?.environment === "outdoor" }), [capabilities, profile?.environment]);

  return <Screen safeBottom>
    <Pressable accessibilityRole="link" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/library"))} style={styles.back}>
      <ChevronLeft accessible={false} size={18} color={theme.ink} strokeWidth={1.6} /><Text style={{ fontSize: 15 }}>Settings</Text>
    </Pressable>
    <ScreenTitle>Recording & summary</ScreenTitle>
    <Text muted style={styles.lead}>Set per activity. The summary uses the same metric list as your dashboards.</Text>
    {!service ? <Text muted>Recording settings are unavailable.</Text> : !set || !profile ? <Loading /> : <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.profiles}>
        {set.profiles.map((item) => <Chip key={item.id} label={profileName(item)} selected={item.id === profile.id} onPress={() => setSelected(item.id)} />)}
      </ScrollView>

      <SectionLabel right={<Text muted style={styles.hint}>tap a field to change</Text>}>While recording · swipe between pages</SectionLabel>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pages}>
        {profile.pages.map((page, pageIndex) => <View key={pageIndex} style={styles.page}>
          <View style={[styles.phone, { borderColor: theme.control, backgroundColor: theme.surface }]}>
            {page.slots.map((slot, slotIndex) => <Pressable key={`${slot}-${slotIndex}`} accessibilityRole="button" accessibilityLabel={`${PAGE_LABELS[page.type]} page, field ${slotIndex + 1}: ${label(slot)}. Change`} onPress={() => setPicker({ page: pageIndex, slot: slotIndex })}
              style={[styles.slot, { backgroundColor: theme.quiet }, slotIndex === 1 && page.type === "main" ? styles.slotBig : null]}>
              <Text numberOfLines={2} style={[styles.slotText, slotIndex === 1 && page.type === "main" ? styles.slotTextBig : null]}>{metricById(slot)?.short ?? label(slot)}</Text>
            </Pressable>)}
            {page.slots.length < PAGE_SLOT_LIMITS[page.type] ? <Pressable accessibilityRole="button" accessibilityLabel={`Add a field to the ${PAGE_LABELS[page.type]} page`} onPress={() => setPicker({ page: pageIndex, slot: page.slots.length })} style={[styles.slot, styles.slotAdd, { borderColor: theme.control }]}>
              <Plus accessible={false} size={14} color={theme.secondaryText} />
            </Pressable> : null}
          </View>
          <View style={styles.pageLabel}>
            <Text style={[styles.hint, { color: theme.inkMid }]}>{PAGE_LABELS[page.type]}</Text>
            {profile.pages.length > 1 ? <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${PAGE_LABELS[page.type]} page`} hitSlop={12} onPress={() => change((current) => removePage(current, pageIndex))}><X accessible={false} size={14} color={theme.secondaryText} /></Pressable> : null}
          </View>
        </View>)}
        {profile.pages.length < 8 ? <View style={styles.page}>
          <Pressable accessibilityRole="button" accessibilityLabel="Add page" onPress={() => setAddingPage(true)} style={[styles.phone, styles.addPhone, { borderColor: theme.control }]}>
            <Plus accessible={false} size={22} color={theme.secondaryText} />
          </Pressable>
          <Text style={[styles.hint, { color: theme.inkMid }]}>Add page</Text>
        </View> : null}
      </ScrollView>
      {addingPage ? <View style={styles.chips}>{PAGE_TYPES.map((type) => <Chip key={type} label={`+ ${PAGE_LABELS[type]}`} onPress={() => { setAddingPage(false); change((current) => addPage(current, type as ProfilePageType)); }} />)}<Chip label="Cancel" onPress={() => setAddingPage(false)} /></View> : null}

      <SectionLabel>Behaviour</SectionLabel>
      <Card style={styles.group}>
        <ToggleRow label="Auto-pause when stopped" value={profile.autoPause} onChange={(value) => change((current) => ({ ...current, autoPause: value }))} />
        <CycleRow label="Auto-lap" value={autoLapLabel(profile.autoLap)} onPress={() => change((current) => ({ ...current, autoLap: next(LAP_OPTIONS, current.autoLap, (a, b) => a.by === b.by && a.value === b.value) }))} />
        <ToggleRow label="Keep screen on" value={profile.keepScreenOn} onChange={(value) => change((current) => ({ ...current, keepScreenOn: value }))} />
        <CycleRow label="Alerts" value={alertsLabel(profile.alerts)} onPress={() => change((current) => ({ ...current, alerts: next(ALERT_OPTIONS, current.alerts, (a, b) => a === b) }))} />
      </Card>

      <SectionLabel right={<Text muted style={styles.hint}>drag to order</Text>}>After finishing · summary</SectionLabel>
      <Card style={styles.group}>
        {profile.summary.metrics.map((id, index) => <SummaryRow key={id} id={id} index={index} count={profile.summary.metrics.length}
          onMove={(to) => change((current) => moveSummaryMetric(current, index, to))} onToggle={() => change((current) => toggleSummaryMetric(current, id, false))} />)}
        {summaryMetrics().filter((metric) => !profile.summary.metrics.includes(metric.id)).slice(0, 3).map((metric) => <View key={metric.id} style={[styles.summaryRow, { borderColor: theme.divider }]}>
          <View style={styles.handle} />
          <Text muted style={styles.summaryLabel}>{metric.label}</Text>
          <ToggleSwitch label={metric.label} value={false} onChange={() => change((current) => toggleSummaryMetric(current, metric.id, true))} />
        </View>)}
        <Pressable accessibilityRole="button" onPress={() => setCatalogue(true)} style={[styles.summaryRow, { borderColor: theme.divider }]}>
          <Text style={{ color: theme.forest, fontFamily: tokens.font.semibold, fontSize: 13.5 }}>+ Add a metric or module</Text>
        </Pressable>
      </Card>

      <SectionLabel>Summary sections</SectionLabel>
      <View style={styles.chips}>
        {SUMMARY_SECTIONS.map((section) => {
          const on = profile.summary.sections.includes(section);
          return <Chip key={section} label={on ? SECTION_LABELS[section] : `${SECTION_LABELS[section]} · off`} selected={on} onPress={() => change((current) => toggleSection(current, section, !on))} />;
        })}
      </View>
      <Text muted style={styles.note}>“Everything recorded” (streams, devices, files) is always at the bottom of a session and can’t be switched off.</Text>
      <FormError message={error} />
      <ActionButton kind="ghost" label="Reset this activity to defaults" onPress={() => void (async () => {
        try { const latest = await service.load(); setSet(await service.reset(profile.id, latest.revision)); } catch (failure) { setError(readableError(failure)); }
      })()} />
    </>}

    {picker && profile ? <MetricPicker title={`${PAGE_LABELS[profile.pages[picker.page]!.type]} page · field ${picker.slot + 1}`} current={profile.pages[picker.page]?.slots[picker.slot]}
      choices={liveMetricChoices(availability)} onClose={() => setPicker(null)}
      onRemove={picker.slot < (profile.pages[picker.page]?.slots.length ?? 0) ? () => { change((current) => setSlot(current, picker.page, picker.slot, null)); setPicker(null); } : undefined}
      onPick={(id) => { change((current) => setSlot(current, picker.page, picker.slot, id)); setPicker(null); }} /> : null}
    {catalogue && profile ? <Catalogue enabled={profile.summary.metrics} onClose={() => setCatalogue(false)} onPick={(id) => { change((current) => toggleSummaryMetric(current, id, true)); setCatalogue(false); }} /> : null}
  </Screen>;
}

function next<T>(options: readonly T[], current: T, same: (a: T, b: T) => boolean): T {
  const index = options.findIndex((option) => same(option, current));
  return options[(index + 1) % options.length]!;
}

function CycleRow({ label: text, value, onPress }: { label: string; value: string; onPress: () => void }) {
  const theme = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={`${text}, ${value}. Change`} onPress={onPress} style={({ pressed }) => [styles.summaryRow, { borderColor: theme.divider, opacity: pressed ? tokens.opacity.pressed : 1 }]}>
    <Text style={styles.summaryLabel}>{text}</Text><Text muted style={{ fontSize: 13 }}>{value}</Text>
  </Pressable>;
}

function ToggleSwitch({ label: text, value, onChange }: { label: string; value: boolean; onChange: () => void }) {
  const theme = useTheme();
  return <Pressable accessibilityRole="switch" accessibilityLabel={text} accessibilityState={{ checked: value }} hitSlop={10} onPress={onChange} style={[styles.toggle, { backgroundColor: value ? theme.forest : theme.control }]}>
    <View style={[styles.knob, { backgroundColor: theme.surface }, value ? { right: 3 } : { left: 3 }]} />
  </Pressable>;
}

function SummaryRow({ id, index, count, onMove, onToggle }: { id: string; index: number; count: number; onMove: (to: number) => void; onToggle: () => void }) {
  const theme = useTheme();
  const [dy, setDy] = useState(0);
  const latest = useRef({ index, count, onMove });
  useEffect(() => { latest.current = { index, count, onMove }; });
  // PanResponder callbacks run on gestures, never during render; the ref carries the latest position into them.
  // eslint-disable-next-line react-hooks/refs
  const [pan] = useState(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderMove: (_, gesture) => setDy(gesture.dy),
    onPanResponderRelease: (_, gesture) => {
      setDy(0);
      const { index: from, count: total, onMove: move } = latest.current;
      const to = Math.max(0, Math.min(total - 1, from + Math.round(gesture.dy / ROW)));
      if (to !== from) move(to);
    },
    onPanResponderTerminate: () => setDy(0),
  }));
  const [name, detail] = label(id).split(" · ");
  return <View style={[styles.summaryRow, { borderColor: theme.divider, transform: [{ translateY: dy }], zIndex: dy ? 2 : 0, backgroundColor: dy ? theme.surface : undefined }]}
    accessible accessibilityLabel={`${label(id)}, position ${index + 1} of ${count}`}
    accessibilityActions={[{ name: "increment", label: "Move down" }, { name: "decrement", label: "Move up" }]}
    onAccessibilityAction={(event) => { if (event.nativeEvent.actionName === "decrement" && index > 0) onMove(index - 1); if (event.nativeEvent.actionName === "increment" && index < count - 1) onMove(index + 1); }}>
    <View {...pan.panHandlers} style={styles.handle}><GripVertical accessible={false} size={16} color={theme.secondaryText} /></View>
    <Text style={styles.summaryLabel}>{name}{detail ? <Text muted style={{ fontSize: 13.5 }}> · {detail}</Text> : null}</Text>
    <ToggleSwitch label={label(id)} value onChange={onToggle} />
  </View>;
}

function MetricPicker({ title, current, choices, onPick, onRemove, onClose }: { title: string; current: string | undefined; choices: ReturnType<typeof liveMetricChoices>; onPick: (id: string) => void; onRemove: (() => void) | undefined; onClose: () => void }) {
  const theme = useTheme();
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <View style={[styles.sheetBackdrop, { backgroundColor: "rgba(0,0,0,0.25)" }]}>
      <View style={[styles.sheet, { backgroundColor: theme.paper }]}>
        <View style={styles.sheetHead}><Text style={styles.sheetTitle}>{title}</Text><Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={12} onPress={onClose}><X accessible={false} size={20} color={theme.ink} /></Pressable></View>
        <ScrollView>
          {choices.map(({ metric, available }) => <Pressable key={metric.id} accessibilityRole="button" accessibilityState={{ selected: metric.id === current }} accessibilityLabel={`${metric.label}${available ? "" : ", no sensor yet"}`} onPress={() => onPick(metric.id)} style={[styles.summaryRow, { borderColor: theme.divider }]}>
            <Text style={[styles.summaryLabel, metric.id === current ? { fontFamily: tokens.font.semibold } : null]}>{metric.label}</Text>
            {!available ? <Text muted style={{ fontSize: 12 }}>No sensor yet</Text> : metric.unit ? <Text muted style={{ fontSize: 12 }}>{metric.unit}</Text> : null}
          </Pressable>)}
        </ScrollView>
        {onRemove ? <ActionButton kind="ghost" label="Remove this field" onPress={onRemove} /> : null}
      </View>
    </View>
  </Modal>;
}

function Catalogue({ enabled, onPick, onClose }: { enabled: readonly string[]; onPick: (id: string) => void; onClose: () => void }) {
  const theme = useTheme();
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <View style={[styles.sheetBackdrop, { backgroundColor: "rgba(0,0,0,0.25)" }]}>
      <View style={[styles.sheet, { backgroundColor: theme.paper }]}>
        <View style={styles.sheetHead}><Text style={styles.sheetTitle}>Add a metric or module</Text><Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={12} onPress={onClose}><X accessible={false} size={20} color={theme.ink} /></Pressable></View>
        <ScrollView>
          <SectionLabel>Metrics</SectionLabel>
          {summaryMetrics().filter((metric) => !enabled.includes(metric.id)).map((metric) => <Pressable key={metric.id} accessibilityRole="button" onPress={() => onPick(metric.id)} style={[styles.summaryRow, { borderColor: theme.divider }]}><Text style={styles.summaryLabel}>{metric.label}</Text></Pressable>)}
          <SectionLabel>Dashboard modules · this session</SectionLabel>
          {MODULES.filter((visual) => !enabled.includes(`${MODULE_PREFIX}${visual.id}`)).map((visual) => <Pressable key={visual.id} accessibilityRole="button" onPress={() => onPick(`${MODULE_PREFIX}${visual.id}`)} style={[styles.summaryRow, { borderColor: theme.divider }]}>
            <Text style={styles.summaryLabel}>{visual.label}</Text><Text muted style={{ fontSize: 12 }}>{visual.category}</Text>
          </Pressable>)}
        </ScrollView>
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  back: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, alignSelf: "flex-start" },
  lead: { fontSize: 12.5 },
  hint: { fontSize: 12 },
  profiles: { gap: 6, paddingTop: 14 },
  pages: { gap: 10, paddingRight: 16 },
  page: { width: 96, alignItems: "center", gap: 6 },
  pageLabel: { flexDirection: "row", alignItems: "center", gap: 6 },
  phone: { width: 96, height: 176, borderRadius: 14, borderWidth: 1, padding: 8, gap: 5 },
  addPhone: { borderStyle: "dashed", alignItems: "center", justifyContent: "center" },
  slot: { minHeight: 24, borderRadius: 5, alignItems: "center", justifyContent: "center", padding: 2 },
  slotBig: { flex: 1 },
  slotAdd: { borderWidth: 1, borderStyle: "dashed", backgroundColor: "transparent" },
  slotText: { fontSize: 9.5, textAlign: "center" },
  slotTextBig: { fontSize: 13, fontFamily: tokens.font.semibold },
  group: { padding: 0, overflow: "hidden" },
  summaryRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: ROW, paddingHorizontal: 12, borderTopWidth: 1 },
  summaryLabel: { flex: 1, fontSize: 13.5 },
  handle: { width: 24, minHeight: 44, alignItems: "center", justifyContent: "center" },
  toggle: { width: 40, height: 24, borderRadius: 12 },
  knob: { position: "absolute", top: 3, width: 18, height: 18, borderRadius: 9 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 },
  note: { fontSize: 12.5, marginTop: 12 },
  sheetBackdrop: { flex: 1, justifyContent: "flex-end" },
  sheet: { maxHeight: "80%", borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 16, gap: 8 },
  sheetHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44 },
  sheetTitle: { fontSize: 16, fontFamily: tokens.font.semibold },
});
