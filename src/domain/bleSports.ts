/** Read-only SIG measurement codecs. No connection, persistence or control-point operations.
 * Sources: https://www.bluetooth.com/specifications/gss/
 * https://www.bluetooth.com/specifications/assigned-numbers/
 * https://www.bluetooth.com/wp-content/uploads/Files/Specification/HTML/CSCS_v1.0/out/en/index-en.html
 */
const sigUuid = (value: string) => `0000${value}-0000-1000-8000-00805f9b34fb`;
export const BLE_SPORT_UUIDS = {
  heartRate: { service: sigUuid("180d"), measurement: sigUuid("2a37") },
  cyclingPower: { service: sigUuid("1818"), measurement: sigUuid("2a63") },
  cyclingSpeedCadence: { service: sigUuid("1816"), measurement: sigUuid("2a5b") },
  fitnessMachine: { service: sigUuid("1826"), indoorBikeData: sigUuid("2ad2") },
} as const;

export interface BleSportSample {
  readonly heartRateBpm: number | null;
  readonly powerWatts: number | null;
  readonly cadenceRpm: number | null;
  readonly speedMetersPerSecond: number | null;
}
export interface HeartRateMeasurement {
  readonly heartRateBpm: number;
  readonly contactDetected: boolean | null;
  readonly energyExpendedKj: number | null;
  readonly rrIntervalsSeconds: readonly number[];
}
export interface CyclingPowerMeasurement { readonly powerWatts: number }
export interface CscRevolutions {
  readonly revolutions: number;
  readonly eventTime1024: number;
}
export interface CscMeasurement {
  readonly wheel: CscRevolutions | null;
  readonly crank: CscRevolutions | null;
}
export interface CscSample {
  readonly speedMetersPerSecond: number | null;
  readonly cadenceRpm: number | null;
  /** Distance represented by the observed wheel-count change, not lifetime distance. */
  readonly distanceMeters: number | null;
}
export interface IndoorBikeDataMeasurement extends BleSportSample {
  /** A fragment marker, not permission to reuse earlier measurements. */
  readonly moreData: boolean;
}

function packet(bytes: Uint8Array, name: string) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > 512)
    throw new Error(`Invalid ${name} packet`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  function take(length: number): number {
    if (offset + length > bytes.byteLength) throw new Error(`Truncated ${name} packet`);
    const start = offset;
    offset += length;
    return start;
  }
  return {
    u8: () => view.getUint8(take(1)),
    u16: () => view.getUint16(take(2), true),
    i16: () => view.getInt16(take(2), true),
    u32: () => view.getUint32(take(4), true),
    skip: (length: number) => { take(length); },
    remaining: () => bytes.byteLength - offset,
    done: () => {
      if (offset !== bytes.byteLength) throw new Error(`Unexpected ${name} packet bytes`);
    },
  };
}

export function decodeHeartRateMeasurement(bytes: Uint8Array): HeartRateMeasurement {
  const data = packet(bytes, "Heart Rate Measurement");
  const flags = data.u8();
  if (flags & 0xe0) throw new Error("Unsupported Heart Rate Measurement flags");
  const heartRateBpm = flags & 1 ? data.u16() : data.u8();
  const energyExpendedKj = flags & 8 ? data.u16() : null;
  const rrIntervalsSeconds: number[] = [];
  if (flags & 16) {
    if (data.remaining() === 0 || data.remaining() % 2 !== 0)
      throw new Error("Invalid Heart Rate RR-interval length");
    while (data.remaining()) rrIntervalsSeconds.push(data.u16() / 1024);
  }
  data.done();
  return {
    heartRateBpm,
    contactDetected: flags & 4 ? !!(flags & 2) : null,
    energyExpendedKj,
    rrIntervalsSeconds,
  };
}

export function decodeCyclingPowerMeasurement(bytes: Uint8Array): CyclingPowerMeasurement {
  const data = packet(bytes, "Cycling Power Measurement");
  const flags = data.u16();
  if (flags & 0xe000) throw new Error("Unsupported Cycling Power Measurement flags");
  if ((flags & 0xc0) === 0xc0)
    throw new Error("Cycling Power cannot contain both force and torque magnitude contexts");
  const powerWatts = data.i16();
  // Validate every advertised optional field even though only power is exposed here.
  const fields = [[0, 1], [2, 2], [4, 6], [5, 4], [6, 4], [7, 4],
    [8, 3], [9, 2], [10, 2], [11, 2]] as const;
  for (const [bit, length] of fields) if (flags & (1 << bit)) data.skip(length);
  data.done();
  return { powerWatts };
}

export function decodeCscMeasurement(bytes: Uint8Array): CscMeasurement {
  const data = packet(bytes, "CSC Measurement");
  const flags = data.u8();
  if (flags === 0 || flags & 0xfc) throw new Error("Unsupported CSC Measurement flags");
  const wheel = flags & 1 ? { revolutions: data.u32(), eventTime1024: data.u16() } : null;
  const crank = flags & 2 ? { revolutions: data.u16(), eventTime1024: data.u16() } : null;
  data.done();
  return { wheel, crank };
}

function validateRevolutions(value: CscRevolutions | null, maximum: number): void {
  if (value === null) return;
  if (!value || !Number.isInteger(value.revolutions) || value.revolutions < 0 || value.revolutions > maximum ||
    !Number.isInteger(value.eventTime1024) || value.eventTime1024 < 0 || value.eventTime1024 > 0xffff)
    throw new Error("Invalid CSC counter or event time");
}
function validateCsc(value: CscMeasurement): void {
  if (!value || (value.wheel === null && value.crank === null)) throw new Error("Missing CSC measurement");
  validateRevolutions(value.wheel, 0xffffffff);
  validateRevolutions(value.crank, 0xffff);
}

/** Baselines must belong to one uninterrupted connection. elapsedSeconds is host elapsed
 * since the prior DISTINCT counter/event baseline. Reset baselines on reconnect and at
 * 64 seconds: event clocks cannot distinguish additional wraps. Identical notifications
 * do not prove zero instantaneous speed/cadence and return missing rates.
 */
export function calculateCscSample(
  previous: CscMeasurement | null,
  current: CscMeasurement,
  elapsedSeconds: number,
  wheelCircumferenceMeters: number | null,
): CscSample {
  validateCsc(current);
  if (previous !== null) validateCsc(previous);
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0)
    throw new Error("CSC calculation requires positive host elapsed seconds");
  if (wheelCircumferenceMeters !== null && (!Number.isFinite(wheelCircumferenceMeters) || wheelCircumferenceMeters <= 0))
    throw new Error("Wheel circumference must be explicitly configured in metres");
  const missing: CscSample = { speedMetersPerSecond: null, cadenceRpm: null, distanceMeters: null };
  if (!previous || elapsedSeconds >= 64) return missing;
  let speedMetersPerSecond: number | null = null;
  let cadenceRpm: number | null = null;
  let distanceMeters: number | null = null;
  if (previous.wheel && current.wheel && wheelCircumferenceMeters !== null) {
    // CSCS wheel counts SHALL NOT wrap; a decrease is reverse movement/reset.
    const turns = current.wheel.revolutions - previous.wheel.revolutions;
    const ticks = (current.wheel.eventTime1024 - previous.wheel.eventTime1024 + 0x10000) % 0x10000;
    if (turns >= 0 && (ticks > 0 || turns === 0)) {
      distanceMeters = turns * wheelCircumferenceMeters;
      if (ticks > 0 && turns > 0) speedMetersPerSecond = distanceMeters * 1024 / ticks;
    }
  }
  if (previous.crank && current.crank) {
    const turns = (current.crank.revolutions - previous.crank.revolutions + 0x10000) % 0x10000;
    const ticks = (current.crank.eventTime1024 - previous.crank.eventTime1024 + 0x10000) % 0x10000;
    // Large backward jumps cannot safely be distinguished from a sensor reset.
    if (turns > 0 && turns < 0x8000 && ticks > 0) cadenceRpm = turns * 60 * 1024 / ticks;
  }
  if ([speedMetersPerSecond, cadenceRpm, distanceMeters].some(value => value !== null && !Number.isFinite(value)))
    throw new Error("CSC calculation overflow");
  return { speedMetersPerSecond, cadenceRpm, distanceMeters };
}

/** Decode one FTMS notification independently; absent fields remain null. No trainer
 * command is sent. Fragment assembly, if needed, must reset on disconnection.
 * GSS 2026 table 3.231 uses a one-byte resistance field. Some deployed machines use
 * a signed two-byte field; their adapter must explicitly choose that dialect.
 * Never infer the dialect from length: that would disguise truncated packets.
 */
export function decodeIndoorBikeData(bytes: Uint8Array, resistanceFieldBytes: 1 | 2 = 1): IndoorBikeDataMeasurement {
  if (resistanceFieldBytes !== 1 && resistanceFieldBytes !== 2)
    throw new Error("Unsupported Indoor Bike Data resistance field format");
  const data = packet(bytes, "Indoor Bike Data");
  const flags = data.u16();
  if (flags & 0xe000) throw new Error("Unsupported Indoor Bike Data flags");
  const moreData = !!(flags & 1);
  const speedMetersPerSecond = moreData ? null : data.u16() / 100 / 3.6;
  if (flags & (1 << 1)) data.skip(2); // Average speed is not instantaneous speed.
  const cadenceRpm = flags & (1 << 2) ? data.u16() / 2 : null;
  if (flags & (1 << 3)) data.skip(2);
  if (flags & (1 << 4)) data.skip(3);
  if (flags & (1 << 5)) data.skip(resistanceFieldBytes);
  const powerWatts = flags & (1 << 6) ? data.i16() : null;
  if (flags & (1 << 7)) data.skip(2); // Average power is not instantaneous power.
  if (flags & (1 << 8)) data.skip(5); // Total energy, per hour, per minute.
  const heartRateBpm = flags & (1 << 9) ? data.u8() : null;
  if (flags & (1 << 10)) data.skip(1);
  if (flags & (1 << 11)) data.skip(2);
  if (flags & (1 << 12)) data.skip(2);
  data.done();
  return { moreData, speedMetersPerSecond, cadenceRpm, powerWatts, heartRateBpm };
}
