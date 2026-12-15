import test from "node:test";
import assert from "node:assert/strict";
import { cleanPlanTitle, stripEmoji } from "../src/domain/planTitle";

import {
  capabilitiesFromAdvertised, capabilitiesFromGatt, decodeBatteryLevel, decodeRscMeasurement, emptySensorRegistry,
  forgetSensor, isUnknownDevice, parseSensorRegistry, recordableCapabilities, rememberSensor, sensorStatusText,
  setSensorAutoConnect, shortUuid, unknownDeviceText, updateSensorBattery,
} from "../src/domain/sensorCapabilities";

import { ActivityProfileService } from "../src/application/ActivityProfileService";
import {
  addPage, alertsLabel, autoLapLabel, defaultProfiles, emptyActivityProfiles, journalSport, matchProfile, moveSummaryMetric, noteActivityStart, orderedActivities, preselection, routeSport, timeSlot,
  parseActivityProfile, parseActivityProfiles, profileName, removePage, setSlot, toggleSection, toggleSummaryMetric,
} from "../src/domain/activityProfile";
import { liveMetricChoices, metricById, metricLabel } from "../src/domain/metricRegistry";
import { accumulateLive, autoLapDue, autoLapMark, emptyLiveAccumulator, liveValue, planTarget, secondaryLine } from "../src/domain/liveFields";
import { parseRecordingState, pauseRecordingAt, withRecordingEvent } from "../src/domain/recording";
import { validateRecordingSetup } from "../src/domain/sessionSetup";
import { activityFromAgenda, expectedSensors, planHeadline, planStructure, planTargetsLine, profileScreensLine, sensorProvides, startLabel } from "../src/domain/recordSetup";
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

test("default activity profiles parse and use only registry metrics", () => {
  const set = emptyActivityProfiles();
  assert.deepEqual(parseActivityProfiles(JSON.parse(JSON.stringify(set))), set);
  assert.deepEqual(set.profiles.map(profileName), ["Outdoor run", "Indoor ride", "Outdoor ride", "Swim", "Outdoor walk", "Strength"]);
  for (const profile of set.profiles) for (const page of profile.pages) for (const slot of page.slots) assert.ok(metricById(slot)?.live, `${slot} is a live metric`);
  for (const profile of set.profiles) for (const id of profile.summary.metrics) assert.ok(metricById(id)?.summary, `${id} is a summary metric`);
});

test("profile edits: slots, pages, summary order and sections", () => {
  let profile = defaultProfiles().find((item) => item.id === "indoor-ride")!;
  profile = setSlot(profile, 0, 1, "power");
  assert.equal(profile.pages[0]?.slots[1], "power");
  profile = setSlot(profile, 0, 5, "clock");
  assert.equal(profile.pages[0]?.slots.length, 6);
  assert.throws(() => setSlot(profile, 0, 6, "lap"), /full/);
  profile = setSlot(profile, 0, 5, null);
  profile = addPage(profile, "map");
  assert.deepEqual(profile.pages.at(-1), { type: "map", slots: ["distance"] });
  profile = removePage(profile, profile.pages.length - 1);
  profile = moveSummaryMetric(profile, 0, 2);
  assert.deepEqual(profile.summary.metrics.slice(0, 3), ["avg_power", "avg_heart_rate", "duration"]);
  profile = toggleSummaryMetric(profile, "normalized_power", false);
  assert.ok(!profile.summary.metrics.includes("normalized_power"));
  profile = toggleSummaryMetric(profile, "module:zone_bars", true);
  assert.equal(profile.summary.metrics.at(-1), "module:zone_bars");
  profile = toggleSection(profile, "plan", true);
  profile = toggleSection(profile, "notes", false);
  assert.deepEqual(profile.summary.sections, ["chart", "moments", "laps", "plan"]);
  assert.deepEqual(parseActivityProfile(profile), profile);
});

test("profile validation rejects unknown metrics, empty pages and bad auto-lap", () => {
  const base = defaultProfiles()[0]!;
  assert.throws(() => parseActivityProfile({ ...base, pages: [] }));
  assert.throws(() => parseActivityProfile({ ...base, pages: [{ type: "main", slots: ["made_up"] }] }));
  assert.throws(() => parseActivityProfile({ ...base, autoLap: { by: "distance" } }));
  assert.throws(() => parseActivityProfile({ ...base, summary: { metrics: ["duration", "duration"], sections: [] } }));
  assert.throws(() => removePage({ ...base, pages: [base.pages[0]!] }, 0));
});

test("labels, sport mapping and metric availability", () => {
  assert.equal(autoLapLabel({ by: "distance", value: 1000 }), "Every 1 km");
  assert.equal(autoLapLabel({ by: "time", value: 300 }), "Every 5 min");
  assert.equal(autoLapLabel({ by: "off" }), "Off");
  assert.equal(alertsLabel("vibrate"), "Out of zone · vibrate");
  assert.equal(journalSport("ride"), "bike");
  assert.equal(journalSport("walk"), "other");
  const choices = liveMetricChoices({ capabilities: new Set(["heart_rate"]), gps: false });
  assert.equal(choices.find((item) => item.metric.id === "heart_rate")?.available, true);
  assert.equal(choices.find((item) => item.metric.id === "power")?.available, false);
  assert.equal(choices.find((item) => item.metric.id === "distance")?.available, false);
  assert.equal(metricLabel("module:line", { line: "Line" }), "Line");
  assert.equal(matchProfile(defaultProfiles(), "ride", "outdoor")?.id, "outdoor-ride");
});

test("ActivityProfileService saves one profile on the latest revision and resets to defaults", async () => {
  let current = emptyActivityProfiles();
  const service = new ActivityProfileService({ load: async () => current, save: async (snapshot, expected) => { if (expected !== current.revision) throw new Error("conflict"); current = snapshot; } });
  const run = (await service.load()).profiles[0]!;
  const saved = await service.saveProfile({ ...run, autoPause: false }, 0);
  assert.equal(saved.revision, 1);
  assert.equal(saved.profiles[0]?.autoPause, false);
  await assert.rejects(service.saveProfile(run, 0), /conflict/);
  const reset = await service.reset(run.id, 1);
  assert.equal(reset.profiles[0]?.autoPause, true);
});

test("recording events: pause and resume are stored as events, never as samples", () => {
  const base = parseRecordingState({ id: "rec-1", mode: "indoor", status: "recording", startedAt: 1_000, activeSince: 1_000, activeMs: 0, segment: 0, points: [], laps: [], cutoff: null });
  const paused = pauseRecordingAt(base, 61_000);
  assert.deepEqual(paused.events, [{ kind: "pause", at: 61_000, activeMs: 60_000 }]);
  const resumed = parseRecordingState(withRecordingEvent({ ...paused, status: "recording", activeSince: 90_000, segment: 1 }, "resume", 90_000));
  assert.equal(resumed.events?.length, 2);
  assert.equal(resumed.events?.[1]?.kind, "resume");
  assert.throws(() => parseRecordingState({ ...resumed, events: [{ kind: "stop", at: 2_000, activeMs: 0 }] }));
  assert.throws(() => parseRecordingState({ ...resumed, events: [{ kind: "pause", at: 500, activeMs: 0 }] }));
});

test("recording setup keeps activity and profile and rejects unknown activities", () => {
  validateRecordingSetup({ sport: "run", activity: "walk", profileId: "outdoor-walk", effort: "any" }, "outdoor");
  assert.throws(() => validateRecordingSetup({ sport: "run", activity: "ski" as never, effort: "any" }, "outdoor"));
  assert.throws(() => validateRecordingSetup({ sport: "run", profileId: "Bad Id", effort: "any" }, "outdoor"));
});

test("live accumulator: one reading per second, gaps add nothing, laps reset lap averages", () => {
  let acc = emptyLiveAccumulator();
  const r = (at: number, power: number | null, hr: number | null) => ({ at, powerWatts: power, heartRateBpm: hr, cadenceRpm: null, speedMetersPerSecond: null });
  acc = accumulateLive(acc, r(1_000, 200, 140), true, 1, null);
  acc = accumulateLive(acc, r(1_500, 900, 190), true, 1, null);
  acc = accumulateLive(acc, r(2_000, null, 150), true, 1, null);
  acc = accumulateLive(acc, r(3_000, 220, null), true, 1, null);
  acc = accumulateLive(acc, r(4_000, 999, 199), false, 1, null);
  const ctx = { now: 4_000, activeMs: 3_000, distanceMeters: null, reading: r(4_000, 230, 150), lapNumber: 1, lapMs: 3_000, acc };
  assert.equal(liveValue("avg_power", ctx).value, "210");
  assert.equal(liveValue("avg_heart_rate", ctx).value, "145");
  assert.equal(liveValue("power_3s", ctx).value, "210");
  acc = accumulateLive(acc, r(5_000, 300, 160), true, 2, null);
  assert.equal(liveValue("lap_power", { ...ctx, acc, lapNumber: 2 }).value, "300");
  assert.equal(liveValue("distance", ctx).missing, true);
  assert.equal(liveValue("elapsed", { ...ctx, activeMs: 3_725_000 }).value, "1:02:05");
});

test("live values: pace, target and the map page secondary line", () => {
  const ctx = { now: 0, activeMs: 600_000, distanceMeters: 2000, reading: null, lapNumber: 3, lapMs: 161_000, acc: { ...emptyLiveAccumulator(), lap: 3, lapStartDistance: 1500 } };
  assert.equal(liveValue("avg_pace", ctx).value, "5:00");
  assert.equal(liveValue("lap_pace", ctx).value, "5:22");
  assert.deepEqual(secondaryLine(ctx), ["Lap 3 · 2:41", "Lap pace 5:22", "Cadence –"]);
  assert.equal(planTarget({ id: "p", title: "Spin", sport: "bike", plannedDate: "2026-12-15", durationSeconds: 3600, distanceMeters: null, targetWatts: 0, effort: "z2" }), "Z2");
});

test("auto-lap by distance and time", () => {
  assert.equal(autoLapDue({ by: "distance", value: 1000 }, 1999, 0, 1000), false);
  assert.equal(autoLapDue({ by: "distance", value: 1000 }, 2000, 0, 1000), true);
  assert.equal(autoLapMark({ by: "distance", value: 1000 }, 2040, 0), 2000);
  assert.equal(autoLapDue({ by: "time", value: 300 }, null, 600_000, 300), true);
  assert.equal(autoLapDue({ by: "off" }, 5000, 600_000, 0), false);
});

test("record set up helpers", () => {
  const plan = { id: "p1", title: "PM · 🚴 Easy spin Z2 · 1:00", sport: "bike" as const, plannedDate: "2026-12-15", durationSeconds: 3600, distanceMeters: null, targetWatts: 180, effort: "z2" as const, targetHeartRateBpm: 140 };
  assert.equal(planHeadline(plan), "Easy spin · 1:00 · Zone 2");
  assert.equal(planTargetsLine(plan), "140 bpm · 180 W");
  assert.equal(activityFromAgenda(plan), "ride");
  assert.equal(startLabel("ride"), "Start ride");
  assert.equal(planStructure(plan).length, 3);
  const indoor = defaultProfiles().find((item) => item.id === "indoor-ride")!;
  assert.equal(profileScreensLine(indoor), "Power, heart rate, cadence · 3 pages");
  const hr = { id: "h", name: "Polar H10", services: [], capabilities: ["heart_rate", "rr_intervals"], unknownNumberFields: 0, batteryPercent: 80, hasBatteryService: true, autoConnect: true, lastSeenAt: "x", batteryUpdatedAt: null } as const;
  const stryd = { ...hr, id: "s", name: "Stryd", capabilities: ["pace", "cadence"] } as const;
  const swimOnly = defaultProfiles().find((item) => item.id === "swim")!;
  assert.deepEqual(expectedSensors(indoor, [hr, stryd]).map((sensor) => sensor.name), ["Polar H10", "Stryd"]);
  assert.deepEqual(expectedSensors({ pages: [{ type: "main", slots: ["elapsed"] }] }, [hr]), []);
  assert.deepEqual(expectedSensors(swimOnly, [hr]).map((sensor) => sensor.name), ["Polar H10"]);
  assert.equal(sensorProvides(hr.capabilities), "heart rate, RR");
});

test("activity usage: last start per time of day and tile order by use", () => {
  let set = emptyActivityProfiles();
  assert.deepEqual(preselection(set, 7), { activity: "run", environment: "outdoor" });
  set = noteActivityStart(set, "ride", "indoor", 18);
  set = noteActivityStart(set, "ride", "indoor", 19);
  set = noteActivityStart(set, "swim", "indoor", 7);
  assert.deepEqual(preselection(set, 20), { activity: "ride", environment: "indoor" });
  assert.deepEqual(preselection(set, 8), { activity: "swim", environment: "indoor" });
  assert.equal(timeSlot(23), "night");
  assert.deepEqual(orderedActivities(set.usage), ["ride", "swim", "run", "strength", "walk"]);
  assert.deepEqual(parseActivityProfiles(JSON.parse(JSON.stringify(set))), set);
  assert.equal(routeSport("walk"), "run");
});
