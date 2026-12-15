/**
 * Minimal FIT activity encoder (file_id, event, record, lap, session, activity). Pure and dependency-free.
 * Writes only values that were recorded: a missing value uses the FIT "invalid" marker, never a guess.
 */
import type { SessionStreams } from "./sessionStreams";

const FIT_EPOCH_S = 631_065_600;
const CRC_TABLE = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400];

export function fitCrc(bytes: Uint8Array, start = 0, end = bytes.length, seed = 0): number {
  let crc = seed;
  for (let i = start; i < end; i++) {
    const byte = bytes[i]!;
    let tmp = CRC_TABLE[crc & 0xf]!;
    crc = (crc >> 4) & 0x0fff; crc = crc ^ tmp ^ CRC_TABLE[byte & 0xf]!;
    tmp = CRC_TABLE[crc & 0xf]!;
    crc = (crc >> 4) & 0x0fff; crc = crc ^ tmp ^ CRC_TABLE[(byte >> 4) & 0xf]!;
  }
  return crc;
}

type BaseType = "enum" | "uint8" | "uint16" | "uint32" | "sint32" | "uint32z";
const BASE: Record<BaseType, { code: number; size: number; invalid: number }> = {
  enum: { code: 0x00, size: 1, invalid: 0xff }, uint8: { code: 0x02, size: 1, invalid: 0xff },
  uint16: { code: 0x84, size: 2, invalid: 0xffff }, uint32: { code: 0x86, size: 4, invalid: 0xffffffff },
  sint32: { code: 0x85, size: 4, invalid: 0x7fffffff }, uint32z: { code: 0x8c, size: 4, invalid: 0 },
};
type Field = readonly [number, BaseType];

class Writer {
  private bytes: number[] = [];
  private defined = new Map<number, string>();
  u8(v: number) { this.bytes.push(v & 0xff); }
  u16(v: number) { this.u8(v); this.u8(v >> 8); }
  u32(v: number) { this.u16(v & 0xffff); this.u16((v >>> 16) & 0xffff); }
  message(local: number, global: number, fields: readonly Field[], values: readonly (number | null)[]) {
    const signature = `${global}:${fields.map((f) => f.join("/")).join(",")}`;
    if (this.defined.get(local) !== signature) {
      this.u8(0x40 | local); this.u8(0); this.u8(0); this.u16(global); this.u8(fields.length);
      for (const [num, type] of fields) { this.u8(num); this.u8(BASE[type].size); this.u8(BASE[type].code); }
      this.defined.set(local, signature);
    }
    this.u8(local);
    fields.forEach(([, type], i) => {
      const raw = values[i];
      const base = BASE[type];
      const value = raw === null || raw === undefined || !Number.isFinite(raw) ? base.invalid : Math.round(raw);
      if (base.size === 1) this.u8(value); else if (base.size === 2) this.u16(value); else this.u32(type === "sint32" ? value | 0 : value >>> 0);
    });
  }
  get length() { return this.bytes.length; }
  toArray() { return this.bytes; }
}

const SPORT: Record<string, number> = { run: 1, bike: 2, ride: 2, swim: 5, strength: 10, walk: 11, hike: 17, other: 0 };
const fitTime = (ms: number) => Math.floor(ms / 1000) - FIT_EPOCH_S;
const semicircles = (deg: number) => Math.round(deg * (2 ** 31 / 180));
const clampU = (v: number | null, max: number) => v === null ? null : Math.max(0, Math.min(max - 1, v));

export interface FitInput {
  readonly startMs: number;
  readonly endMs: number;
  readonly activeSeconds: number;
  readonly sport: string;
  readonly distanceMeters: number | null;
  readonly streams: SessionStreams;
  readonly pauses: readonly (readonly [number, number])[];
  /** Lap edges in elapsed seconds, from 0 to the end. */
  readonly lapEdges: readonly number[];
}

export function encodeFit(input: FitInput): Uint8Array {
  const w = new Writer();
  const start = fitTime(input.startMs), end = fitTime(input.endMs);
  w.message(0, 0, [[0, "enum"], [1, "uint16"], [2, "uint16"], [3, "uint32z"], [4, "uint32"]], [4, 255, 1, 1, start]);
  const EVENT: readonly Field[] = [[253, "uint32"], [0, "enum"], [1, "enum"]];
  w.message(1, 21, EVENT, [start, 0, 0]);
  const c = input.streams.channels;
  const RECORD: readonly Field[] = [[253, "uint32"], [0, "sint32"], [1, "sint32"], [5, "uint32"], [6, "uint16"], [3, "uint8"], [4, "uint8"], [7, "uint16"]];
  const pauses = [...input.pauses];
  for (let s = 0; s < input.streams.seconds; s++) {
    const at = input.startMs + s * 1000;
    while (pauses.length && pauses[0]![0] <= at) {
      const [from, to] = pauses.shift()!;
      w.message(1, 21, EVENT, [fitTime(from), 0, 4]);
      if (to < input.endMs) w.message(1, 21, EVENT, [fitTime(to), 0, 0]);
    }
    if (!input.streams.active[s]) continue;
    const lat = c.latitude?.[s] ?? null, lon = c.longitude?.[s] ?? null, dist = c.distance?.[s] ?? null, speed = c.speed?.[s] ?? null;
    const hr = c.heart_rate?.[s] ?? null, cad = c.cadence?.[s] ?? null, power = c.power?.[s] ?? null;
    if ([lat, lon, dist, speed, hr, cad, power].every((v) => v === null)) continue;
    w.message(2, 20, RECORD, [start + s, lat === null ? null : semicircles(lat), lon === null ? null : semicircles(lon),
      dist === null ? null : dist * 1000 * 100, speed === null ? null : clampU(speed / 3.6 * 1000, 0xffff), clampU(hr, 0xff), clampU(cad, 0xff), clampU(power, 0xffff)]);
  }
  w.message(1, 21, EVENT, [end, 0, 4]);
  const LAP: readonly Field[] = [[253, "uint32"], [254, "uint16"], [2, "uint32"], [7, "uint32"], [8, "uint32"], [0, "enum"], [1, "enum"]];
  const edges = input.lapEdges.length >= 2 ? input.lapEdges : [0, (input.endMs - input.startMs) / 1000];
  for (let i = 0; i < edges.length - 1; i++) {
    const from = edges[i]!, to = edges[i + 1]!;
    let timer = 0;
    for (let s = Math.floor(from); s < Math.min(input.streams.seconds, Math.ceil(to)); s++) if (input.streams.active[s]) timer++;
    w.message(3, 19, LAP, [start + Math.round(to), i, start + Math.round(from), (to - from) * 1000, timer * 1000, 9, 1]);
  }
  const SESSION: readonly Field[] = [[253, "uint32"], [2, "uint32"], [7, "uint32"], [8, "uint32"], [5, "enum"], [9, "uint32"], [25, "uint16"], [26, "uint16"], [0, "enum"], [1, "enum"]];
  w.message(4, 18, SESSION, [end, start, (input.endMs - input.startMs), input.activeSeconds * 1000, SPORT[input.sport] ?? 0,
    input.distanceMeters === null ? null : input.distanceMeters * 100, 0, edges.length - 1, 8, 1]);
  w.message(5, 34, [[253, "uint32"], [0, "uint32"], [1, "uint16"], [2, "enum"], [3, "enum"], [4, "enum"]], [end, input.activeSeconds * 1000, 1, 0, 26, 1]);

  const data = w.toArray();
  const out = new Uint8Array(14 + data.length + 2);
  out.set([14, 0x20, 0x54, 0x08], 0); // header size, protocol 2.0, profile 21.40
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set([0x2e, 0x46, 0x49, 0x54], 8); // ".FIT"
  new DataView(out.buffer).setUint16(12, fitCrc(out, 0, 12), true);
  out.set(data, 14);
  new DataView(out.buffer).setUint16(14 + data.length, fitCrc(out, 0, 14 + data.length), true);
  return out;
}
