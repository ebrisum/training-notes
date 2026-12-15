/** Activity profiles: live pages, behaviour and the summary layout per activity (SPEC §4). Pure. */
import type { ActivityProfile, ActivityProfileSet, ActivityUsage, ProfilePage, ProfilePageType, SummarySection, TimeSlot } from "../contracts/activityProfile";
import { isKnownMetric } from "./metricRegistry";

export const PAGE_TYPES: readonly ProfilePageType[] = ["main", "lap", "workout", "map"];
export const PAGE_LABELS: Record<ProfilePageType, string> = { main: "Main", lap: "Lap", workout: "Workout", map: "Map" };
/** Most fields a page type holds. */
export const PAGE_SLOT_LIMITS: Record<ProfilePageType, number> = { main: 6, lap: 4, workout: 2, map: 3 };
export const SUMMARY_SECTIONS: readonly SummarySection[] = ["map", "notes", "chart", "moments", "laps", "plan"];
export const SECTION_LABELS: Record<SummarySection, string> = { map: "Map", notes: "Notes & RPE", chart: "Chart", moments: "Moments", laps: "Laps", plan: "Compare to plan" };
export const ACTIVITY_SPORTS = ["run", "ride", "swim", "walk", "hike", "strength", "other"] as const;
export const ACTIVITY_LABELS: Record<string, string> = { run: "run", ride: "ride", swim: "Swim", walk: "walk", hike: "Hike", strength: "Strength", other: "Other" };

/** "Outdoor run", "Indoor ride", "Swim". */
export function profileName(profile: Pick<ActivityProfile, "sport" | "environment">): string {
  const base = ACTIVITY_LABELS[profile.sport] ?? profile.sport;
  if (profile.sport === "swim" || profile.sport === "strength" || profile.sport === "hike" || profile.sport === "other") return base;
  return `${profile.environment === "indoor" ? "Indoor" : "Outdoor"} ${base}`;
}

/** Journal sport for an activity id; ids the journal doesn't know are stored as "other". */
export function journalSport(sport: string): "bike" | "run" | "swim" | "strength" | "other" {
  if (sport === "ride") return "bike";
  if (sport === "run" || sport === "swim" || sport === "strength") return sport;
  return "other";
}

function profile(id: string, sport: string, environment: "indoor" | "outdoor", pages: ProfilePage[], summaryMetrics: string[], sections: SummarySection[], extra: Partial<ActivityProfile> = {}): ActivityProfile {
  return { id, sport, environment, pages, autoPause: environment === "outdoor", autoLap: { by: "off" }, keepScreenOn: true, alerts: "vibrate", summary: { metrics: summaryMetrics, sections }, ...extra };
}

export function defaultProfiles(): ActivityProfile[] {
  return [
    profile("outdoor-run", "run", "outdoor",
      [{ type: "map", slots: ["pace", "heart_rate", "distance"] }, { type: "main", slots: ["elapsed", "pace", "heart_rate", "cadence"] }, { type: "lap", slots: ["lap_time", "lap_pace", "lap_heart_rate"] }],
      ["duration", "distance", "avg_pace", "avg_heart_rate", "time_in_zones", "elevation_gain"], ["map", "notes", "chart", "moments", "laps"],
      { autoLap: { by: "distance", value: 1000 } }),
    profile("indoor-ride", "ride", "indoor",
      [{ type: "main", slots: ["elapsed", "power_3s", "heart_rate", "cadence", "target"] }, { type: "lap", slots: ["lap_power", "lap_heart_rate", "power_vs_target"] }, { type: "workout", slots: ["workout_steps", "next_step"] }],
      ["duration", "avg_power", "avg_heart_rate", "decoupling", "time_in_zones", "normalized_power"], ["notes", "chart", "moments", "laps"]),
    profile("outdoor-ride", "ride", "outdoor",
      [{ type: "map", slots: ["speed", "power_3s", "distance"] }, { type: "main", slots: ["elapsed", "power_3s", "heart_rate", "cadence"] }],
      ["duration", "distance", "avg_speed", "avg_power", "avg_heart_rate", "elevation_gain"], ["map", "notes", "chart", "moments", "laps"]),
    profile("swim", "swim", "indoor",
      [{ type: "main", slots: ["elapsed", "heart_rate", "lap"] }],
      ["duration", "avg_heart_rate"], ["notes", "laps"], { autoPause: false }),
    profile("outdoor-walk", "walk", "outdoor",
      [{ type: "map", slots: ["avg_pace", "heart_rate", "distance"] }],
      ["duration", "distance", "avg_pace", "elevation_gain"], ["map", "notes", "moments"]),
    profile("strength", "strength", "indoor",
      [{ type: "main", slots: ["elapsed", "heart_rate", "clock"] }],
      ["duration", "avg_heart_rate", "max_heart_rate"], ["notes", "chart"], { autoPause: false, alerts: "off" }),
  ];
}

export const emptyActivityProfiles = (): ActivityProfileSet => ({ version: 1, revision: 0, profiles: defaultProfiles() });

/* ---------- validation ---------- */

const ID = /^[a-z0-9-]{1,40}$/;

function parsePage(value: unknown): ProfilePage {
  if (!value || typeof value !== "object") throw new Error("Invalid page");
  const { type, slots } = value as Record<string, unknown>;
  if (!PAGE_TYPES.includes(type as ProfilePageType)) throw new Error("Invalid page type");
  if (!Array.isArray(slots) || slots.length > PAGE_SLOT_LIMITS[type as ProfilePageType] || !slots.every((slot) => typeof slot === "string" && isKnownMetric(slot))) throw new Error("Invalid page fields");
  return { type: type as ProfilePageType, slots: [...slots] as string[] };
}

export function parseActivityProfile(value: unknown): ActivityProfile {
  if (!value || typeof value !== "object") throw new Error("Invalid activity profile");
  const v = value as Record<string, unknown>;
  if (typeof v.id !== "string" || !ID.test(v.id)) throw new Error("Invalid profile id");
  if (typeof v.sport !== "string" || !(ACTIVITY_SPORTS as readonly string[]).includes(v.sport)) throw new Error("Invalid sport");
  if (v.environment !== "indoor" && v.environment !== "outdoor") throw new Error("Invalid environment");
  if (!Array.isArray(v.pages) || v.pages.length < 1 || v.pages.length > 8) throw new Error("A profile needs 1 to 8 pages");
  const pages = v.pages.map(parsePage);
  const autoLap = v.autoLap as Record<string, unknown> | undefined;
  if (!autoLap || !["distance", "time", "off"].includes(autoLap.by as string)) throw new Error("Invalid auto-lap");
  if (autoLap.by !== "off" && !(typeof autoLap.value === "number" && Number.isFinite(autoLap.value) && autoLap.value > 0 && autoLap.value <= 1_000_000)) throw new Error("Invalid auto-lap value");
  if (typeof v.autoPause !== "boolean" || typeof v.keepScreenOn !== "boolean") throw new Error("Invalid behaviour");
  if (!["vibrate", "sound", "off"].includes(v.alerts as string)) throw new Error("Invalid alerts");
  const summary = v.summary as Record<string, unknown> | undefined;
  if (!summary || !Array.isArray(summary.metrics) || summary.metrics.length > 24 || !summary.metrics.every((id) => typeof id === "string" && isKnownMetric(id))) throw new Error("Invalid summary metrics");
  if (new Set(summary.metrics).size !== summary.metrics.length) throw new Error("Duplicate summary metric");
  if (!Array.isArray(summary.sections) || !summary.sections.every((section) => SUMMARY_SECTIONS.includes(section as SummarySection))) throw new Error("Invalid summary sections");
  return {
    id: v.id, sport: v.sport, environment: v.environment, pages,
    autoPause: v.autoPause, autoLap: autoLap.by === "off" ? { by: "off" } : { by: autoLap.by as "distance" | "time", value: autoLap.value as number },
    keepScreenOn: v.keepScreenOn, alerts: v.alerts as ActivityProfile["alerts"],
    summary: { metrics: [...summary.metrics] as string[], sections: SUMMARY_SECTIONS.filter((section) => (summary.sections as unknown[]).includes(section)) },
  };
}

export function parseActivityProfiles(value: unknown): ActivityProfileSet {
  if (!value || typeof value !== "object") throw new Error("Invalid activity profiles");
  const v = value as Record<string, unknown>;
  if (v.version !== 1 || !Number.isSafeInteger(v.revision) || (v.revision as number) < 0) throw new Error("Unsupported activity profiles");
  if (!Array.isArray(v.profiles) || v.profiles.length < 1 || v.profiles.length > 24) throw new Error("Invalid activity profiles");
  const profiles = v.profiles.map(parseActivityProfile);
  if (new Set(profiles.map((item) => item.id)).size !== profiles.length) throw new Error("Duplicate profile id");
  const usage = v.usage === undefined ? undefined : parseUsage(v.usage);
  return { version: 1, revision: v.revision as number, profiles, ...(usage ? { usage } : {}) };
}

const SLOTS: readonly TimeSlot[] = ["morning", "afternoon", "evening", "night"];

function parseUsage(value: unknown): ActivityUsage {
  if (!value || typeof value !== "object") throw new Error("Invalid activity usage");
  const { last, counts } = value as Record<string, unknown>;
  if (!last || typeof last !== "object" || !counts || typeof counts !== "object") throw new Error("Invalid activity usage");
  const cleanLast: ActivityUsage["last"] = {};
  for (const slot of SLOTS) {
    const item = (last as Record<string, unknown>)[slot] as { activity?: unknown; environment?: unknown } | undefined;
    if (item === undefined) continue;
    if (!(ACTIVITY_SPORTS as readonly string[]).includes(item.activity as string) || (item.environment !== "indoor" && item.environment !== "outdoor")) throw new Error("Invalid activity usage");
    (cleanLast as Record<string, unknown>)[slot] = { activity: item.activity, environment: item.environment };
  }
  const cleanCounts: Record<string, number> = {};
  for (const [activity, count] of Object.entries(counts as Record<string, unknown>)) {
    if (!(ACTIVITY_SPORTS as readonly string[]).includes(activity) || !Number.isSafeInteger(count) || (count as number) < 0) throw new Error("Invalid activity usage");
    cleanCounts[activity] = Math.min(count as number, 1_000_000);
  }
  return { last: cleanLast, counts: cleanCounts };
}

/** Morning 05–12, afternoon 12–17, evening 17–22, night otherwise (local hour). */
export function timeSlot(hour: number): TimeSlot {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 22) return "evening";
  return "night";
}

export function noteActivityStart(set: ActivityProfileSet, activity: string, environment: "indoor" | "outdoor", hour: number): ActivityProfileSet {
  const usage = set.usage ?? { last: {}, counts: {} };
  return { ...set, usage: { last: { ...usage.last, [timeSlot(hour)]: { activity, environment } }, counts: { ...usage.counts, [activity]: (usage.counts[activity] ?? 0) + 1 } } };
}

/** The preselection when no plan applies: last start in this time slot, else outdoor run. */
export function preselection(set: ActivityProfileSet, hour: number): { activity: string; environment: "indoor" | "outdoor" } {
  return set.usage?.last[timeSlot(hour)] ?? { activity: "run", environment: "outdoor" };
}

/** Tiles Run, Ride, Swim, Strength, Walk ordered by use (most used first); ties keep this order. */
export const TILE_ACTIVITIES = ["run", "ride", "swim", "strength", "walk"] as const;
export function orderedActivities(usage: ActivityUsage | undefined): string[] {
  const counts = usage?.counts ?? {};
  return [...TILE_ACTIVITIES].sort((a, b) => (counts[b] ?? 0) - (counts[a] ?? 0));
}

/** Route sport for an activity: rides use bike routes, everything on foot uses run routes. */
export function routeSport(activity: string): "run" | "bike" {
  return activity === "ride" ? "bike" : "run";
}

/* ---------- edits (each returns a new profile) ---------- */

export function setSlot(profile: ActivityProfile, page: number, slot: number, metric: string | null): ActivityProfile {
  const target = profile.pages[page];
  if (!target) throw new Error("No such page");
  const slots = [...target.slots];
  if (metric === null) slots.splice(slot, 1);
  else if (slot >= slots.length) { if (slots.length >= PAGE_SLOT_LIMITS[target.type]) throw new Error("This page is full"); slots.push(metric); }
  else slots[slot] = metric;
  return { ...profile, pages: profile.pages.map((item, index) => (index === page ? { ...item, slots } : item)) };
}

const PAGE_DEFAULTS: Record<ProfilePageType, string[]> = { main: ["elapsed"], lap: ["lap_time"], workout: ["workout_steps"], map: ["distance"] };

export function addPage(profile: ActivityProfile, type: ProfilePageType): ActivityProfile {
  if (profile.pages.length >= 8) throw new Error("A profile holds at most 8 pages");
  return { ...profile, pages: [...profile.pages, { type, slots: [...PAGE_DEFAULTS[type]] }] };
}

export function removePage(profile: ActivityProfile, page: number): ActivityProfile {
  if (profile.pages.length <= 1) throw new Error("Keep at least one page");
  return { ...profile, pages: profile.pages.filter((_, index) => index !== page) };
}

/** Turns a summary metric on (appended) or off. */
export function toggleSummaryMetric(profile: ActivityProfile, metric: string, on: boolean): ActivityProfile {
  const metrics = profile.summary.metrics.filter((id) => id !== metric);
  if (on) metrics.push(metric);
  return { ...profile, summary: { ...profile.summary, metrics } };
}

export function moveSummaryMetric(profile: ActivityProfile, from: number, to: number): ActivityProfile {
  const metrics = [...profile.summary.metrics];
  if (from < 0 || from >= metrics.length || to < 0 || to >= metrics.length) return profile;
  const [item] = metrics.splice(from, 1);
  metrics.splice(to, 0, item!);
  return { ...profile, summary: { ...profile.summary, metrics } };
}

export function toggleSection(profile: ActivityProfile, section: SummarySection, on: boolean): ActivityProfile {
  const set = new Set(profile.summary.sections);
  if (on) set.add(section); else set.delete(section);
  return { ...profile, summary: { ...profile.summary, sections: SUMMARY_SECTIONS.filter((item) => set.has(item)) } };
}

/** "Off", "Every 1 km", "Every 5 min". */
export function autoLapLabel(autoLap: ActivityProfile["autoLap"]): string {
  if (autoLap.by === "off" || autoLap.value === undefined) return "Off";
  if (autoLap.by === "distance") return autoLap.value >= 1000 ? `Every ${autoLap.value / 1000} km` : `Every ${autoLap.value} m`;
  return autoLap.value >= 60 ? `Every ${autoLap.value / 60} min` : `Every ${autoLap.value} s`;
}

export function alertsLabel(alerts: ActivityProfile["alerts"]): string {
  return alerts === "off" ? "Off" : `Out of zone · ${alerts}`;
}

/** Profile that best matches a sport and environment (used when following a plan). */
export function matchProfile(profiles: readonly ActivityProfile[], sport: string, environment: "indoor" | "outdoor"): ActivityProfile | undefined {
  return profiles.find((item) => item.sport === sport && item.environment === environment) ?? profiles.find((item) => item.sport === sport) ?? profiles[0];
}
