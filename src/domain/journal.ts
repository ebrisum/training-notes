import type { JournalEntry, Sport } from "../contracts";
const sportLabels: Record<Sport, string> = {
  bike: "Cycling",
  run: "Running",
  swim: "Swimming",
  strength: "Strength",
  other: "Other",
};
export function filterEntries(
  entries: readonly JournalEntry[],
  query: string,
): readonly JournalEntry[] {
  const needle = query.trim().toLocaleLowerCase();
  return entries
    .filter((entry) =>
      `${entry.title} ${entry.notes} ${entry.tags.join(" ")} ${entry.kind === "session" ? sportLabels[entry.sport] : "note"}`
        .toLocaleLowerCase()
        .includes(needle),
    )
    .sort(
      (a, b) =>
        b.localDate.localeCompare(a.localDate) ||
        Date.parse(b.startedAt) - Date.parse(a.startedAt) ||
        a.id.localeCompare(b.id),
    );
}
export function groupEntriesByMonth(
  entries: readonly JournalEntry[],
): readonly { key: string; title: string; entries: readonly JournalEntry[] }[] {
  const groups = new Map<string, JournalEntry[]>();
  for (const entry of filterEntries(entries, "")) {
    const key = entry.localDate.slice(0, 7);
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }
  return Array.from(groups, ([key, items]) => ({
    key,
    title: new Intl.DateTimeFormat("en", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${key}-01T12:00:00Z`)),
    entries: items,
  }));
}
export function formatEntryDay(entry: JournalEntry): {
  weekday: string;
  day: string;
} {
  const date = new Date(`${entry.localDate}T12:00:00Z`);
  return {
    weekday: new Intl.DateTimeFormat("en", {
      weekday: "short",
      timeZone: "UTC",
    })
      .format(date)
      .toUpperCase(),
    day: String(date.getUTCDate()),
  };
}
export function formatEntrySummary(entry: JournalEntry): string {
  if (entry.kind === "note") return "Note";
  const minutes = Math.round(entry.durationSeconds / 60);
  const duration =
    minutes < 60
      ? `${minutes} min`
      : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
  const details = [
    sportLabels[entry.sport],
    entry.schemaVersion !== 1 ? `${duration} ${entry.durationBasis}` : duration,
  ];
  if (entry.distanceMeters !== null)
    details.push(
      `${(entry.distanceMeters / 1000).toLocaleString("en", { maximumFractionDigits: 1 })} km`,
    );
  if (entry.averagePowerWatts !== null)
    details.push(`${Math.round(entry.averagePowerWatts)} W`);
  if (entry.averageHeartRateBpm !== null)
    details.push(`${Math.round(entry.averageHeartRateBpm)} bpm`);
  return details.join(" · ");
}
