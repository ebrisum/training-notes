import type { RouteSport, SessionTarget } from '../../contracts/sessionStudio';

export function setupTarget(kind: 'none' | 'distance' | 'time', value: string): SessionTarget | undefined {
  if (kind === 'none') return undefined;
  const parsed = Number(value.trim().replace(',', '.'));
  if (!value.trim() || !Number.isFinite(parsed) || parsed <= 0) throw new Error('Enter a positive distance or duration, or choose No target.');
  if (kind === 'time' && parsed > 1440) throw new Error('Enter a target duration of at most 1440 minutes (24 hours).');
  return { kind, value: parsed * (kind === 'distance' ? 1000 : 60) };
}
export function setupManualRate(sport: RouteSport, text: string): number | undefined {
  if (!text.trim()) return undefined;
  const clean = text.trim().replace(',', '.');
  let value: number;
  if (sport === 'run') {
    if (clean.includes(':')) {
      const parts = /^(\d+):([0-5]\d)$/.exec(clean);
      if (!parts) throw new Error('Enter running pace as minutes:seconds per km, for example 5:30.');
      value = Number(parts[1]) * 60 + Number(parts[2]);
    } else value = Number(clean) * 60;
  } else value = Number(clean);
  if (!Number.isFinite(value) || value <= 0) throw new Error(sport === 'run' ? 'Enter a positive pace in minutes per km.' : 'Enter a positive cycling speed in km/h.');
  return value;
}
export function setupPaceInput(secondsPerKm: number): string {
  if (!Number.isFinite(secondsPerKm) || secondsPerKm <= 0) return '';
  const seconds = Math.round(secondsPerKm);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
