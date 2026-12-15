import type {
  DataQuery,
  DataQueryResult,
  JournalEntry,
  Observation,
  SessionSummary,
  TrainingSession,
} from "../contracts";
export const GPX_MAX_BYTES = 2 * 1024 * 1024;
export const GPX_MAX_POINTS = 20_000;
export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code < 0x80) bytes++;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(++index);
      if (!(next >= 0xdc00 && next <= 0xdfff))
        throw new Error("Invalid Unicode in source");
      bytes += 4;
    } else if (code >= 0xdc00 && code <= 0xdfff)
      throw new Error("Invalid Unicode in source");
    else bytes += 3;
  }
  return bytes;
}
export function localDateAt(instant: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(instant));
  return `${parts.find((part) => part.type === "year")!.value}-${parts.find((part) => part.type === "month")!.value}-${parts.find((part) => part.type === "day")!.value}`;
}
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(`${value}T12:00:00Z`);
  return (
    Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value
  );
}
export function validateDataQuery(query: DataQuery): void {
  if (
    !query ||
    typeof query !== "object" ||
    Object.keys(query).some(
      (key) =>
        ![
          "fromLocalDate",
          "toLocalDateExclusive",
          "sport",
          "tags",
          "limit",
        ].includes(key),
    )
  )
    throw new Error("Invalid data query");
  if (
    !isCalendarDate(query.fromLocalDate) ||
    !isCalendarDate(query.toLocalDateExclusive) ||
    query.fromLocalDate >= query.toLocalDateExclusive
  )
    throw new Error("Invalid half-open date range");
  if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 500)
    throw new Error("Query limit must be 1–500");
  if (
    query.sport !== undefined &&
    !["bike", "run", "swim", "strength", "other"].includes(query.sport)
  )
    throw new Error("Invalid query sport");
  if (
    query.tags !== undefined &&
    (!Array.isArray(query.tags) ||
      query.tags.length > 20 ||
      !query.tags.every(
        (tag) => typeof tag === "string" && tag.length > 0 && tag.length <= 80,
      ))
  )
    throw new Error("Invalid query tags");
}
function summarizeSession(entry: TrainingSession): SessionSummary {
  return {
    id: entry.id,
    revision: entry.revision,
    sport: entry.sport,
    localDate: entry.localDate,
    startedAt: entry.startedAt,
    durationBasis: entry.schemaVersion !== 1 ? entry.durationBasis : "reported",
    durationSeconds: entry.durationSeconds,
    distanceMeters: entry.distanceMeters,
    averagePowerWatts: entry.averagePowerWatts,
    averageHeartRateBpm: entry.averageHeartRateBpm,
  };
}

export function querySessions(
  entries: readonly JournalEntry[],
  query: DataQuery,
): DataQueryResult {
  validateDataQuery(query);
  const matching = entries
    .filter(
      (entry): entry is TrainingSession =>
        entry.kind === "session" &&
        entry.localDate >= query.fromLocalDate &&
        entry.localDate < query.toLocalDateExclusive &&
        (query.sport === undefined || entry.sport === query.sport) &&
        (query.tags ?? []).every((tag) => entry.tags.includes(tag)),
    )
    .sort(
      (left, right) =>
        right.localDate.localeCompare(left.localDate) ||
        Date.parse(right.startedAt) - Date.parse(left.startedAt) ||
        left.id.localeCompare(right.id),
    );
  return {
    entries: matching.slice(0, query.limit).map(summarizeSession),
    inputRevision: JSON.stringify(
      matching.map((entry) => [entry.id, entry.revision]),
    ),
    truncated: matching.length > query.limit,
    coverage: "unknown",
  };
}
export function normalizeObservation(value: {
  instant: string;
  latitudeDegrees: number;
  longitudeDegrees: number;
  segment: number;
}): Observation {
  if (
    !Number.isFinite(value.latitudeDegrees) ||
    value.latitudeDegrees < -90 ||
    value.latitudeDegrees > 90 ||
    !Number.isFinite(value.longitudeDegrees) ||
    value.longitudeDegrees < -180 ||
    value.longitudeDegrees > 180
  )
    throw new Error("Invalid GPX coordinates");
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(
      value.instant,
    ) ||
    !Number.isFinite(Date.parse(value.instant))
  )
    throw new Error(
      "GPX trackpoints require valid timezone-qualified timestamps",
    );
  const datePart = value.instant.slice(0, 10);
  if (!isCalendarDate(datePart)) throw new Error("Invalid GPX timestamp date");
  const hour = Number(value.instant.slice(11, 13)),
    minute = Number(value.instant.slice(14, 16)),
    second = Number(value.instant.slice(17, 19));
  if (hour > 23 || minute > 59 || second > 59)
    throw new Error("Invalid GPX timestamp time");
  const offset = value.instant.match(/([+-])(\d{2}):(\d{2})$/);
  if (
    offset &&
    (Number(offset[2]) > 14 ||
      Number(offset[3]) > 59 ||
      (Number(offset[2]) === 14 && Number(offset[3]) !== 0))
  )
    throw new Error("Invalid GPX timestamp offset");
  return { ...value, instant: new Date(value.instant).toISOString() };
}
export function distanceWithinSegments(
  points: readonly Observation[],
): number | null {
  let meters = 0;
  let observedEdges = 0;
  for (let index = 1; index < points.length; index++) {
    const before = points[index - 1]!,
      after = points[index]!;
    if (before.segment !== after.segment) continue;
    observedEdges++;
    const radians = Math.PI / 180;
    const latitudeDelta =
      (after.latitudeDegrees - before.latitudeDegrees) * radians;
    const longitudeDelta =
      (after.longitudeDegrees - before.longitudeDegrees) * radians;
    const a =
      Math.sin(latitudeDelta / 2) ** 2 +
      Math.cos(before.latitudeDegrees * radians) *
        Math.cos(after.latitudeDegrees * radians) *
        Math.sin(longitudeDelta / 2) ** 2;
    meters +=
      6_371_000 *
      2 *
      Math.atan2(Math.sqrt(Math.min(1, a)), Math.sqrt(Math.max(0, 1 - a)));
  }
  return observedEdges ? meters : null;
}
