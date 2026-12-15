import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BLE_SPORT_UUIDS,
  calculateCscSample,
  decodeCscMeasurement,
  decodeCyclingPowerMeasurement,
  decodeHeartRateMeasurement,
  decodeIndoorBikeData,
  type CscMeasurement,
} from "../src/domain/bleSports";

const bytes = (...values: number[]) => Uint8Array.from(values);
const u16 = (value: number) => [value & 255, (value >>> 8) & 255];
const u32 = (value: number) => [...u16(value), ...u16(Math.floor(value / 65536))];

test("SIG service/measurement UUIDs expose read-only sports notifications", () => {
  assert.equal(BLE_SPORT_UUIDS.heartRate.service, "0000180d-0000-1000-8000-00805f9b34fb");
  assert.equal(BLE_SPORT_UUIDS.heartRate.measurement, "00002a37-0000-1000-8000-00805f9b34fb");
  assert.equal(BLE_SPORT_UUIDS.cyclingPower.measurement.slice(4, 8), "2a63");
  assert.equal(BLE_SPORT_UUIDS.cyclingSpeedCadence.measurement.slice(4, 8), "2a5b");
  assert.equal(BLE_SPORT_UUIDS.fitnessMachine.indoorBikeData.slice(4, 8), "2ad2");
  assert.doesNotMatch(JSON.stringify(BLE_SPORT_UUIDS), /2ad9|2a66|control/i);
});

test("HRS switches 8/16-bit BPM, preserves zero and resolves contact support independently", () => {
  assert.deepEqual(decodeHeartRateMeasurement(bytes(0, 145)), {
    heartRateBpm: 145, contactDetected: null, energyExpendedKj: null, rrIntervalsSeconds: [],
  });
  assert.equal(decodeHeartRateMeasurement(bytes(1, 0x2c, 1)).heartRateBpm, 300);
  assert.equal(decodeHeartRateMeasurement(bytes(0, 0)).heartRateBpm, 0);
  assert.equal(decodeHeartRateMeasurement(bytes(4, 90)).contactDetected, false);
  assert.equal(decodeHeartRateMeasurement(bytes(6, 90)).contactDetected, true);
  assert.equal(decodeHeartRateMeasurement(bytes(2, 90)).contactDetected, null);
});

test("HRS energy and every RR interval use their advertised offsets and units", () => {
  const fixture = bytes(0x1f, ...u16(320), ...u16(500), ...u16(1024), ...u16(512));
  assert.deepEqual(decodeHeartRateMeasurement(fixture), {
    heartRateBpm: 320, contactDetected: true, energyExpendedKj: 500, rrIntervalsSeconds: [1, 0.5],
  });
  const padded = bytes(99, ...fixture, 99);
  assert.deepEqual(decodeHeartRateMeasurement(padded.subarray(1, -1)), decodeHeartRateMeasurement(fixture));
  for (const packet of [bytes(), bytes(1, 80), bytes(8, 80), bytes(8, 80, 1),
    bytes(16, 80), bytes(16, 80, 0), bytes(16, 80, 0, 4, 0), bytes(0, 80, 0), bytes(0x20, 80)])
    assert.throws(() => decodeHeartRateMeasurement(packet));
  assert.throws(() => decodeHeartRateMeasurement(new Uint8Array(513)));
});

test("Cycling Power reads signed instantaneous watts without substituting an average", () => {
  assert.deepEqual(decodeCyclingPowerMeasurement(bytes(0, 0, 250, 0)), { powerWatts: 250 });
  assert.equal(decodeCyclingPowerMeasurement(bytes(0, 0, 0, 0)).powerWatts, 0);
  assert.equal(decodeCyclingPowerMeasurement(bytes(0, 0, ...u16(-25))).powerWatts, -25);
  assert.equal(decodeCyclingPowerMeasurement(bytes(0, 0, 0, 128)).powerWatts, -32768);
  assert.equal(decodeCyclingPowerMeasurement(bytes(0, 0, 255, 127)).powerWatts, 32767);
});

test("Cycling Power checks every optional payload, RFU bits and mutually exclusive contexts", () => {
  const fields = [[0, 1], [2, 2], [4, 6], [5, 4], [6, 4], [7, 4], [8, 3], [9, 2], [10, 2], [11, 2]] as const;
  for (const [flag, length] of fields) {
    const payload = bytes(...u16(1 << flag), ...u16(222), ...Array<number>(length).fill(0));
    assert.equal(decodeCyclingPowerMeasurement(payload).powerWatts, 222);
    assert.throws(() => decodeCyclingPowerMeasurement(payload.subarray(0, -1)));
    assert.throws(() => decodeCyclingPowerMeasurement(bytes(...payload, 0)));
  }
  const combinedFlags = fields.filter(([flag]) => flag !== 7).reduce((flags, [flag]) => flags | (1 << flag), 0) | 0x100a;
  const combined = bytes(...u16(combinedFlags), ...u16(-2), ...Array<number>(fields.filter(([flag]) => flag !== 7).reduce((size, [, length]) => size + length, 0)).fill(0));
  assert.equal(decodeCyclingPowerMeasurement(combined).powerWatts, -2);
  for (const packet of [bytes(), bytes(0), bytes(0, 0), bytes(0, 0, 1), bytes(0, 32, 1, 0), bytes(0xc0, 0, 1, 0)])
    assert.throws(() => decodeCyclingPowerMeasurement(packet));
  assert.equal(decodeCyclingPowerMeasurement(bytes(0, 16, 0, 0)).powerWatts, 0);
});

test("CSC decodes unsigned wheel/crank counters and validates exact field lengths", () => {
  assert.deepEqual(decodeCscMeasurement(bytes(3, ...u32(0xffffffff), ...u16(65535), ...u16(65534), ...u16(60000))), {
    wheel: { revolutions: 0xffffffff, eventTime1024: 65535 },
    crank: { revolutions: 65534, eventTime1024: 60000 },
  });
  assert.equal(decodeCscMeasurement(bytes(1, ...u32(123), ...u16(1024))).crank, null);
  assert.equal(decodeCscMeasurement(bytes(2, ...u16(10), ...u16(1024))).wheel, null);
  for (const packet of [bytes(), bytes(0), bytes(4), bytes(1, 0, 0, 0, 0, 0),
    bytes(2, 0, 0, 0), bytes(3, ...Array<number>(9).fill(0)), bytes(2, 0, 0, 0, 0, 0)])
    assert.throws(() => decodeCscMeasurement(packet));
});

const first: CscMeasurement = {
  wheel: { revolutions: 100, eventTime1024: 65000 },
  crank: { revolutions: 65535, eventTime1024: 65000 },
};
const next: CscMeasurement = {
  wheel: { revolutions: 103, eventTime1024: 488 },
  crank: { revolutions: 1, eventTime1024: 488 },
};

test("CSC wraps the event clocks and crank counter, and uses explicit metres for wheel speed", () => {
  assert.deepEqual(calculateCscSample(first, next, 1, 2.1), {
    speedMetersPerSecond: 6.300000000000001, cadenceRpm: 120, distanceMeters: 6.300000000000001,
  });
  assert.deepEqual(calculateCscSample(first, next, 1, null), {
    speedMetersPerSecond: null, cadenceRpm: 120, distanceMeters: null,
  });
});

test("CSC does not reinterpret wheel resets/reverse, duplicate events or long gaps as live rates", () => {
  const empty = { speedMetersPerSecond: null, cadenceRpm: null, distanceMeters: null };
  assert.deepEqual(calculateCscSample(null, next, 1, 2), empty);
  assert.deepEqual(calculateCscSample(first, next, 64, 2), empty);
  assert.deepEqual(calculateCscSample(first, first, 1, 2), { ...empty, distanceMeters: 0 });
  assert.deepEqual(calculateCscSample({ wheel: { revolutions: 0xffffffff, eventTime1024: 0 }, crank: null },
    { wheel: { revolutions: 0, eventTime1024: 1024 }, crank: null }, 1, 2), empty);
  assert.equal(calculateCscSample({ wheel: null, crank: { revolutions: 100, eventTime1024: 0 } },
    { wheel: null, crank: { revolutions: 0, eventTime1024: 1024 } }, 1, null).cadenceRpm, null);
  assert.equal(calculateCscSample(first, { ...next, wheel: { revolutions: 103, eventTime1024: 65000 } }, 1, 2).speedMetersPerSecond, null);
  for (const circumference of [0, -1, NaN, Infinity]) assert.throws(() => calculateCscSample(first, next, 1, circumference));
  for (const elapsed of [0, -1, NaN, Infinity]) assert.throws(() => calculateCscSample(first, next, elapsed, 2));
  assert.throws(() => calculateCscSample(first, { wheel: { revolutions: -1, eventTime1024: 0 }, crank: null }, 1, 2));
});

test("FTMS Indoor Bike Data converts speed/cadence and signed power independently", () => {
  const flags = (1 << 2) | (1 << 6) | (1 << 9);
  assert.deepEqual(decodeIndoorBikeData(bytes(...u16(flags), ...u16(3600), ...u16(181), ...u16(250), 145)), {
    moreData: false, speedMetersPerSecond: 10, cadenceRpm: 90.5, powerWatts: 250, heartRateBpm: 145,
  });
  assert.deepEqual(decodeIndoorBikeData(bytes(0, 0, 0, 0)), {
    moreData: false, speedMetersPerSecond: 0, cadenceRpm: null, powerWatts: null, heartRateBpm: null,
  });
  assert.equal(decodeIndoorBikeData(bytes(...u16(1 << 6), 0, 0, ...u16(-3))).powerWatts, -3);
});

test("FTMS More Data fragments omit speed and cannot substitute omitted or average measurements", () => {
  assert.deepEqual(decodeIndoorBikeData(bytes(...u16(1 | (1 << 2) | (1 << 6)), ...u16(180), ...u16(200))), {
    moreData: true, speedMetersPerSecond: null, cadenceRpm: 90, powerWatts: 200, heartRateBpm: null,
  });
  assert.deepEqual(decodeIndoorBikeData(bytes(...u16(1 | (1 << 1) | (1 << 3) | (1 << 7)), ...u16(3600), ...u16(180), ...u16(200))), {
    moreData: true, speedMetersPerSecond: null, cadenceRpm: null, powerWatts: null, heartRateBpm: null,
  });
});

test("FTMS validates optional groups and offsets even when only live measurements are exposed", () => {
  const lengths = [[1, 2], [2, 2], [3, 2], [4, 3], [5, 1], [6, 2], [7, 2], [8, 5], [9, 1], [10, 1], [11, 2], [12, 2]] as const;
  const fields = [
    ...u16(3600), ...u16(3700), ...u16(180), ...u16(170), 1, 2, 3, 4,
    ...u16(222), ...u16(999), 255, 255, 255, 255, 255, 144, 1, ...u16(4), ...u16(5),
  ];
  const full = bytes(...u16(0x1ffe), ...fields);
  assert.deepEqual(decodeIndoorBikeData(full), {
    moreData: false, speedMetersPerSecond: 10, cadenceRpm: 90, powerWatts: 222, heartRateBpm: 144,
  });
  for (const [flag, length] of lengths) {
    const packet = bytes(...u16(1 << flag), ...u16(3600), ...Array<number>(length).fill(0));
    assert.doesNotThrow(() => decodeIndoorBikeData(packet));
    assert.throws(() => decodeIndoorBikeData(packet.subarray(0, -1)));
  }
  for (let length = 0; length < full.length; length++) assert.throws(() => decodeIndoorBikeData(full.subarray(0, length)));
  assert.throws(() => decodeIndoorBikeData(bytes(...full, 0)));
  assert.throws(() => decodeIndoorBikeData(bytes(0, 32, 0, 0)));
  assert.throws(() => decodeIndoorBikeData(bytes(0, 0)));
});

test("FTMS two-byte deployed resistance dialect must be selected explicitly, never guessed", () => {
  // Manufacturer's published ZBike Infinity example (read-only notification).
  const fixture = bytes(0x74, 0x08, 0xa8, 0x0c, 0xb4, 0, 0x95, 0x40, 0, 0x54, 0, 0xfa, 0, 0x2d, 7);
  assert.throws(() => decodeIndoorBikeData(fixture));
  assert.deepEqual(decodeIndoorBikeData(fixture, 2), {
    moreData: false, speedMetersPerSecond: 9, cadenceRpm: 90, powerWatts: 250, heartRateBpm: null,
  });
  assert.throws(() => decodeIndoorBikeData(fixture.subarray(0, -1), 2));
  assert.throws(() => decodeIndoorBikeData(fixture, 3 as 1));
});
