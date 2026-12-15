import type { RecordingPoint } from '../../contracts/recording';
import { recordingPointsContinuous } from '../../domain/recording';
export type TracePoint = RecordingPoint & { readonly segment: number };
export interface RouteTrace { readonly paths: readonly string[]; readonly last: { readonly x: number; readonly y: number } | null }

/** Presentation projection only. Original recorded coordinates are never changed. */
export function routeTrace(points: readonly TracePoint[], width: number, height: number, padding: number): RouteTrace {
  const valid = points.filter(point => Number.isFinite(point.latitude) && Number.isFinite(point.longitude) && Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180);
  if (!valid.length) return { paths: [], last: null };
  const latitude = valid[0]!.latitude * Math.PI / 180;
  let longitude = valid[0]!.longitude;
  const coordinates = valid.map((point, index) => {
    let next = point.longitude;
    while (next - longitude > 180) next -= 360;
    while (next - longitude < -180) next += 360;
    longitude = next;
    return { x: next * Math.max(0.01, Math.cos(latitude)), y: -point.latitude, segment: point.segment, breakBefore: index === 0 || !recordingPointsContinuous(valid[index - 1]!, point) };
  });
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const point of coordinates) { minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x); minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y); }
  const scale = Math.min((width - padding * 2) / Math.max(maxX - minX, 0.000001), (height - padding * 2) / Math.max(maxY - minY, 0.000001));
  const offsetX = (width - (maxX - minX) * scale) / 2;
  const offsetY = (height - (maxY - minY) * scale) / 2;
  const projected = coordinates.map(point => ({ x: offsetX + (point.x - minX) * scale, y: offsetY + (point.y - minY) * scale, segment: point.segment, breakBefore: point.breakBefore }));
  const paths: string[] = [];
  let current: string[] = [], segment = projected[0]!.segment;
  const stride = Math.max(1, Math.ceil(projected.length / 400));
  for (let index = 0; index < projected.length; index += 1) {
    const point = projected[index]!;
    if (point.breakBefore || point.segment !== segment) { if (current.length) paths.push(current.join(' ')); current = []; segment = point.segment; }
    if (index % stride === 0 || !current.length || index === projected.length - 1 || projected[index + 1]?.breakBefore) current.push(`${point.x.toFixed(2)},${point.y.toFixed(2)}`);
  }
  if (current.length) paths.push(current.join(' '));
  return { paths, last: projected.at(-1) ?? null };
}

export function elapsedLabel(milliseconds: number): string {
  if (!Number.isFinite(milliseconds)) return '–';
  const seconds = Math.floor(Math.max(0, milliseconds) / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}` : `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}
