import { PermissionsAndroid, Platform } from "react-native";
import type { BleManager, Device, Subscription } from "react-native-ble-plx";
import type {
  SensorDevice,
  SensorPort,
  SensorSnapshot,
} from "../contracts/sensors";
import type { SensorPacket } from "../contracts/sessionData";
import {
  BLE_SPORT_UUIDS,
  decodeCyclingPowerMeasurement,
  decodeHeartRateMeasurement,
  decodeIndoorBikeData,
} from "../domain/bleSports";

type Channel = Exclude<keyof SensorSnapshot, "connected">;
type Values = Partial<Record<Channel, number | null>>;
type Reading = { value: number; time: number; priority: number };
type Connection = {
  summary: SensorDevice;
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
] as const;

function describe(
  device: Device,
  services: readonly string[] = device.serviceUUIDs ?? [],
): SensorDevice {
  return {
    id: device.id,
    name: device.name || device.localName || "Bluetooth sensor",
    services,
  };
}

/** Bluetooth central. Discovery and subscriptions start only on an explicit selection. */
export class ExpoSportsSensors implements SensorPort {
  private manager: Promise<BleManager> | undefined;
  private scanning: Promise<readonly SensorDevice[]> | undefined;
  private readonly seen = new Map<string, SensorDevice>();
  private readonly connected = new Map<string, Connection>();
  private readonly connecting = new Set<string>();

  constructor(private readonly onPacket?: (packet: SensorPacket) => void) {}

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
          profiles.map(({ service }) => service),
          null,
          (error, device) => {
            if (error)
              fail(
                new Error(
                  "Bluetooth scanning failed. Check Bluetooth and Nearby devices access.",
                ),
              );
            else if (device && devices.size < 30)
              devices.set(device.id, describe(device));
          },
        )
        .catch(fail);
    }).finally(() => manager.stopDeviceScan().catch(() => undefined));
    this.seen.clear();
    for (const [id, device] of devices) this.seen.set(id, device);
    return [...devices.values()];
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
        const available = [];
        for (const profile of profiles) {
          const service = services.find(
            ({ uuid }) => uuid.toLowerCase() === profile.service,
          );
          if (!service) continue;
          const characteristics = await service.characteristics();
          if (
            characteristics.some(
              ({ uuid, isNotifiable, isIndicatable }) =>
                uuid.toLowerCase() === profile.characteristic &&
                (isNotifiable || isIndicatable),
            )
          )
            available.push(profile);
        }
        if (!available.length)
          throw new Error(
            "This sensor does not offer a supported sports data stream.",
          );
        const connection: Connection = {
          summary: describe(
            device,
            services.map(({ uuid }) => uuid),
          ),
          subscriptions: [],
          readings: new Map(),
        };
        this.connected.set(id, connection);
        connection.subscriptions.push(
          manager.onDeviceDisconnected(id, () => this.clear(id)),
        );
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
                  const bytes = Uint8Array.from(atob(reading.value), (byte) =>
                    byte.charCodeAt(0),
                  );
                  const now = Date.now();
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
