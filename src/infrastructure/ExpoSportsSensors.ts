import { PermissionsAndroid, Platform } from "react-native";
import type { BleManager, Device, Subscription } from "react-native-ble-plx";
import type {
  KnownSensor,
  SensorDetails,
  SensorDevice,
  SensorPort,
  SensorRegistryPort,
  SensorSnapshot,
} from "../contracts/sensors";
import type { SensorPacket } from "../contracts/sessionData";
import {
  BLE_SPORT_UUIDS,
  decodeCyclingPowerMeasurement,
  decodeHeartRateMeasurement,
  decodeIndoorBikeData,
} from "../domain/bleSports";
import {
  GATT,
  capabilitiesFromAdvertised,
  capabilitiesFromGatt,
  decodeBatteryLevel,
  decodeRscMeasurement,
  fullUuid,
  shortUuid,
} from "../domain/sensorCapabilities";
import type { GattFlags, GattService } from "../domain/sensorCapabilities";
import type { FileSensorRegistry } from "./FileSensorRegistry";

type Channel = Exclude<keyof SensorSnapshot, "connected">;
type Values = Partial<Record<Channel, number | null>>;
type Reading = { value: number; time: number; priority: number };
type Connection = {
  summary: SensorDevice & { details: SensorDetails };
  flags: GattFlags;
  gatt: GattService[];
  subscriptions: Subscription[];
  readings: Map<Channel, Reading>;
};
const profiles = [
  {
    service: BLE_SPORT_UUIDS.heartRate.service,
    characteristic: BLE_SPORT_UUIDS.heartRate.measurement,
    parse: (data: Uint8Array): Values => {
      const measurement = decodeHeartRateMeasurement(data);
      return {
        heartRateBpm:
          measurement.contactDetected === false
            ? null
            : measurement.heartRateBpm,
      };
    },
    priority: 2,
  },
  {
    service: BLE_SPORT_UUIDS.cyclingPower.service,
    characteristic: BLE_SPORT_UUIDS.cyclingPower.measurement,
    parse: (data: Uint8Array): Values => ({
      powerWatts: decodeCyclingPowerMeasurement(data).powerWatts,
    }),
    priority: 2,
  },
  {
    service: BLE_SPORT_UUIDS.fitnessMachine.service,
    characteristic: BLE_SPORT_UUIDS.fitnessMachine.indoorBikeData,
    parse: (data: Uint8Array): Values => {
      const value = decodeIndoorBikeData(data);
      return {
        speedMetersPerSecond: value.speedMetersPerSecond,
        cadenceRpm: value.cadenceRpm,
        powerWatts: value.powerWatts,
        heartRateBpm: value.heartRateBpm,
      };
    },
    priority: 1,
  },
  {
    service: fullUuid(GATT.runningSpeedCadence),
    characteristic: fullUuid(GATT.rscMeasurement),
    parse: (data: Uint8Array): Values => {
      const value = decodeRscMeasurement(data);
      return { speedMetersPerSecond: value.speedMetersPerSecond, cadenceRpm: value.cadenceSpm };
    },
    priority: 1,
  },
] as const;
const KNOWN_ADVERTISED = new Set<string>([GATT.heartRate, GATT.cyclingPower, GATT.cyclingSpeedCadence, GATT.runningSpeedCadence, GATT.fitnessMachine]);
const decode = (base64: string) => Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0));
const asciiText = (bytes: Uint8Array) => String.fromCharCode(...bytes).replace(/[^\x20-\x7e]/g, "").trim().slice(0, 160) || undefined;

function describe(
  device: Device,
  services: readonly string[] = device.serviceUUIDs ?? [],
): SensorDevice {
  return {
    id: device.id,
    name: device.name || device.localName || "Bluetooth sensor",
    services,
    details: {
      capabilities: capabilitiesFromAdvertised(services),
      unknownNumberFields: 0,
      batteryPercent: null,
      hasBatteryService: services.some((uuid) => shortUuid(uuid) === GATT.battery),
    },
  };
}

/** Bluetooth central. Discovery and subscriptions start only on an explicit selection. */
export class ExpoSportsSensors implements SensorPort {
  private manager: Promise<BleManager> | undefined;
  private scanning: Promise<readonly SensorDevice[]> | undefined;
  private readonly seen = new Map<string, SensorDevice>();
  private readonly connected = new Map<string, Connection>();
  private readonly connecting = new Set<string>();

  readonly registry: SensorRegistryPort | undefined;

  constructor(
    private readonly onPacket?: (packet: SensorPacket) => void,
    private readonly store?: FileSensorRegistry,
  ) {
    this.registry = store ? {
      known: () => store.known(),
      setAutoConnect: (id, value) => store.setAutoConnect(id, value),
      forget: async (id) => { await this.disconnect(id); await store.forget(id); },
      reconnectKnown: () => this.reconnectKnown(),
    } : undefined;
  }

  private async reconnectKnown(): Promise<readonly string[]> {
    const wanted = (await this.store?.known() ?? []).filter((sensor: KnownSensor) => sensor.autoConnect && !this.connected.has(sensor.id));
    if (!wanted.length) return [];
    const found = await this.scan();
    const joined: string[] = [];
    for (const sensor of wanted) {
      if (!found.some((device) => device.id === sensor.id)) continue;
      try { await this.connect(sensor.id); joined.push(sensor.id); } catch { /* stays "Not nearby" */ }
    }
    return joined;
  }

  scan(): Promise<readonly SensorDevice[]> {
    this.scanning ??= this.discover().finally(() => {
      this.scanning = undefined;
    });
    return this.scanning;
  }

  private async discover() {
    const manager = await this.getManager();
    const devices = new Map<string, SensorDevice>();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, 5_000);
      const fail = (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      };
      void manager
        .startDeviceScan(
          null,
          { allowDuplicates: false },
          (error, device) => {
            if (error)
              fail(
                new Error(
                  "Bluetooth scanning failed. Check Bluetooth and Nearby devices access.",
                ),
              );
            else if (device && devices.size < 30) {
              const sports = (device.serviceUUIDs ?? []).some((uuid) => KNOWN_ADVERTISED.has(shortUuid(uuid)));
              // Unnamed devices without sports services are phones, tags and TVs; skip them.
              if (sports || device.name || device.localName) devices.set(device.id, describe(device));
            }
          },
        )
        .catch(fail);
    }).finally(() => manager.stopDeviceScan().catch(() => undefined));
    this.seen.clear();
    for (const [id, device] of devices) this.seen.set(id, device);
    const known = new Set((await this.store?.known().catch(() => []) ?? []).map((sensor) => sensor.id));
    const score = (device: SensorDevice) => (known.has(device.id) ? 0 : (device.details?.capabilities.length ?? 0) > 0 ? 1 : 2);
    return [...devices.values()].sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name));
  }

  async connect(id: string): Promise<void> {
    if (this.connected.has(id) || this.connecting.has(id)) return;
    if (!this.seen.has(id)) throw new Error("Scan again to find this sensor.");
    if (this.connected.size + this.connecting.size >= 4)
      throw new Error("Disconnect a sensor before connecting another.");
    this.connecting.add(id);
    try {
      const manager = await this.getManager();
      try {
        const device = await (
          await manager.connectToDevice(id, { timeout: 8_000 })
        ).discoverAllServicesAndCharacteristics();
        const services = await device.services();
        const gatt: GattService[] = [];
        const notifiable = new Map<string, string[]>();
        for (const service of services) {
          const characteristics = await service.characteristics();
          gatt.push({ uuid: service.uuid, characteristics: characteristics.map(({ uuid, isNotifiable, isIndicatable }) => ({ uuid, notify: isNotifiable || isIndicatable })) });
          notifiable.set(service.uuid.toLowerCase(), characteristics.filter(({ isNotifiable, isIndicatable }) => isNotifiable || isIndicatable).map(({ uuid }) => uuid.toLowerCase()));
        }
        const has = (service: string, characteristic: string) => gatt.some((item) => shortUuid(item.uuid) === service && item.characteristics.some(({ uuid }) => shortUuid(uuid) === characteristic));
        const read = async (service: string, characteristic: string) => {
          if (!has(service, characteristic)) return undefined;
          try {
            const value = (await device.readCharacteristicForService(fullUuid(service), fullUuid(characteristic))).value;
            return value ? decode(value) : undefined;
          } catch { return undefined; }
        };
        const u32 = (bytes?: Uint8Array) => (bytes && bytes.byteLength >= 4 ? new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true) : undefined);
        const u16 = (bytes?: Uint8Array) => (bytes && bytes.byteLength >= 2 ? new DataView(bytes.buffer, bytes.byteOffset).getUint16(0, true) : undefined);
        const flags: GattFlags = {
          cyclingPowerFeature: u32(await read(GATT.cyclingPower, GATT.cyclingPowerFeature)),
          rscFeature: u16(await read(GATT.runningSpeedCadence, GATT.rscFeature)),
        };
        const batteryBytes = await read(GATT.battery, GATT.batteryLevel);
        const manufacturerBytes = await read(GATT.deviceInformation, GATT.manufacturerName);
        const modelBytes = await read(GATT.deviceInformation, GATT.modelNumber);
        const firmwareBytes = await read(GATT.deviceInformation, GATT.firmwareRevision);
        const details: SensorDetails = {
          ...capabilitiesFromGatt(gatt, flags),
          batteryPercent: batteryBytes ? decodeBatteryLevel(batteryBytes) : null,
          manufacturer: manufacturerBytes ? asciiText(manufacturerBytes) : undefined,
          model: modelBytes ? asciiText(modelBytes) : undefined,
          firmware: firmwareBytes ? asciiText(firmwareBytes) : undefined,
        };
        const available = profiles.filter((profile) => notifiable.get(profile.service)?.includes(profile.characteristic));
        // Unknown services: every notify characteristic is recorded as a raw series (bounded).
        const raw = gatt.flatMap((service) => capabilitiesFromGatt([service]).unknownNumberFields > 0
          ? service.characteristics.filter((item) => item.notify).map((item) => ({ service: service.uuid.toLowerCase(), characteristic: item.uuid.toLowerCase() }))
          : []).slice(0, 8);
        if (!available.length && !raw.length)
          throw new Error("This device sends no data the app can record.");
        const connection: Connection = {
          summary: { ...describe(device, services.map(({ uuid }) => uuid)), details },
          flags,
          gatt,
          subscriptions: [],
          readings: new Map(),
        };
        this.connected.set(id, connection);
        void this.store?.remember(connection.summary).catch(() => undefined);
        connection.subscriptions.push(
          manager.onDeviceDisconnected(id, () => this.clear(id)),
        );
        if (notifiable.get(fullUuid(GATT.battery))?.includes(fullUuid(GATT.batteryLevel)))
          connection.subscriptions.push(device.monitorCharacteristicForService(fullUuid(GATT.battery), fullUuid(GATT.batteryLevel), (error, reading) => {
            if (error || !reading?.value || this.connected.get(id) !== connection) return;
            const percent = decodeBatteryLevel(decode(reading.value));
            if (percent === null) return;
            connection.summary = { ...connection.summary, details: { ...connection.summary.details, batteryPercent: percent } };
            void this.store?.battery(id, percent).catch(() => undefined);
          }));
        for (const target of raw) {
          connection.subscriptions.push(device.monitorCharacteristicForService(target.service, target.characteristic, (error, reading) => {
            if (error || !reading?.value || this.connected.get(id) !== connection) return;
            this.onPacket?.({ timestamp: Date.now(), deviceId: id, deviceName: connection.summary.name.slice(0, 160),
              service: target.service, characteristic: target.characteristic, base64: reading.value, readings: {} });
          }));
        }
        for (const profile of available) {
          connection.subscriptions.push(
            device.monitorCharacteristicForService(
              profile.service,
              profile.characteristic,
              (error, reading) => {
                if (
                  error ||
                  !reading?.value ||
                  this.connected.get(id) !== connection
                )
                  return;
                try {
                  const bytes = decode(reading.value);
                  const now = Date.now();
                  if (profile.service === BLE_SPORT_UUIDS.heartRate.service && connection.flags.heartRateMeasurementFlags === undefined && bytes.byteLength) {
                    connection.flags = { ...connection.flags, heartRateMeasurementFlags: bytes[0] };
                    connection.summary = { ...connection.summary, details: { ...connection.summary.details, ...capabilitiesFromGatt(connection.gatt, connection.flags) } };
                    void this.store?.remember(connection.summary).catch(() => undefined);
                  }
                  const readings = profile.parse(bytes);
                  for (const [name, value] of Object.entries(
                    readings,
                  )) {
                    const key = name as Channel;
                    const previous = connection.readings.get(key);
                    if (
                      value === null &&
                      profile.priority === 2 &&
                      previous?.priority === 2
                    )
                      connection.readings.delete(key);
                    if (
                      value != null &&
                      (!previous ||
                        now - previous.time > 6_000 ||
                        previous.priority <= profile.priority)
                    )
                      connection.readings.set(key, {
                        value,
                        time: now,
                        priority: profile.priority,
                      });
                  }
                  this.onPacket?.({ timestamp: now, deviceId: id, deviceName: connection.summary.name.slice(0, 160),
                    service: profile.service, characteristic: profile.characteristic, base64: reading.value, readings });
                } catch {
                  // A malformed manufacturer packet never replaces a verified live sample.
                }
              },
            ),
          );
        }
      } catch (failure) {
        this.clear(id);
        await manager.cancelDeviceConnection(id).catch(() => undefined);
        throw failure;
      }
    } finally {
      this.connecting.delete(id);
    }
  }

  async disconnect(id: string): Promise<void> {
    if (!this.connected.has(id)) return;
    const manager = await this.manager;
    try {
      await manager?.cancelDeviceConnection(id);
    } finally {
      this.clear(id);
    }
  }

  snapshot(): SensorSnapshot {
    const connected = [...this.connected.values()];
    const now = Date.now();
    const current = (channel: Channel) => {
      let best: Reading | undefined;
      for (const connection of connected) {
        const reading = connection.readings.get(channel);
        if (
          reading &&
          now - reading.time <= 6_000 &&
          (!best ||
            reading.priority > best.priority ||
            (reading.priority === best.priority && reading.time > best.time))
        )
          best = reading;
      }
      return best?.value ?? null;
    };
    return {
      connected: connected.map(({ summary }) => summary),
      heartRateBpm: current("heartRateBpm"),
      powerWatts: current("powerWatts"),
      cadenceRpm: current("cadenceRpm"),
      speedMetersPerSecond: current("speedMetersPerSecond"),
    };
  }

  private clear(id: string) {
    const connection = this.connected.get(id);
    this.connected.delete(id);
    for (const subscription of connection?.subscriptions ?? [])
      subscription.remove();
  }

  private async getManager() {
    if (Platform.OS !== "android" && Platform.OS !== "ios")
      throw new Error(
        "Bluetooth sensors require the installed Android or iPhone app.",
      );
    if (Platform.OS === "android") {
      const permissions =
        Number(Platform.Version) >= 31
          ? [
              PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
              PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
            ]
          : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
      const results = await PermissionsAndroid.requestMultiple(permissions);
      if (
        permissions.some(
          (permission) =>
            results[permission] !== PermissionsAndroid.RESULTS.GRANTED,
        )
      )
        throw new Error(
          "Allow Bluetooth scanning and connection in system settings.",
        );
    }
    this.manager ??= import("react-native-ble-plx")
      .then(({ BleManager }) => new BleManager())
      .catch((failure) => {
        this.manager = undefined;
        throw failure;
      });
    const manager = await this.manager;
    for (let attempt = 0; attempt < 8; attempt++) {
      const state = await manager.state();
      if (state === "PoweredOn") return manager;
      if (state !== "Unknown" && state !== "Resetting") break;
      await new Promise<void>((resolve) => setTimeout(resolve, 250));
    }
    throw new Error("Turn on Bluetooth and allow Training Notes to use it.");
  }
}
