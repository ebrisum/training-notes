import React, { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { router, useFocusEffect } from "expo-router";
import {
  Button,
  Header,
  IconButton,
  Loading,
  Screen,
  Status,
  Tag,
  Text,
  tokens,
  useTheme,
} from "../../design-system";
import { useApp } from "../../presentation";
import { cleanPlanTitle } from "../../domain";
import { EntryRow } from "../journal";
import type { JournalEntry } from "../../contracts";
import type { CalendarExchangePort, CalendarItem } from "../../contracts/calendarExchange";
import { formatCalendarTime } from "./CalendarExchangeScreen";
import { calendarMarkerText } from "./calendarEditor";
import {
  calendarDaysWithCounts,
  dayTitle,
  entriesOnDay,
  initialCalendarDate,
  monthTitle,
  moveMonth,
} from "./calendar";
const weekdays = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
export function CalendarScreen() {
  const { state, reload } = useApp();
  if (state.status !== "ready")
    return (
      <Screen>
        <Header title="Calendar" />
        {state.status === "loading" ? (
          <Loading />
        ) : (
          <Status
            title="Couldn’t open local entries"
            message="Your local files are preserved."
            retry={reload}
          />
        )}
      </Screen>
    );
  return (
    <ReadyCalendar
      entries={state.entries}
      synthetic={state.runtime.synthetic}
      exchange={state.runtime.calendarExchange}
    />
  );
}
function ReadyCalendar({
  entries,
  synthetic,
  exchange,
}: {
  entries: readonly JournalEntry[];
  synthetic: boolean;
  exchange?: CalendarExchangePort | undefined;
}) {
  const theme = useTheme();
  const dimensions = useWindowDimensions();
  const listCalendar =
    dimensions.fontScale > tokens.layout.largeTextScale ||
    (Math.min(dimensions.width, tokens.layout.contentMax) -
      tokens.space.xl * 2) /
      7 <
      tokens.layout.target;
  const initial = initialCalendarDate(
    entries,
    synthetic,
    new Date().toLocaleDateString("en-CA"),
  );
  const [selected, setSelected] = useState(initial);
  const [anchor, setAnchor] = useState(initial);
  const [schedule, setSchedule] = useState<readonly CalendarItem[]>([]);
  const [scheduleError, setScheduleError] = useState(false);
  useFocusEffect(useCallback(() => {
    let active = true;
    void exchange?.getState().then((view) => {
      if (active) { setSchedule(view.items); setScheduleError(false); }
    }).catch(() => { if (active) setScheduleError(true); });
    return () => { active = false; };
  }, [exchange]));
  const days = calendarDaysWithCounts(anchor, entries, listCalendar);
  const selectedEntries = entriesOnDay(entries, selected);
  const plannedByDate = useMemo(() => {
    const byDate = new Map<string, CalendarItem[]>();
    for (const item of schedule) {
      const items = byDate.get(item.date) ?? [];
      items.push(item);
      byDate.set(item.date, items);
    }
    return byDate;
  }, [schedule]);
  const selectedSchedule = plannedByDate.get(selected) ?? [];
  return (
    <Screen>
      <Header
        title={monthTitle(anchor)}
        action={
          <View style={styles.controls}>
            <IconButton
              label="Previous month"
              onPress={() => {
                const next = moveMonth(anchor, -1);
                setAnchor(next);
                setSelected(next);
              }}
            >
              <ChevronLeft
                color={theme.ink}
                size={tokens.layout.icon}
                strokeWidth={tokens.layout.stroke}
              />
            </IconButton>
            <IconButton
              label="Next month"
              onPress={() => {
                const next = moveMonth(anchor, 1);
                setAnchor(next);
                setSelected(next);
              }}
            >
              <ChevronRight
                color={theme.ink}
                size={tokens.layout.icon}
                strokeWidth={tokens.layout.stroke}
              />
            </IconButton>
          </View>
        }
      />
      {synthetic && <Tag>Synthetic development data</Tag>}
      {!synthetic && exchange ? <Button label="Synchronize calendars" secondary onPress={() => router.push("/calendar-exchange")} /> : null}
      {scheduleError ? <Text muted>Couldn’t load the planned schedule.</Text> : null}
      <View>
        {!listCalendar && (
          <View style={styles.weekdays}>
            {weekdays.map((day) => (
              <View key={day} style={styles.weekday}>
                <Text variant="caption" muted>
                  {day}
                </Text>
              </View>
            ))}
          </View>
        )}
        <View style={[styles.grid, { borderColor: theme.border }]}>
          {days.map((day) => {
            const scheduled = plannedByDate.get(day.date)?.length ?? 0;
            return (
              <Pressable
                key={day.date}
                accessibilityRole="button"
                accessibilityLabel={`${dayTitle(day.date)}, ${day.count} journal entries, ${scheduled} planned workouts`}
                accessibilityState={{ selected: selected === day.date }}
                onPress={() => {
                  setSelected(day.date);
                  if (!day.inMonth) setAnchor(day.date);
                }}
                style={[
                  styles.day,
                  listCalendar && styles.listDay,
                  {
                    borderColor: theme.border,
                    backgroundColor:
                      selected === day.date ? theme.accentSurface : theme.paper,
                  },
                ]}
              >
                <View
                  style={[
                    styles.date,
                    {
                      backgroundColor:
                        selected === day.date ? theme.forest : undefined,
                    },
                  ]}
                >
                  <Text
                    variant="small"
                    style={{
                      color:
                        selected === day.date
                          ? theme.onAccent
                          : day.inMonth
                            ? theme.ink
                            : theme.secondaryText,
                    }}
                  >
                    {listCalendar ? dayTitle(day.date) : day.day}
                  </Text>
                </View>
                <Text variant="caption" accessibilityElementsHidden>
                  {day.count ? "—" : ""}{scheduled ? "•" : ""}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <Text variant="small" muted>
        — Journal entry   • Planned workout
      </Text>
      <View>
        <Text
          accessibilityRole="header"
          variant="heading"
          style={styles.heading}
        >
          {dayTitle(selected)}
        </Text>
        {selectedSchedule.map((item) => <View key={item.id} style={styles.plannedRow}>
          <Text variant="session">{cleanPlanTitle(item.title).title}</Text>
          <Text variant="small" muted>{[cleanPlanTitle(item.title).slot, cleanPlanTitle(item.title).zone, cleanPlanTitle(item.title).duration].filter(Boolean).map((part) => `${part} · `).join("")}{formatCalendarTime(item.time)} · {item.source === "import" ? "Imported plan" : item.source === "custom" ? "Custom session" : "Training plan"}</Text>
          {item.metadata ? <Text variant="small">{calendarMarkerText(item.metadata)}</Text> : null}
          {exchange && item.source !== "plan" ? <Button secondary label={`Edit ${cleanPlanTitle(item.title).title}`} onPress={() => router.push({ pathname: "/calendar-exchange", params: { item: item.id } })} /> : null}
        </View>)}
        {selectedEntries.length ? (
          selectedEntries.map((entry) => (
            <EntryRow key={entry.id} entry={entry} />
          ))
        ) : selectedSchedule.length === 0 ? (
          <Status
            title="No entries on this day"
            message="Unmarked days have no journal entries."
          />
        ) : null}
      </View>
      {!synthetic && (
        <>
        {exchange ? <Button label="Add calendar session" secondary onPress={() => router.push({ pathname: "/calendar-exchange", params: { date: selected } })} /> : null}
        <Button
          label="Plan workouts for this day"
          secondary
          onPress={() =>
            router.push({ pathname: "/training", params: { date: selected } })
          }
        />
        </>
      )}
    </Screen>
  );
}
const styles = StyleSheet.create({
  plannedRow: { gap: tokens.space.xs, marginBottom: tokens.space.md },
  controls: { flexDirection: "row" },
  weekdays: { flexDirection: "row", marginBottom: tokens.space.lg },
  weekday: { width: `${100 / 7}%`, alignItems: "center" },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    borderTopWidth: tokens.layout.border,
  },
  day: {
    width: `${100 / 7}%`,
    minHeight: tokens.layout.calendarCell,
    paddingVertical: tokens.space.sm,
    alignItems: "center",
    borderBottomWidth: tokens.layout.border,
    gap: tokens.space.xs,
  },
  listDay: {
    width: "100%",
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: tokens.space.md,
  },
  date: {
    minWidth: tokens.layout.calendarDate,
    minHeight: tokens.layout.calendarDate,
    borderRadius: tokens.radius.round,
    alignItems: "center",
    justifyContent: "center",
  },
  heading: { marginBottom: tokens.space.md },
});
