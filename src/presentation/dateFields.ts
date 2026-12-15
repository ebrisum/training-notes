import { localDateAt } from "../domain";

export function dateFieldToday(timeZone: string): string {
  return localDateAt(new Date().toISOString(), timeZone);
}

export function shiftDateField(date: string, days: number): string {
  const day = new Date(`${date}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

export function readableError(error: unknown): string {
  return error instanceof Error ? error.message : "Try again.";
}
