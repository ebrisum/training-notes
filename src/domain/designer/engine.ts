import type {
  Capability,
  DashboardScope,
  EngineSession,
  ModuleData,
  ModuleRef,
  ModuleState,
  Recipe,
  SeriesPoint,
} from "../../contracts/designer";
import { autoSubtitle, journalSport, metricLabel, sportNoun, unitOf } from "./describe";
import { durationDays, durationSeconds, validateRecipe } from "./validator";

/**
 * On-device recipe engine: Recipe + local sessions → derived shape. Gaps are null, never 0.
 * Journal sessions hold per-session values (means, totals), so filters and calculations work
 * on session values; `where.minDwell` cannot be checked without second-by-second streams and
 * the caveat says so.
 */

/** Metrics with a known device source. When missing, the module keeps its slot as "Device missing". */
export const DEVICE_METRICS: Readonly<Record<string, string>> = {
  power: "power", heart_rate: "heart rate", cadence: "cadence", speed: "speed",
  running_power: "running power", core_temp: "core temperature", hrv: "HRV", rr_intervals: "RR intervals",
  sleep: "sleep", swim_strokes: "a swim device", route: "GPS",
};

const DAY = 86_400_000;
const parseDay = (value: string) => Date.parse(`${value.slice(0, 10)}T00:00:00Z`);
const formatDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function weekStart(ms: number) {
  const day = new Date(ms).getUTCDay();
  return ms - ((day + 6) % 7) * DAY;
}
function isoWeek(ms: number) {
  const date = new Date(ms);
  const thursday = ms + (3 - ((date.getUTCDay() + 6) % 7)) * DAY;
  const yearStart = Date.UTC(new Date(thursday).getUTCFullYear(), 0, 1);
  return Math.floor((thursday - yearStart) / DAY / 7) + 1;
}

export interface EngineInput {
  readonly module: ModuleRef;
  readonly scope: DashboardScope;
  readonly capabilities: readonly Capability[];
  readonly sessions: readonly EngineSession[];
  /** Local date "YYYY-MM-DD" for today. */
  readonly today: string;
}

interface Bucket { key: string; label: string; start: number; end: number; partial: boolean; longLabel: string }

function buckets(by: "day" | "week" | "month", from: number, today: number): Bucket[] {
  const list: Bucket[] = [];
  if (by === "day") {
    for (let t = from; t <= today; t += DAY) list.push({ key: formatDay(t), label: String(new Date(t).getUTCDate()), longLabel: formatDay(t), start: t, end: t + DAY, partial: false });
  } else if (by === "week") {
    for (let t = weekStart(from); t <= today; t += 7 * DAY) list.push({ key: formatDay(t), label: `W${isoWeek(t)}`, longLabel: `Week ${isoWeek(t)}`, start: t, end: t + 7 * DAY, partial: t + 7 * DAY - DAY > today });
  } else {
    const start = new Date(from);
    for (let y = start.getUTCFullYear(), m = start.getUTCMonth(); Date.UTC(y, m, 1) <= today; m === 11 ? (y++, m = 0) : m++) {
      const s = Date.UTC(y, m, 1), e = Date.UTC(m === 11 ? y + 1 : y, m === 11 ? 0 : m + 1, 1);
      list.push({ key: formatDay(s), label: MONTHS[m]!, longLabel: MONTH_NAMES[m]!, start: s, end: e, partial: e - DAY > today });
    }
  }
  return list;
}

const sorted = (xs: readonly number[]) => [...xs].sort((a, b) => a - b);
function quantile(xs: readonly number[], q: number): number {
  const s = sorted(xs);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}
const round = (value: number) => Math.round(value * 100) / 100;

/** Value of a metric for one session, in display units. Null = not recorded. */
export function sessionValue(session: EngineSession, metric: string): number | null {
  if (metric === "sessions") return 1;
  const value = session.values[metric];
  return value === undefined ? null : value;
}

interface Row { session: EngineSession; value: number | null; second: number | null }

/** Aggregate one group of sessions. Additive measures of an empty group are 0; everything else is a gap. */
export function measure(rows: readonly Row[], recipe: Recipe): number | null {
  const fn = recipe.measure.fn;
  if (fn === "count") return rows.length;
  if (fn === "ratio") {
    const pairs = rows.filter((row) => row.value !== null && row.second !== null && row.second !== 0);
    if (!pairs.length) return null;
    const weight = pairs.reduce((sum, row) => sum + row.session.durationSeconds, 0);
    return round(pairs.reduce((sum, row) => sum + (row.value! / row.second!) * row.session.durationSeconds, 0) / weight);
  }
  const present = rows.filter((row) => row.value !== null);
  const xs = present.map((row) => row.value!);
  if (fn === "sum" || fn === "time_in_range") return round(xs.reduce((a, b) => a + b, 0));
  if (!xs.length) return null;
  switch (fn) {
    case "mean": case "rolling_mean": case "change_vs_previous": return round(xs.reduce((a, b) => a + b, 0) / xs.length);
    case "time_weighted_mean": {
      const weight = present.reduce((sum, row) => sum + row.session.durationSeconds, 0);
      return weight ? round(present.reduce((sum, row) => sum + row.value! * row.session.durationSeconds, 0) / weight) : null;
    }
    case "median": return round(quantile(xs, 0.5));
    case "percentile": return round(quantile(xs, (recipe.measure.p ?? 50) / 100));
    case "min": return Math.min(...xs);
    case "max": return Math.max(...xs);
    case "latest": return [...present].sort((a, b) => a.session.startedAt.localeCompare(b.session.startedAt)).at(-1)!.value;
    default: return null;
  }
}

/** Sessions in scope + recipe filters, and why others were dropped. */
export function selectSessions(input: EngineInput, from: number, to: number) {
  const { module, scope } = input;
  const recipe = module.recipe!;
  const s = recipe.data.sessions;
  const sport = journalSport(s?.sport ?? scope.sport);
  const min = s?.minDuration ? durationSeconds(s.minDuration) ?? 0 : 0;
  return input.sessions.filter((session) => {
    const day = parseDay(session.localDate);
    if (day < from || day > to) return false;
    if (s?.id) return session.id === s.id;
    if (sport && session.sport !== sport) return false;
    if (s?.environment && s.environment !== "any" && session.environment !== s.environment) return false;
    if (session.durationSeconds < min) return false;
    if (s?.tags?.length && !s.tags.every((tag) => session.tags.includes(tag))) return false;
    return true;
  });
}

function whereOk(session: EngineSession, recipe: Recipe, capabilities: readonly Capability[]): boolean {
  const where = recipe.data.where;
  if (!where) return true;
  const value = sessionValue(session, where.metric);
  if (value === null) return false;
  if (where.between) return value >= where.between[0] && value <= where.between[1];
  if (where.zone) {
    const zones = capabilities.find((item) => item.metric === where.metric)?.zones ?? [];
    return zoneOf(value, zones) === where.zone;
  }
  return true;
}

export function zoneOf(value: number, zones: readonly number[]): number {
  let zone = 1;
  for (const threshold of zones) if (value >= threshold) zone++;
  return zone;
}

function states(input: EngineInput): ModuleState | null {
  const { module, capabilities, scope } = input;
  const recipe = module.recipe;
  if (!recipe) return { kind: "broken", message: "This module has no recipe.", subtitle: "" };
  const subtitle = autoSubtitle(recipe, scope, capabilities);
  // Placement only matters when a module is inserted; an installed module is checked without it.
  const { placement: _placement, ...placed } = recipe;
  const result = validateRecipe(placed, { capabilities });
  if (result.ok) return null;
  if (result.code === "METRIC_NOT_FOUND") {
    const metric = result.path === "data.metric2" ? recipe.data.metric2! : result.path === "data.where.metric" ? recipe.data.where!.metric : recipe.data.metric;
    if (DEVICE_METRICS[metric]) return { kind: "device_missing", metric, message: `Needs ${DEVICE_METRICS[metric]} · Connect a device`, subtitle };
    return { kind: "broken", message: `${metric} was removed`, subtitle };
  }
  if (result.code === "REQUIREMENT_MISSING" && result.message.includes("GPS"))
    return { kind: "device_missing", metric: "route", message: "Needs GPS · Record an outdoor session", subtitle };
  return { kind: "broken", message: result.message, subtitle };
}

export function noDataMessage(recipe: Recipe, scope: DashboardScope): string {
  const s = recipe.data.sessions;
  const sport = s?.sport ?? scope.sport;
  const noun = sportNoun(sport).replace(/s$/, "");
  const environment = s?.environment && s.environment !== "any" ? `${s.environment} ` : "";
  return `Record your first ${environment}${noun}`;
}

/** Run one module. Pure: same input, same output. */
export function runModule(input: EngineInput): ModuleState {
  const early = states(input);
  if (early) return early;
  const { module, scope, capabilities } = input;
  const recipe = module.recipe!;
  const subtitle = autoSubtitle(recipe, scope, capabilities);
  const today = parseDay(input.today);
  const days = durationDays(recipe.group?.range ?? scope.range) ?? 90;
  const from = today - (days - 1) * DAY;
  const inRange = selectSessions(input, from, today);
  const qualifying = inRange.filter((session) => whereOk(session, recipe, capabilities));
  const metric = recipe.data.metric;
  const metric2 = recipe.data.metric2;
  const rows: Row[] = qualifying.map((session) => ({ session, value: sessionValue(session, metric), second: metric2 ? sessionValue(session, metric2) : null }));
  const unit = recipe.measure.fn === "count" ? undefined : recipe.measure.fn === "ratio" && metric2 ? `${unitOf(metric, capabilities) ?? ""}/${unitOf(metric2, capabilities) ?? ""}` : unitOf(metric, capabilities);
  // "hide" is applied by the renderer (hidden in view mode, visible in edit mode).
  if (!inRange.length) return { kind: "no_data", message: noDataMessage(recipe, scope), subtitle };

  const caveats: string[] = [];
  const noun = sportNoun(recipe.data.sessions?.sport ?? scope.sport);
  const missing = rows.filter((row) => row.value === null && metric !== "sessions" && recipe.measure.fn !== "count").length;
  if (recipe.data.where) caveats.push(`${qualifying.length} of ${inRange.length} ${noun} in range`);
  else if (missing) caveats.push(`${rows.length - missing} of ${rows.length} ${noun} · ${missing} without ${metricLabel(metric, capabilities).toLowerCase()}`);
  if (recipe.data.where?.minDwell) caveats.push("checked on session averages");

  const fn = recipe.measure.fn;
  if (fn === "decoupling" || fn === "best_effort")
    return { kind: "ready", subtitle, caveat: "Needs second-by-second streams", data: { shape: "unsupported", reason: fn === "decoupling" ? "Decoupling needs per-second power and heart rate." : "Best efforts need per-second streams." } };

  const capability = capabilities.find((item) => item.metric === metric)!;
  let data: ModuleData;
  const by = recipe.group?.by;

  if (capability.type === "category_series" || capability.type === "text" || by === "tag" || by === "sport") {
    const counts = new Map<string, number>();
    for (const row of rows) {
      const labels = metric === "tags" || by === "tag" ? row.session.tags : metric === "sport" || by === "sport" ? [row.session.sport] : row.session.notes ? ["With notes"] : ["Without notes"];
      for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + (by === "tag" || by === "sport" ? (row.value ?? 0) : 1));
    }
    const days: SeriesPoint[] = buckets("day", from, today).map((bucket) => ({ key: bucket.key, label: bucket.label, value: rows.filter((row) => row.session.localDate === bucket.key).length || null }));
    data = { shape: "categorical", rows: [...counts].map(([label, value]) => ({ label, value: round(value) })).sort((a, b) => b.value - a.value), days };
  } else if (fn === "distribution" || fn === "time_in_zones") {
    const present = rows.filter((row) => row.value !== null);
    if (!present.length) return { kind: "no_data", message: noDataMessage(recipe, scope), subtitle };
    const xs = present.map((row) => row.value!);
    const summary = { min: Math.min(...xs), q1: round(quantile(xs, 0.25)), median: round(quantile(xs, 0.5)), q3: round(quantile(xs, 0.75)), max: Math.max(...xs) };
    if (fn === "time_in_zones") {
      const zones = capability.zones ?? [];
      const hours = new Array(zones.length + 1).fill(0) as number[];
      for (const row of present) hours[zoneOf(row.value!, zones) - 1]! += row.session.durationSeconds / 3600;
      data = { shape: "distribution", unit: "h", zoned: true, summary, bins: hours.map((value, index) => ({ label: `Z${index + 1}`, value: round(value) })) };
    } else {
      const count = recipe.measure.bins ?? 8;
      const lo = summary.min, width = (summary.max - lo) / count || 1;
      const bins = Array.from({ length: count }, (_, index) => ({ label: `${Math.round(lo + index * width)}`, value: 0 }));
      for (const x of xs) bins[Math.min(count - 1, Math.floor((x - lo) / width))]!.value++;
      data = { shape: "distribution", unit, zoned: false, summary, bins };
    }
  } else if (metric2 && by === "session" && fn !== "ratio") {
    const points = rows.filter((row) => row.value !== null && row.second !== null).map((row) => ({ x: row.second!, y: row.value!, month: new Date(parseDay(row.session.localDate)).getUTCMonth() }));
    caveats.unshift(`${points.length} sessions`);
    data = { shape: "pair_per_session", xUnit: unitOf(metric2, capabilities), yUnit: unitOf(metric, capabilities), points };
  } else if (by === "day" || by === "week" || by === "month") {
    const list = buckets(by, from, today);
    const seriesFor = (pick: (row: Row) => number | null) => list.map((bucket): SeriesPoint => {
      const group = rows.filter((row) => { const day = parseDay(row.session.localDate); return day >= bucket.start && day < bucket.end; }).map((row) => ({ ...row, value: pick(row) }));
      return { key: bucket.key, label: bucket.label, value: measure(group, recipe), partial: bucket.partial };
    });
    let main = seriesFor((row) => row.value);
    if (fn === "rolling_mean") {
      const window = durationDays(recipe.measure.window ?? "P28D") ?? 28;
      main = main.map((point, index) => {
        const slice = main.slice(Math.max(0, index - window + 1), index + 1).map((item) => item.value).filter((value): value is number => value !== null);
        return { ...point, value: slice.length ? round(slice.reduce((a, b) => a + b, 0) / slice.length) : null };
      });
    }
    const series = [main];
    if (metric2 && fn !== "ratio") series.push(seriesFor((row) => row.second));
    const complete = main.filter((point) => !point.partial && point.value !== null).map((point) => point.value!);
    const headline = complete.length ? round(complete.reduce((a, b) => a + b, 0) / complete.length) : null;
    const gaps = main.filter((point) => point.value === null && !point.partial);
    if (gaps.length && by === "month") caveats.push(`${gaps.map((point) => MONTH_NAMES[new Date(parseDay(point.key)).getUTCMonth()]).join(", ")}: no qualifying ${noun}`);
    else if (gaps.length) caveats.push(`${gaps.length} empty ${by}s shown as gaps`);
    if (main.at(-1)?.partial) caveats.push(`this ${by} partial`);
    data = { shape: "period_series", unit, series, goal: recipe.goal, headline };
  } else {
    const value = measure(rows, recipe);
    const prevRows: Row[] = selectSessions(input, from - days * DAY, from - DAY).filter((session) => whereOk(session, recipe, capabilities)).map((session) => ({ session, value: sessionValue(session, metric), second: metric2 ? sessionValue(session, metric2) : null }));
    const previous = measure(prevRows, recipe);
    const weeks = buckets("week", from, today);
    const trend = weeks.map((bucket): SeriesPoint => ({ key: bucket.key, label: bucket.label, partial: bucket.partial, value: measure(rows.filter((row) => { const day = parseDay(row.session.localDate); return day >= bucket.start && day < bucket.end; }), recipe) }));
    data = { shape: "value", value: fn === "change_vs_previous" && value !== null && previous !== null ? round(value - previous) : value, unit, previous, goal: recipe.goal, trend };
  }
  if (recipe.data.where && !caveats.some((text) => text.includes("in range")) && rows.length < inRange.length) caveats.push(`${rows.length} of ${inRange.length} ${noun} qualify`);
  return { kind: "ready", data, subtitle, caveat: caveats.join(" · ") };
}

/** Results cache keyed by (recipe hash, data version). Recompute only when new sessions arrive. */
export class ModuleCache {
  private readonly entries = new Map<string, ModuleState>();
  constructor(private readonly limit = 200) {}
  get(input: EngineInput, dataVersion: string): ModuleState {
    const key = `${dataVersion}|${input.today}|${JSON.stringify(input.scope)}|${input.module.size}|${JSON.stringify(input.module.recipe ?? null)}|${JSON.stringify(input.capabilities)}`;
    const hit = this.entries.get(key);
    if (hit) return hit;
    const value = runModule(input);
    if (this.entries.size >= this.limit) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, value);
    return value;
  }
  get size() { return this.entries.size; }
}

/** ≤ 24 aggregate numbers a level-1 AI may see for a draft (preview_stats). */
export function previewStats(state: ModuleState): readonly { label: string; value: number | null }[] {
  if (state.kind !== "ready") return [];
  const { data } = state;
  switch (data.shape) {
    case "value": return [{ label: "value", value: data.value }, { label: "previous", value: data.previous ?? null }];
    case "period_series": return data.series.flatMap((series, index) => series.filter((point) => !point.partial).map((point) => ({ label: `${index ? "series2 " : ""}${point.label}`, value: point.value }))).slice(-24);
    case "distribution": return data.bins.slice(0, 24).map((bin) => ({ label: bin.label, value: bin.value }));
    case "categorical": return data.rows.slice(0, 24).map((row) => ({ label: row.label, value: row.value }));
    case "pair_per_session": return [{ label: "sessions", value: data.points.length }];
    default: return [];
  }
}
