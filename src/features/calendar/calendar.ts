import type { JournalEntry } from "../../contracts";
export interface CalendarDay {
  readonly date: string;
  readonly day: number;
  readonly inMonth: boolean;
}
export function entriesOnDay(
  entries: readonly JournalEntry[],
  date: string,
): readonly JournalEntry[] {
  return entries.filter((entry) => entry.localDate === date);
}
export function calendarDaysWithCounts(
  anchor: string,
  entries: readonly JournalEntry[],
  list: boolean,
): readonly (CalendarDay & { count: number })[] {
  const counts = new Map<string, number>();
  for (const entry of entries)
    counts.set(entry.localDate, (counts.get(entry.localDate) ?? 0) + 1);
  return calendarMonth(anchor)
    .filter((day) => !list || day.inMonth)
    .map((day) => ({ ...day, count: counts.get(day.date) ?? 0 }));
}
export function initialCalendarDate(
  entries: readonly JournalEntry[],
  synthetic: boolean,
  today: string,
): string {
  return synthetic && entries.length
    ? entries.reduce(
        (latest, entry) =>
          entry.localDate > latest ? entry.localDate : latest,
        entries[0]!.localDate,
      )
    : today;
}
export function calendarMonth(anchor: string): readonly CalendarDay[] {
  const [year, month] = anchor.split("-").map(Number);
  if (!year || !month || month < 1 || month > 12)
    throw new Error("Invalid calendar month");
  const first = new Date(Date.UTC(year, month - 1, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from(
    { length: Math.ceil((offset + count) / 7) * 7 },
    (_, index) => {
      const date = new Date(Date.UTC(year, month - 1, index - offset + 1));
      return {
        date: date.toISOString().slice(0, 10),
        day: date.getUTCDate(),
        inMonth: date.getUTCMonth() === month - 1,
      };
    },
  );
}
export function moveMonth(anchor: string, delta: number): string {
  const [year, month] = anchor.split("-").map(Number);
  if (!year || !month) throw new Error("Invalid month");
  return new Date(Date.UTC(year, month - 1 + delta, 1))
    .toISOString()
    .slice(0, 10);
}
export function monthTitle(anchor: string): string {
  return new Date(`${anchor.slice(0, 7)}-01T12:00:00Z`).toLocaleDateString(
    "en",
    { month: "long", year: "numeric", timeZone: "UTC" },
  );
}
export function dayTitle(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}
