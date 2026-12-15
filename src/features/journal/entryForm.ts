import type { ImportPreview, NewEntryInput, Sport } from "../../contracts";
import { formatEntrySummary } from "../../domain";

export const sportOptions: readonly { value: Sport; label: string }[] = [
  { value: "bike", label: "Cycling" },
  { value: "run", label: "Running" },
  { value: "swim", label: "Swimming" },
  { value: "strength", label: "Strength" },
  { value: "other", label: "Other" },
];

export interface EntryFormValues {
  readonly kind: "note" | "session";
  readonly title: string;
  readonly notes: string;
  readonly tags: string;
  readonly sport: Sport;
  readonly durationMinutes: string;
  readonly distanceKilometers: string;
  readonly averagePower?: string;
  readonly averageHeartRate?: string;
}

function decimal(value: string, label: string): number {
  const text = value.trim();
  if (!/^\d+(?:[.,]\d+)?$/.test(text))
    throw new Error(`${label} must be a number of zero or more.`);
  const result = Number(text.replace(",", "."));
  if (!Number.isFinite(result)) throw new Error(`${label} is too large.`);
  return result;
}

/** Presentation input conversion; persistence validation remains in the application service. */
export function entryFormInput(
  values: EntryFormValues,
  timeZone: string,
): NewEntryInput {
  const title = values.title.trim();
  if (!title) throw new Error("Give your entry a title.");
  const base = {
    title,
    notes: values.notes,
    timeZone,
    tags: [
      ...new Set(
        values.tags
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
      ),
    ],
  };
  if (values.kind === "note") return { ...base, kind: "note" };
  const minutes = decimal(values.durationMinutes, "Duration");
  if (minutes <= 0) throw new Error("Duration must be greater than zero.");
  const durationSeconds = minutes * 60;
  if (!Number.isFinite(durationSeconds))
    throw new Error("Duration is too large.");
  const distanceMeters = values.distanceKilometers.trim()
    ? decimal(values.distanceKilometers, "Distance") * 1000
    : null;
  if (distanceMeters !== null && !Number.isFinite(distanceMeters))
    throw new Error("Distance is too large.");
  return {
    ...base,
    kind: "session",
    sport: values.sport,
    durationSeconds,
    distanceMeters,
    averagePowerWatts: values.averagePower?.trim()
      ? decimal(values.averagePower, "Average power")
      : null,
    averageHeartRateBpm: values.averageHeartRate?.trim()
      ? decimal(values.averageHeartRate, "Average heart rate")
      : null,
  };
}

export interface ImportPreviewView {
  readonly draftId: string;
  readonly title: string;
  readonly summary: string;
  readonly localDate: string;
  readonly timeZone: string;
  readonly sourceName: string;
  readonly sourceKilobytes: string;
  readonly pointCount: number;
  readonly segmentCount: number;
  readonly warnings: readonly string[];
  readonly duplicate: boolean;
}

/** Keep original GPX text in the import service, not in React view state. */
export function importPreviewView(preview: ImportPreview): ImportPreviewView {
  return {
    draftId: preview.draftId,
    title: preview.entry.title,
    summary: formatEntrySummary(preview.entry),
    localDate: preview.entry.localDate,
    timeZone: preview.entry.timeZone,
    sourceName: preview.source.name,
    sourceKilobytes: (preview.source.byteLength / 1024).toFixed(1),
    pointCount: preview.pointCount,
    segmentCount: preview.segmentCount,
    warnings: [...preview.warnings],
    duplicate: preview.duplicateEntryId !== null,
  };
}

export function actionError(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Something went wrong. Your local files are preserved.";
}
