/** Maps Bluetooth GATT services and characteristics to the capabilities a sensor can record (SPEC §2). Pure. */
import type { KnownSensor, SensorCapability, SensorDetails, SensorRegistry } from "../contracts/sensors";

export interface GattCharacteristic {
  readonly uuid: string;
  readonly notify: boolean;
}
export interface GattService {
  readonly uuid: string;
  readonly characteristics: readonly GattCharacteristic[];
}
/** Feature/flag values read from the device; any of them may be unknown. */
export interface GattFlags {
  /** Flags byte of the first Heart Rate Measurement packet (bit 4 = RR intervals present). */
  readonly heartRateMeasurementFlags?: number | undefined;
  /** Cycling Power Feature 0x2A65 (bit 0 pedal power balance, bit 2 accumulated torque, bit 4 crank revolutions). */
  readonly cyclingPowerFeature?: number | undefined;
  /** RSC Feature 0x2A54 (bit 0 instantaneous stride length). */
  readonly rscFeature?: number | undefined;
}

export const GATT = {
  heartRate: "180d",
  cyclingPower: "1818",
  cyclingSpeedCadence: "1816",
  runningSpeedCadence: "1814",
  fitnessMachine: "1826",
  battery: "180f",
  deviceInformation: "180a",
  genericAccess: "1800",
  genericAttribute: "1801",
  batteryLevel: "2a19",
  cyclingPowerFeature: "2a65",
  rscFeature: "2a54",
  rscMeasurement: "2a53",
  manufacturerName: "2a29",
  modelNumber: "2a24",
  firmwareRevision: "2a26",
} as const;

const SIG_BASE = "-0000-1000-8000-00805f9b34fb";

/** Returns the 16-bit short form ("180d") for SIG UUIDs, otherwise the lower-cased full UUID. */
export function shortUuid(uuid: string): string {
  const value = uuid.trim().toLowerCase();
  if (/^(0x)?[0-9a-f]{4}$/.test(value)) return value.replace(/^0x/, "");
  if (/^[0-9a-f]{8}$/.test(value) && value.startsWith("0000")) return value.slice(4);
  if (value.length === 36 && value.endsWith(SIG_BASE) && value.startsWith("0000")) return value.slice(4, 8);
  return value;
}

export function fullUuid(short: string): string {
  return /^[0-9a-f]{4}$/.test(short) ? `0000${short}${SIG_BASE}` : short;
}

const KNOWN_SERVICES = new Set<string>([GATT.heartRate, GATT.cyclingPower, GATT.cyclingSpeedCadence, GATT.runningSpeedCadence, GATT.fitnessMachine, GATT.battery, GATT.deviceInformation, GATT.genericAccess, GATT.genericAttribute]);

/** Fixed display order so chips read the same on every device. */
export const CAPABILITY_ORDER: readonly SensorCapability[] = ["heart_rate", "rr_intervals", "hrv", "power", "pace", "speed", "cadence", "lr_balance", "torque", "stride_length", "trainer_control", "raw_series", "battery", "device_info"];

export const CAPABILITY_LABELS: Record<SensorCapability, string> = {
  heart_rate: "Heart rate",
  rr_intervals: "RR intervals",
  hrv: "HRV",
  power: "Power",
  cadence: "Cadence",
  lr_balance: "Left / right balance",
  torque: "Torque",
  speed: "Speed",
  pace: "Pace",
  stride_length: "Stride length",
  trainer_control: "Trainer control (ERG)",
  battery: "Battery",
  device_info: "Device info",
  raw_series: "Raw series",
};

function sorted(set: Set<SensorCapability>): SensorCapability[] {
  return CAPABILITY_ORDER.filter((capability) => set.has(capability));
}

const bit = (value: number | undefined, index: number) => value !== undefined && (value & (1 << index)) !== 0;

function addService(caps: Set<SensorCapability>, service: string, flags: GattFlags) {
  switch (service) {
    case GATT.heartRate:
      caps.add("heart_rate");
      if (bit(flags.heartRateMeasurementFlags, 4)) { caps.add("rr_intervals"); caps.add("hrv"); }
      break;
    case GATT.cyclingPower: {
      caps.add("power");
      const feature = flags.cyclingPowerFeature;
      if (feature === undefined || bit(feature, 4)) caps.add("cadence");
      if (feature === undefined || bit(feature, 2)) caps.add("torque");
      if (bit(feature, 0)) caps.add("lr_balance");
      break;
    }
    case GATT.cyclingSpeedCadence:
      caps.add("speed"); caps.add("cadence");
      break;
    case GATT.runningSpeedCadence:
      caps.add("pace"); caps.add("cadence");
      if (bit(flags.rscFeature, 0)) caps.add("stride_length");
      break;
    case GATT.fitnessMachine:
      caps.add("power"); caps.add("cadence"); caps.add("speed"); caps.add("trainer_control");
      break;
    case GATT.battery:
      caps.add("battery");
      break;
    case GATT.deviceInformation:
      caps.add("device_info");
      break;
  }
}

/** Full mapping after GATT discovery on connect. */
export function capabilitiesFromGatt(services: readonly GattService[], flags: GattFlags = {}): Pick<SensorDetails, "capabilities" | "unknownNumberFields" | "hasBatteryService"> {
  const caps = new Set<SensorCapability>();
  let unknownNumberFields = 0;
  for (const service of services) {
    const id = shortUuid(service.uuid);
    addService(caps, id, flags);
    if (!KNOWN_SERVICES.has(id)) unknownNumberFields += service.characteristics.filter((item) => item.notify).length;
  }
  if (unknownNumberFields > 0) caps.add("raw_series");
  return { capabilities: sorted(caps), unknownNumberFields, hasBatteryService: caps.has("battery") };
}

/** Best guess from advertised service UUIDs during a scan (flags are not known before connecting). */
export function capabilitiesFromAdvertised(serviceUuids: readonly string[]): SensorCapability[] {
  const caps = new Set<SensorCapability>();
  for (const uuid of serviceUuids) addService(caps, shortUuid(uuid), {});
  return sorted(caps);
}

/** Chips shown on the Sensors screen: what can be recorded, not housekeeping services. */
export function recordableCapabilities(capabilities: readonly SensorCapability[]): SensorCapability[] {
  return capabilities.filter((capability) => capability !== "battery" && capability !== "device_info" && capability !== "raw_series");
}

export function isUnknownDevice(details: Pick<SensorDetails, "capabilities" | "unknownNumberFields">): boolean {
  return recordableCapabilities(details.capabilities).length === 0;
}

export function unknownDeviceText(fields: number): string {
  if (fields <= 0) return "Unknown device. Its number fields are recorded as raw series until you name them.";
  return `Unknown device. Sends ${fields} number field${fields === 1 ? "" : "s"}. They are recorded as raw series until you name them.`;
}

/** "Connected · 82%", "Connected · mains", "Not nearby · 64%", "Connecting…". */
export function sensorStatusText(sensor: Pick<SensorDetails, "batteryPercent" | "hasBatteryService">, state: "connected" | "connecting" | "away"): string {
  const power = sensor.batteryPercent !== null ? `${Math.round(sensor.batteryPercent)}%` : sensor.hasBatteryService ? null : state === "connected" ? "mains" : null;
  const head = state === "connected" ? "Connected" : state === "connecting" ? "Connecting…" : "Not nearby";
  return power ? `${head} · ${power}` : head;
}

/** Decodes Battery Level 0x2A19. */
export function decodeBatteryLevel(bytes: Uint8Array): number | null {
  if (bytes.byteLength < 1) return null;
  const value = bytes[0] ?? 0;
  return value <= 100 ? value : null;
}

export interface RscMeasurement {
  readonly speedMetersPerSecond: number;
  readonly cadenceSpm: number;
  readonly strideLengthMeters: number | null;
  readonly totalDistanceMeters: number | null;
  /** Walking or running status bit. */
  readonly running: boolean;
}

/** Decodes RSC Measurement 0x2A53. */
export function decodeRscMeasurement(bytes: Uint8Array): RscMeasurement {
  if (bytes.byteLength < 4) throw new Error("Truncated RSC packet");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const flags = view.getUint8(0);
  let offset = 4;
  const speedMetersPerSecond = view.getUint16(1, true) / 256;
  const cadenceSpm = view.getUint8(3);
  let strideLengthMeters: number | null = null;
  let totalDistanceMeters: number | null = null;
  if (flags & 1) {
    if (offset + 2 > bytes.byteLength) throw new Error("Truncated RSC packet");
    strideLengthMeters = view.getUint16(offset, true) / 100; offset += 2;
  }
  if (flags & 2) {
    if (offset + 4 > bytes.byteLength) throw new Error("Truncated RSC packet");
    totalDistanceMeters = view.getUint32(offset, true) / 10; offset += 4;
  }
  return { speedMetersPerSecond, cadenceSpm, strideLengthMeters, totalDistanceMeters, running: (flags & 4) !== 0 };
}

/* ---------- registry (stored per device: id, name, services, capabilities, battery, auto-connect) ---------- */

export const emptySensorRegistry = (): SensorRegistry => ({ version: 1, sensors: [] });

const CAPABILITY_SET = new Set<string>(CAPABILITY_ORDER);

function text(value: unknown, max = 160): string | undefined {
  return typeof value === "string" && value.length <= max ? value : undefined;
}

function optionalText<K extends string>(key: K, value: unknown): Partial<Record<K, string>> {
  const clean = text(value);
  return clean === undefined ? {} : ({ [key]: clean } as Record<K, string>);
}

export function parseSensorRegistry(value: unknown): SensorRegistry {
  if (!value || typeof value !== "object" || (value as { version?: unknown }).version !== 1) throw new Error("Unsupported sensor registry");
  const raw = (value as { sensors?: unknown }).sensors;
  if (!Array.isArray(raw) || raw.length > 64) throw new Error("Invalid sensor registry");
  const sensors = raw.map((item: unknown): KnownSensor => {
    if (!item || typeof item !== "object") throw new Error("Invalid sensor");
    const record = item as Record<string, unknown>;
    const id = text(record.id, 128);
    const name = text(record.name);
    const lastSeenAt = text(record.lastSeenAt, 40);
    if (!id || name === undefined || !lastSeenAt) throw new Error("Invalid sensor");
    const services = Array.isArray(record.services) ? record.services.filter((uuid): uuid is string => typeof uuid === "string" && uuid.length <= 64).slice(0, 64) : [];
    const capabilities = Array.isArray(record.capabilities) ? sorted(new Set(record.capabilities.filter((cap): cap is SensorCapability => typeof cap === "string" && CAPABILITY_SET.has(cap)))) : [];
    const battery = typeof record.batteryPercent === "number" && record.batteryPercent >= 0 && record.batteryPercent <= 100 ? record.batteryPercent : null;
    const fields = typeof record.unknownNumberFields === "number" && Number.isSafeInteger(record.unknownNumberFields) && record.unknownNumberFields >= 0 ? Math.min(record.unknownNumberFields, 64) : 0;
    return {
      id, name, services, capabilities,
      unknownNumberFields: fields,
      batteryPercent: battery,
      hasBatteryService: record.hasBatteryService === true,
      batteryUpdatedAt: text(record.batteryUpdatedAt, 40) ?? null,
      autoConnect: record.autoConnect !== false,
      lastSeenAt,
      ...optionalText("manufacturer", record.manufacturer),
      ...optionalText("model", record.model),
      ...optionalText("firmware", record.firmware),
    };
  });
  return { version: 1, sensors };
}

/** Adds or updates a device after a successful connection. New devices auto-connect by default. */
export function rememberSensor(registry: SensorRegistry, device: { id: string; name: string; services: readonly string[]; details: SensorDetails }, at: string): SensorRegistry {
  const previous = registry.sensors.find((sensor) => sensor.id === device.id);
  const battery = device.details.batteryPercent ?? previous?.batteryPercent ?? null;
  const next: KnownSensor = {
    ...device.details,
    id: device.id,
    name: device.name,
    services: [...device.services],
    capabilities: sorted(new Set(device.details.capabilities)),
    batteryPercent: battery,
    batteryUpdatedAt: device.details.batteryPercent !== null ? at : previous?.batteryUpdatedAt ?? null,
    autoConnect: previous?.autoConnect ?? true,
    lastSeenAt: at,
  };
  const others = registry.sensors.filter((sensor) => sensor.id !== device.id);
  return { version: 1, sensors: [next, ...others].slice(0, 64) };
}

export function updateSensorBattery(registry: SensorRegistry, id: string, percent: number, at: string): SensorRegistry {
  return { version: 1, sensors: registry.sensors.map((sensor) => (sensor.id === id ? { ...sensor, batteryPercent: percent, batteryUpdatedAt: at, lastSeenAt: at } : sensor)) };
}

export function setSensorAutoConnect(registry: SensorRegistry, id: string, autoConnect: boolean): SensorRegistry {
  return { version: 1, sensors: registry.sensors.map((sensor) => (sensor.id === id ? { ...sensor, autoConnect } : sensor)) };
}

export function forgetSensor(registry: SensorRegistry, id: string): SensorRegistry {
  return { version: 1, sensors: registry.sensors.filter((sensor) => sensor.id !== id) };
}
