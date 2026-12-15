import React, { useCallback, useMemo, useState } from "react";
import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { Check, ChevronLeft, ChevronRight, Plus } from "lucide-react-native";
import { router, useFocusEffect } from "expo-router";
import { ActionButton, Card, Chip, IconButton, Loading, Screen, SectionLabel, Status, StructureBar, Text, tokens, useTheme } from "../../design-system";
import { useApp } from "../../presentation";
import { readableError } from "../../presentation/dateFields";
import { cleanPlanTitle } from "../../domain";
import { calendarItemSeconds, dayMarkers, moveCalendarTime, planDay, weekProgress } from "../../domain/calendarView";
import { hoursLabel, sessionMeta } from "../../domain/journalView";
import { planStructure } from "../../domain/recordSetup";
import type { JournalEntry } from "../../contracts";
import type { CalendarExchangePort, CalendarItem, CalendarMetadata } from "../../contracts/calendarExchange";
import { formatCalendarTime } from "./CalendarExchangeScreen";
import { calendarDaysWithCounts, dayTitle, initialCalendarDate, monthTitle, moveMonth } from "./calendar";

const weekdays = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
const SPORT_WORD: Record<string, string> = { bike: "Cycling", run: "Running", swim: "Swimming", strength: "Strength", other: "Other" };

/** Targets only (sport and duration have their own place): "Z2 · 150 W · 140 bpm · 5:30 /km". */
function targetText(metadata?: CalendarMetadata): string {
  if (!metadata) return "";
  const pace = metadata.paceSecondsPerKm;
  return [metadata.effort && metadata.effort !== "any" ? metadata.effort.toUpperCase() : null,
    metadata.powerWatts ? `${metadata.powerWatts} W` : null, metadata.heartRateBpm ? `${metadata.heartRateBpm} bpm` : null,
    pace ? `${Math.floor(pace / 60)}:${String(Math.round(pace % 60)).padStart(2, "0")} /km` : null].filter(Boolean).join(" · ");
}

export function CalendarScreen() {
  const { state, reload } = useApp();
  if (state.status !== "ready")
    return <Screen>{state.status === "loading" ? <Loading /> : <Status title="Couldn’t open local entries" message="Your local files are preserved." retry={reload} />}</Screen>;
  return <ReadyCalendar entries={state.entries} synthetic={state.runtime.synthetic} exchange={state.runtime.calendarExchange} />;
}

function ReadyCalendar({ entries, synthetic, exchange }: { entries: readonly JournalEntry[]; synthetic: boolean; exchange?: CalendarExchangePort | undefined }) {
  const theme = useTheme();
  const dimensions = useWindowDimensions();
  const listCalendar = dimensions.fontScale > tokens.layout.largeTextScale ||
    (Math.min(dimensions.width, tokens.layout.contentMax) - tokens.space.xl * 2) / 7 < tokens.layout.target;
  const today = new Date().toLocaleDateString("en-CA");
  const initial = initialCalendarDate(entries, synthetic, today);
  const [selected, setSelected] = useState(initial);
  const [anchor, setAnchor] = useState(initial);
  const [schedule, setSchedule] = useState<readonly CalendarItem[]>([]);
  const [revision, setRevision] = useState(0);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [moving, setMoving] = useState<CalendarItem | null>(null);
  const [adding, setAdding] = useState(false);
  useFocusEffect(useCallback(() => {
    let active = true;
    void exchange?.getState().then((view) => {
      if (active) { setSchedule(view.items); setRevision(view.revision ?? 0); setScheduleError(null); }
    }).catch(() => { if (active) setScheduleError("Couldn’t load the planned schedule."); });
    return () => { active = false; };
  }, [exchange]));
  const days = calendarDaysWithCounts(anchor, entries, listCalendar);
  const plan = useMemo(() => planDay(selected, schedule, entries), [selected, schedule, entries]);
  const week = useMemo(() => weekProgress(selected, schedule, entries), [selected, schedule, entries]);

  function move(item: CalendarItem, toDate: string) {
    setMoving(null);
    if (!exchange || item.source === "plan") { router.push({ pathname: "/training", params: { date: toDate } }); return; }
    void exchange.saveSession({ title: item.title, time: moveCalendarTime(item.time, item.date, toDate), ...(item.metadata ? { metadata: item.metadata } : {}) }, revision, item.id)
      .then(() => exchange.getState()).then((view) => { setSchedule(view.items); setRevision(view.revision ?? 0); setSelected(toDate); })
      .catch((failure) => setScheduleError(readableError(failure)));
  }
  const edit = (item: CalendarItem) => item.source === "plan"
    ? router.push({ pathname: "/training", params: { date: item.date } })
    : router.push({ pathname: "/calendar-exchange", params: { item: item.id } });

  return (
    <Screen>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" variant="title" style={{ flex: 1 }}>{monthTitle(anchor)}</Text>
        <IconButton label="Previous month" onPress={() => { const next = moveMonth(anchor, -1); setAnchor(next); setSelected(next); }}>
          <ChevronLeft color={theme.ink} size={tokens.layout.icon} strokeWidth={tokens.layout.stroke} />
        </IconButton>
        <IconButton label="Next month" onPress={() => { const next = moveMonth(anchor, 1); setAnchor(next); setSelected(next); }}>
          <ChevronRight color={theme.ink} size={tokens.layout.icon} strokeWidth={tokens.layout.stroke} />
        </IconButton>
      </View>
      {synthetic ? <Text variant="small" muted>Sample data · read-only.</Text> : null}
      {scheduleError ? <Text variant="small" style={{ color: theme.error }}>{scheduleError}</Text> : null}
      <View>
        {!listCalendar ? <View style={styles.weekdays}>{weekdays.map((day) => <View key={day} style={styles.weekday}><Text muted style={styles.weekdayText}>{day}</Text></View>)}</View> : null}
        <View style={styles.grid}>
          {days.map((day) => {
            const markers = dayMarkers(day.date, schedule, entries);
            const isSelected = selected === day.date, isToday = today === day.date;
            return <Pressable key={day.date} accessibilityRole="button"
              accessibilityLabel={`${dayTitle(day.date)}${isToday ? ", today" : ""}, ${markers.filter((m) => m === "done").length} done, ${markers.filter((m) => m === "planned").length} planned`}
              accessibilityState={{ selected: isSelected }}
              onPress={() => { setSelected(day.date); if (!day.inMonth) setAnchor(day.date); }}
              style={[styles.day, listCalendar && styles.listDay, isSelected && { backgroundColor: theme.accentSurface }]}>
              <View style={[styles.date, isToday && { backgroundColor: theme.forest }]}>
                <Text style={{ fontSize: 14, fontVariant: ["tabular-nums"], color: isToday ? theme.onAccent : day.inMonth ? theme.ink : theme.secondaryText, fontFamily: isToday || isSelected ? tokens.font.semibold : tokens.font.body }}>
                  {listCalendar ? dayTitle(day.date) : day.day}
                </Text>
              </View>
              <View style={styles.markers} accessibilityElementsHidden>
                {markers.map((marker, i) => <View key={i} style={[styles.marker, marker === "done" ? { backgroundColor: theme.forest } : { borderWidth: 1.5, borderColor: theme.forest }]} />)}
              </View>
            </Pressable>;
          })}
        </View>
      </View>
      <View style={styles.legend}>
        <View style={styles.legendItems}>
          <View style={[styles.marker, { backgroundColor: theme.forest }]} /><Text muted style={styles.legendText}>Done</Text>
          <View style={[styles.marker, { borderWidth: 1.5, borderColor: theme.forest, marginLeft: 10 }]} /><Text muted style={styles.legendText}>Planned</Text>
        </View>
        <Text muted style={styles.legendText}>Week {week.week} · {week.doneCount} of {week.plannedCount} done</Text>
      </View>

      <View style={styles.dayHead}>
        <Text accessibilityRole="header" style={styles.dayTitle}>{dayTitle(selected)}</Text>
        {selected === today ? <Text accent style={{ fontSize: 13 }}>Today</Text> : null}
      </View>
      {week.plannedSeconds > 0 ? <View>
        <View style={[styles.progressTrack, { backgroundColor: theme.divider }]}>
          <View style={[styles.progressFill, { backgroundColor: theme.forest, width: `${Math.min(100, (week.doneSeconds / week.plannedSeconds) * 100)}%` }]} />
        </View>
        <Text muted variant="small" style={{ marginTop: 4 }}>{hoursLabel(week.doneSeconds)} of {hoursLabel(week.plannedSeconds)} planned this week</Text>
      </View> : null}

      {plan.done.map(({ item, entry }) => <DoneCard key={item.id} entry={entry} item={item} />)}
      {plan.other.map((entry) => <DoneCard key={entry.id} entry={entry} />)}
      {plan.planned.map((item) => {
        const clean = cleanPlanTitle(item.title);
        const seconds = calendarItemSeconds(item);
        const meta = [item.metadata?.sport ? SPORT_WORD[item.metadata.sport] : null, seconds ? hoursLabel(seconds) : clean.duration ?? null,
          clean.zone ?? null, targetText(item.metadata) || null].filter(Boolean).join(" · ");
        return <Card key={item.id} tone="accent" style={styles.card}>
          <View style={styles.cardHead}>
            <Text muted style={styles.slot}>{clean.slot ?? formatCalendarTime(item.time)}</Text>
            <Text accent style={styles.status}>Planned</Text>
          </View>
          <Text style={styles.cardTitle}>{clean.title}</Text>
          {meta ? <Text muted style={styles.cardMeta}>{meta}</Text> : null}
          <View style={{ marginTop: 10 }}><StructureBar blocks={planStructure({ ...(item.metadata?.effort ? { effort: item.metadata.effort } : {}) })} height={22} /></View>
          {!synthetic ? <View style={styles.cardActions}>
            {item.date === today ? <ActionButton label="Start" kind="primary" onPress={() => router.push({ pathname: "/recording", params: { plan: item.id } })} /> : null}
            <ActionButton label="Move" onPress={() => setMoving(item)} />
            <ActionButton label="Edit" kind="ghost" onPress={() => edit(item)} />
          </View> : null}
        </Card>;
      })}
      {!plan.done.length && !plan.other.length && !plan.planned.length ? <Text muted style={{ marginTop: 8 }}>Nothing on this day yet.</Text> : null}
      {!synthetic ? <Pressable accessibilityRole="button" onPress={() => setAdding(true)} style={[styles.add, { borderColor: theme.control }]}>
        <Plus size={16} color={theme.inkMid} strokeWidth={1.6} /><Text muted style={{ fontSize: 14 }}>Add workout or note to this day</Text>
      </Pressable> : null}
      {!synthetic && exchange ? <ActionButton label="Synchronize calendars" kind="ghost" onPress={() => router.push("/calendar-exchange")} /> : null}

      <Modal visible={!!moving} transparent animationType="fade" onRequestClose={() => setMoving(null)}>
        <Pressable style={[styles.scrim, { backgroundColor: theme.scrim }]} onPress={() => setMoving(null)} accessibilityLabel="Close">
          <View style={[styles.sheet, { backgroundColor: theme.surface }]}>
            <SectionLabel>{moving?.source === "plan" ? "Move in your training plan" : `Move ${moving ? cleanPlanTitle(moving.title).title : ""} to`}</SectionLabel>
            <View style={styles.chips}>{moving ? nextDays(moving.date, 14).map((date) => <Chip key={date} label={shortDay(date)} onPress={() => move(moving, date)} />) : null}</View>
            <ActionButton label="Cancel" kind="ghost" onPress={() => setMoving(null)} />
          </View>
        </Pressable>
      </Modal>
      <Modal visible={adding} transparent animationType="fade" onRequestClose={() => setAdding(false)}>
        <Pressable style={[styles.scrim, { backgroundColor: theme.scrim }]} onPress={() => setAdding(false)} accessibilityLabel="Close">
          <View style={[styles.sheet, { backgroundColor: theme.surface }]}>
            <SectionLabel>{`Add to ${dayTitle(selected)}`}</SectionLabel>
            <ActionButton label="Workout in your plan" onPress={() => { setAdding(false); router.push({ pathname: "/training", params: { date: selected } }); }} />
            {exchange ? <ActionButton label="Calendar session" onPress={() => { setAdding(false); router.push({ pathname: "/calendar-exchange", params: { date: selected } }); }} /> : null}
            <ActionButton label="Note in your Journal" onPress={() => { setAdding(false); router.push("/"); }} />
            <ActionButton label="Cancel" kind="ghost" onPress={() => setAdding(false)} />
          </View>
        </Pressable>
      </Modal>
    </Screen>
  );
}

function DoneCard({ entry, item }: { entry: JournalEntry; item?: CalendarItem }) {
  const theme = useTheme();
  const planned = item ? calendarItemSeconds(item) : null;
  const time = new Date(entry.startedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: entry.timeZone });
  const meta = entry.kind === "session" ? `${sessionMeta(entry)}${planned ? ` · planned ${hoursLabel(planned)}` : ""}` : entry.notes.trim().slice(0, 120) || "Note";
  return <Pressable accessibilityRole="button" accessibilityLabel={`${entry.title}, done`} onPress={() => router.push({ pathname: "/entry/[id]", params: { id: entry.id } })}>
    <Card style={styles.card}>
      <View style={styles.cardHead}>
        <Text muted style={styles.slot}>{item ? cleanPlanTitle(item.title).slot ?? time : time}</Text>
        {entry.kind === "session" ? <View style={styles.doneTag}><Check size={13} color={theme.forest} strokeWidth={2.2} /><Text accent style={styles.status}>Done</Text></View> : <Text muted style={styles.status}>Note</Text>}
      </View>
      <Text style={styles.cardTitle}>{item ? cleanPlanTitle(item.title).title : entry.title}</Text>
      <Text muted style={styles.cardMeta} numberOfLines={2}>{meta}</Text>
    </Card>
  </Pressable>;
}

function nextDays(from: string, count: number): string[] {
  const start = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => new Date(start + (i + 1) * 86_400_000).toISOString().slice(0, 10));
}
function shortDay(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  weekdays: { flexDirection: "row", marginBottom: 6 },
  weekday: { width: `${100 / 7}%`, alignItems: "center" },
  weekdayText: { fontSize: 10.5, letterSpacing: 0.6 },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  day: { width: `${100 / 7}%`, height: 48, alignItems: "center", justifyContent: "center", borderRadius: 10, gap: 3 },
  listDay: { width: "100%", height: undefined, minHeight: 48, flexDirection: "row", justifyContent: "space-between", paddingHorizontal: tokens.space.md },
  date: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  markers: { flexDirection: "row", gap: 3, height: 6 },
  marker: { width: 6, height: 6, borderRadius: 3 },
  legend: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 6 },
  legendItems: { flexDirection: "row", alignItems: "center", gap: 5 },
  legendText: { fontSize: 12 },
  dayHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", marginTop: 18 },
  dayTitle: { fontSize: 17.5, fontFamily: tokens.font.semibold },
  progressTrack: { height: 6, borderRadius: 3, overflow: "hidden", marginTop: 10 },
  progressFill: { height: 6, borderRadius: 3 },
  card: { marginTop: 10 },
  cardHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  slot: { fontSize: 12, letterSpacing: 0.3 },
  status: { fontSize: 12.5, fontFamily: tokens.font.semibold },
  doneTag: { flexDirection: "row", alignItems: "center", gap: 4 },
  cardTitle: { fontSize: 16, fontFamily: tokens.font.semibold, marginTop: 4 },
  cardMeta: { fontSize: 12.5, marginTop: 2 },
  cardActions: { flexDirection: "row", gap: 8, marginTop: 12, flexWrap: "wrap" },
  add: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 52, borderWidth: 1, borderStyle: "dashed", borderRadius: 12, marginTop: 12 },
  scrim: { flex: 1, justifyContent: "flex-end" },
  sheet: { padding: 16, paddingBottom: 32, borderTopLeftRadius: 16, borderTopRightRadius: 16, gap: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
});
