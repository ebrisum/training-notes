import type { SensorSnapshot } from '../../contracts/sensors';
import type { SessionField } from '../../contracts/sessionStudio';
import { elapsedLabel } from './routeTraceGeometry';
export interface LiveMetricValue { readonly value: string; readonly label: string; readonly unit: string; readonly detail?: string }
const number = (value: number | null | undefined, precision = 0) => value != null && Number.isFinite(value) ? value.toFixed(precision) : '–';
function pace(seconds: number | null): string { if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return '–'; const total = Math.round(seconds); return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`; }
/** Formatting and unit conversion only; no missing sensor reading is synthesized. */
export function liveMetricValues(activeMs: number, distanceMeters: number | null, snapshot: SensorSnapshot | null, lapNumber: number, lapMs: number): Record<SessionField, LiveMetricValue> {
  const averageSpeed = distanceMeters !== null && activeMs > 0 ? distanceMeters * 3600 / activeMs : null;
  const secondsPerKm = distanceMeters !== null && distanceMeters > 0 && activeMs > 0 ? activeMs / distanceMeters : null;
  const sensorSpeed = snapshot?.speedMetersPerSecond;
  return {
    elapsed: { value: elapsedLabel(activeMs), label: 'ELAPSED', unit: 'ACTIVE TIME' },
    distance: { value: number(distanceMeters === null ? null : distanceMeters / 1000, 2), label: 'DISTANCE', unit: 'KM' },
    pace: { value: pace(secondsPerKm), label: 'AVG PACE', unit: 'MIN/KM' },
    speed: { value: number(sensorSpeed == null ? averageSpeed : sensorSpeed * 3.6, 1), label: sensorSpeed == null ? 'AVG SPEED' : 'SPEED', unit: 'KM/H' },
    laps: { value: String(lapNumber), label: 'CURRENT LAP', unit: 'LAP', detail: elapsedLabel(lapMs) },
    power: { value: number(snapshot?.powerWatts), label: 'POWER', unit: 'W' },
    heartRate: { value: number(snapshot?.heartRateBpm), label: 'HEART RATE', unit: 'BPM' },
    cadence: { value: number(snapshot?.cadenceRpm), label: 'CADENCE', unit: 'RPM' },
  };
}
