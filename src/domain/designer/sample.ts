import type { DesignerSnapshot, EngineSession, MetricSetting } from "../../contracts/designer";
import { emptyDesignerSnapshot } from "./snapshot";
import { STARTER_TEMPLATES } from "./templates";
import { DRAFT_SCHEMA, EXCHANGE_PROTOCOL, signExchange } from "./exchange";

/**
 * Sample journal for the designer and the AI connection. Generated, deterministic and labelled:
 * it lives in its own files and never mixes with the athlete's journal.
 *
 * Six months of a believable amateur triathlete: four rides a week (two indoor on a power meter,
 * two outdoor with GPS), two runs, one swim and one strength session. Aerobic fitness improves
 * (more watts at the same heart rate), a two-week break in September leaves a real gap, and the
 * current week is partial.
 */
export const SAMPLE_DAYS = 182;
export const SAMPLE_LABEL = "Sample data";

const DAY = 86_400_000;

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
const round = (value: number, digits = 0) => Math.round(value * 10 ** digits) / 10 ** digits;

type Plan = { sport: string; environment: EngineSession["environment"]; minutes: number; kind: string };

/** Weekly pattern (0 = Monday). */
const WEEK: readonly (Plan | null)[][] = [
  [{ sport: "strength", environment: "indoor", minutes: 45, kind: "strength" }],
  [{ sport: "bike", environment: "indoor", minutes: 60, kind: "intervals" }],
  [{ sport: "run", environment: "outdoor", minutes: 45, kind: "endurance" }],
  [{ sport: "bike", environment: "indoor", minutes: 75, kind: "endurance" }, { sport: "swim", environment: "indoor", minutes: 40, kind: "technique" }],
  [null],
  [{ sport: "bike", environment: "outdoor", minutes: 150, kind: "endurance" }],
  [{ sport: "run", environment: "outdoor", minutes: 70, kind: "long" }, { sport: "bike", environment: "outdoor", minutes: 60, kind: "recovery" }],
];

const NOTES: Readonly<Record<string, readonly string[]>> = {
  intervals: ["5×5 min at threshold, last one hard", "Legs heavy on the warm-up, fine after", "Over-unders, held cadence well"],
  endurance: ["Steady, kept it conversational", "Windy on the way back", "Felt strong the whole way"],
  long: ["Long run, fuelled every 30 min", "Hilly route, walked one climb"],
  recovery: ["Easy spin, coffee stop"],
  technique: ["Drills: catch-up and fists", "Pull buoy sets"],
  strength: ["Squats, deadlifts, core"],
};

/** Deterministic sample sessions ending on `today` (local date "YYYY-MM-DD"). */
export function sampleSessions(today: string, days = SAMPLE_DAYS): EngineSession[] {
  const end = Date.parse(`${today}T00:00:00Z`);
  const start = end - (days - 1) * DAY;
  const breakStart = Date.parse(`${today.slice(0, 4)}-09-08T00:00:00Z`);
  const breakEnd = breakStart + 14 * DAY;
  const sessions: EngineSession[] = [];
  for (let time = start; time <= end; time += DAY) {
    if (time >= breakStart && time < breakEnd) continue; // illness: a real gap, never zeros
    const date = iso(time);
    const weekday = (new Date(time).getUTCDay() + 6) % 7;
    const rand = random(Math.floor(time / DAY));
    const progress = (time - start) / (end - start || 1); // 0 → 1 over the period
    WEEK[weekday]!.forEach((plan, index) => {
      if (!plan || rand() < 0.1) return; // the odd skipped session
      const minutes = Math.round(plan.minutes * (0.85 + rand() * 0.3));
      const hours = minutes / 60;
      const values: Record<string, number | null> = { power: null, heart_rate: null, duration: round(hours, 2), distance: null, cadence: null, speed: null };
      if (plan.sport === "bike") {
        const intensity = plan.kind === "intervals" ? 1.12 : plan.kind === "recovery" ? 0.72 : 0.9;
        const hr = Math.round((plan.kind === "intervals" ? 152 : plan.kind === "recovery" ? 118 : 138) + (rand() - 0.5) * 8);
        // Fitness: ~+22 W at the same heart rate over six months.
        const power = Math.round((182 + progress * 22) * intensity + (hr - 138) * 1.4 + (rand() - 0.5) * 10);
        values.heart_rate = hr;
        values.cadence = Math.round(84 + rand() * 8);
        if (plan.environment === "indoor" || rand() < 0.6) values.power = power; // outdoor bike: power meter on the good bike only
        if (plan.environment === "outdoor") {
          values.speed = round(26 + progress * 2 + (rand() - 0.5) * 3, 1);
          values.distance = round((values.speed as number) * hours, 1);
        }
      } else if (plan.sport === "run") {
        values.heart_rate = Math.round((plan.kind === "long" ? 146 : 142) + (rand() - 0.5) * 8);
        values.speed = round(10.4 + progress * 0.7 + (rand() - 0.5) * 0.6, 1);
        values.distance = round((values.speed as number) * hours, 1);
        values.cadence = Math.round(166 + rand() * 8);
      } else if (plan.sport === "swim") {
        values.distance = round(1.8 + progress * 0.4 + rand() * 0.3, 2);
        values.heart_rate = null; // watch off in the pool
      } else {
        values.heart_rate = Math.round(110 + rand() * 12);
      }
      const notes = NOTES[plan.kind] ?? [];
      const tags = [plan.kind, ...(plan.sport === "bike" && plan.kind === "endurance" && minutes > 120 ? ["long"] : [])];
      sessions.push({
        id: `sample-${date}-${index}`, sport: plan.sport, localDate: date, startedAt: `${date}T${index ? "18" : "07"}:00:00Z`,
        durationSeconds: minutes * 60, environment: plan.environment, tags,
        notes: rand() < 0.45 && notes.length ? notes[Math.floor(rand() * notes.length)]! : "",
        hasTrack: plan.environment === "outdoor" && plan.sport !== "strength", values,
      });
    });
  }
  return sessions;
}

/** Zones a coach would have set for the sample athlete (heart rate from LTHR 160, power from FTP 250 W). */
export const SAMPLE_METRIC_SETTINGS: readonly MetricSetting[] = [
  { metric: "heart_rate", zones: [129, 143, 151, 160] },
  { metric: "power", zones: [138, 188, 225, 263, 300] },
];

/** Starting point of the sample: two dashboards from the starter templates, nothing else. */
export function sampleSnapshot(now: string): DesignerSnapshot {
  const bike = STARTER_TEMPLATES.find((template) => template.id === "cycling_endurance")!;
  const run = STARTER_TEMPLATES.find((template) => template.id === "run_base")!;
  return {
    ...emptyDesignerSnapshot(),
    metricSettings: SAMPLE_METRIC_SETTINGS,
    dashboards: [
      { id: "sample-bike", name: "Bike", scope: bike.scope, modules: bike.modules, pinnedInJournal: false, version: 1, updatedAt: now },
      { id: "sample-run", name: "Run base", scope: run.scope, modules: run.modules, pinnedInJournal: false, version: 1, updatedAt: now },
    ],
  };
}

/**
 * Sample mode only: a signed draft file as the desktop companion would write it, so the review flow
 * can be tried (and tested on a device) without a computer. It goes through the same import checks.
 */
export function sampleProposalFile(snapshot: DesignerSnapshot, pairingKey: string, now: string, id: string): string {
  const dashboard = snapshot.dashboards.find((item) => item.id === "sample-bike") ?? snapshot.dashboards[0];
  if (!dashboard) throw new Error("Add a dashboard first.");
  const taken = new Set(dashboard.modules.map((module) => module.recipe?.title));
  let title = "Rides per week";
  for (let n = 2; taken.has(title); n += 1) title = `Rides per week ${n}`;
  return JSON.stringify(signExchange({
    schema: DRAFT_SCHEMA, protocol: EXCHANGE_PROTOCOL, companion: "sample", id, source: "Sample AI", createdAt: now, kind: "module", dashboardId: dashboard.id,
    prompt: "How many rides do I do each week?",
    recipe: { schema: "module.recipe/1", title, data: { metric: "sessions", sessions: { sport: "cycling" } }, measure: { fn: "count" }, group: { by: "week" }, visual: { type: "bars", size: "W" } },
  }, pairingKey));
}
