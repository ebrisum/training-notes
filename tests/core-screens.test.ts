import test from "node:test";
import assert from "node:assert/strict";
import { cleanPlanTitle, stripEmoji } from "../src/domain/planTitle";

import {
  capabilitiesFromAdvertised, capabilitiesFromGatt, decodeBatteryLevel, decodeRscMeasurement, emptySensorRegistry,
  forgetSensor, isUnknownDevice, parseSensorRegistry, recordableCapabilities, rememberSensor, sensorStatusText,
  setSensorAutoConnect, shortUuid, unknownDeviceText, updateSensorBattery,
} from "../src/domain/sensorCapabilities";

import { FileSensorRegistry } from "../src/infrastructure/FileSensorRegistry";

test("cleanPlanTitle splits slot, emoji, zone and duration", () => {
  assert.deepEqual(cleanPlanTitle("PM · 🚴 Easy spin Z2 · 1:00"), { title: "Easy spin", slot: "PM", duration: "1:00", zone: "Z2" });
  assert.deepEqual(cleanPlanTitle("AM | 🏃‍♂️ Tempo run | 45 min"), { title: "Tempo run", slot: "AM", duration: "45 min" });
  assert.deepEqual(cleanPlanTitle("Threshold 4x8"), { title: "Threshold 4x8" });
  assert.equal(cleanPlanTitle("🏊").title, "Workout");
  assert.equal(cleanPlanTitle("Z2").title, "Z2");
});

test("stripEmoji removes pictographs, skin tones and joiners", () => {
  assert.equal(stripEmoji("🚴🏽‍♀️ Ride 🇳🇱"), "Ride");
  assert.equal(stripEmoji("No emoji"), "No emoji");
});

const svc = (uuid: string, ...notify: string[]) => ({ uuid, characteristics: notify.map((id) => ({ uuid: id, notify: true })) });

test("shortUuid normalises SIG uuids", () => {
  assert.equal(shortUuid("0000180D-0000-1000-8000-00805F9B34FB"), "180d");
  assert.equal(shortUuid("0x1818"), "1818");
  assert.equal(shortUuid("6e400001-b5a3-f393-e0a9-e50e24dcca9e"), "6e400001-b5a3-f393-e0a9-e50e24dcca9e");
});

test("heart rate maps RR intervals and HRV only when the flag is set", () => {
  assert.deepEqual(capabilitiesFromGatt([svc("180d", "2a37")]).capabilities, ["heart_rate"]);
  assert.deepEqual(capabilitiesFromGatt([svc("180d", "2a37"), svc("180f", "2a19")], { heartRateMeasurementFlags: 0x10 }).capabilities, ["heart_rate", "rr_intervals", "hrv", "battery"]);
});

test("cycling power follows the feature bits", () => {
  assert.deepEqual(capabilitiesFromGatt([svc("1818", "2a63")]).capabilities, ["power", "cadence", "torque"]);
  assert.deepEqual(capabilitiesFromGatt([svc("1818", "2a63")], { cyclingPowerFeature: 0b10001 }).capabilities, ["power", "cadence", "lr_balance"]);
  assert.deepEqual(capabilitiesFromGatt([svc("1818", "2a63")], { cyclingPowerFeature: 0 }).capabilities, ["power"]);
});

test("CSC, RSC, FTMS and device info map to their capabilities", () => {
  assert.deepEqual(capabilitiesFromGatt([svc("1816", "2a5b")]).capabilities, ["speed", "cadence"]);
  assert.deepEqual(capabilitiesFromGatt([svc("1814", "2a53")], { rscFeature: 1 }).capabilities, ["pace", "cadence", "stride_length"]);
  assert.deepEqual(capabilitiesFromGatt([svc("1826", "2ad2"), svc("180a")]).capabilities, ["power", "speed", "cadence", "trainer_control", "device_info"]);
});

test("unknown notify characteristics become raw number series", () => {
  const details = capabilitiesFromGatt([svc("1800"), svc("6e400001-b5a3-f393-e0a9-e50e24dcca9e", "a", "b"), svc("180f", "2a19")]);
  assert.equal(details.unknownNumberFields, 2);
  assert.deepEqual(details.capabilities, ["raw_series", "battery"]);
  assert.equal(isUnknownDevice(details), true);
  assert.equal(unknownDeviceText(2), "Unknown device. Sends 2 number fields. They are recorded as raw series until you name them.");
  assert.equal(isUnknownDevice(capabilitiesFromGatt([svc("180d", "2a37")])), false);
});

test("advertised services give a pre-connect guess and chips hide housekeeping", () => {
  assert.deepEqual(capabilitiesFromAdvertised(["0000180d-0000-1000-8000-00805f9b34fb", "180f"]), ["heart_rate", "battery"]);
  assert.deepEqual(recordableCapabilities(["heart_rate", "battery", "device_info", "raw_series"]), ["heart_rate"]);
});

test("status text shows battery, mains or nothing", () => {
  assert.equal(sensorStatusText({ batteryPercent: 82, hasBatteryService: true }, "connected"), "Connected · 82%");
  assert.equal(sensorStatusText({ batteryPercent: null, hasBatteryService: false }, "connected"), "Connected · mains");
  assert.equal(sensorStatusText({ batteryPercent: 64, hasBatteryService: true }, "away"), "Not nearby · 64%");
  assert.equal(sensorStatusText({ batteryPercent: null, hasBatteryService: false }, "away"), "Not nearby");
});

test("battery and RSC packets decode", () => {
  assert.equal(decodeBatteryLevel(Uint8Array.of(82)), 82);
  assert.equal(decodeBatteryLevel(Uint8Array.of(255)), null);
  const rsc = decodeRscMeasurement(Uint8Array.of(0b111, 0x00, 0x03, 172, 0x78, 0x00, 0x10, 0x27, 0, 0));
  assert.deepEqual(rsc, { speedMetersPerSecond: 3, cadenceSpm: 172, strideLengthMeters: 1.2, totalDistanceMeters: 1000, running: true });
  assert.throws(() => decodeRscMeasurement(Uint8Array.of(1, 0, 3, 170)));
});

test("registry remembers devices, keeps auto-connect and round-trips through the parser", () => {
  const details = { ...capabilitiesFromGatt([svc("180d", "2a37"), svc("180f", "2a19")]), batteryPercent: 82 };
  let registry = rememberSensor(emptySensorRegistry(), { id: "AA", name: "Polar H10", services: ["180d", "180f"], details }, "2026-12-15T07:00:00Z");
  assert.equal(registry.sensors[0]?.autoConnect, true);
  registry = setSensorAutoConnect(registry, "AA", false);
  registry = rememberSensor(registry, { id: "AA", name: "Polar H10", services: ["180d"], details: { ...details, batteryPercent: null } }, "2026-12-15T08:00:00Z");
  assert.equal(registry.sensors[0]?.autoConnect, false);
  assert.equal(registry.sensors[0]?.batteryPercent, 82);
  registry = updateSensorBattery(registry, "AA", 64, "2026-12-15T09:00:00Z");
  assert.deepEqual(parseSensorRegistry(JSON.parse(JSON.stringify(registry))), registry);
  assert.equal(forgetSensor(registry, "AA").sensors.length, 0);
  assert.throws(() => parseSensorRegistry({ version: 2, sensors: [] }));
});

function memoryFiles() {
  const files = new Map<string, string>();
  return { files, store: { list: async () => [...files.keys()], read: async (name: string) => { const value = files.get(name); if (value === undefined) throw new Error("missing"); return value; }, writeAtomic: async (name: string, content: string) => { files.set(name, content); } } };
}

test("FileSensorRegistry persists remembered sensors and survives a damaged file", async () => {
  const { files, store } = memoryFiles();
  const registry = new FileSensorRegistry(store, () => "2026-12-15T07:00:00.000Z");
  const details = { ...capabilitiesFromGatt([svc("1826", "2ad2")]), batteryPercent: null };
  await registry.remember({ id: "KICKR", name: "Wahoo KICKR Core 2", services: ["1826"], details });
  await registry.setAutoConnect("KICKR", false);
  const reopened = new FileSensorRegistry(store);
  const [sensor] = await reopened.known();
  assert.equal(sensor?.name, "Wahoo KICKR Core 2");
  assert.equal(sensor?.autoConnect, false);
  assert.equal(sensorStatusText(sensor!, "connected"), "Connected · mains");
  files.set("sensors.json", "{not json");
  assert.deepEqual(await new FileSensorRegistry(store).known(), []);
});
