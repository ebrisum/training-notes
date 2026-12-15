export interface SensorDevice {
  readonly id: string;
  readonly name: string;
  readonly services: readonly string[];
  /** Filled after a connection (full GATT discovery) or from advertised services during a scan. */
  readonly details?: SensorDetails | undefined;
}

export interface SensorSnapshot {
  readonly connected: readonly SensorDevice[];
  readonly heartRateBpm: number | null;
  readonly powerWatts: number | null;
  readonly cadenceRpm: number | null;
  readonly speedMetersPerSecond: number | null;
}

export interface SensorPort {
  scan(): Promise<readonly SensorDevice[]>;
  connect(id: string): Promise<void>;
  disconnect(id: string): Promise<void>;
  snapshot(): SensorSnapshot;
  readonly registry?: SensorRegistryPort | undefined;
}

/** What a connected or advertised device can record (SPEC §2). */
export type SensorCapability =
  | "heart_rate" | "rr_intervals" | "hrv"
  | "power" | "cadence" | "lr_balance" | "torque"
  | "speed" | "pace" | "stride_length"
  | "trainer_control" | "battery" | "device_info" | "raw_series";

export interface SensorDetails {
  readonly capabilities: readonly SensorCapability[];
  /** Notify/indicate characteristics outside the known services; recorded as raw number series. */
  readonly unknownNumberFields: number;
  readonly batteryPercent: number | null;
  readonly hasBatteryService: boolean;
  readonly manufacturer?: string | undefined;
  readonly model?: string | undefined;
  readonly firmware?: string | undefined;
}

/** A device the user connected once; reconnects automatically when autoConnect is on. */
export interface KnownSensor extends SensorDetails {
  readonly id: string;
  readonly name: string;
  readonly services: readonly string[];
  readonly autoConnect: boolean;
  readonly lastSeenAt: string;
  readonly batteryUpdatedAt: string | null;
}

export interface SensorRegistry {
  readonly version: 1;
  readonly sensors: readonly KnownSensor[];
}

/** Optional richer sensor surface; the screen falls back to scan/connect when absent. */
export interface SensorRegistryPort {
  known(): Promise<readonly KnownSensor[]>;
  setAutoConnect(id: string, autoConnect: boolean): Promise<void>;
  forget(id: string): Promise<void>;
  /** Short scan that connects every known device with autoConnect that is in range. */
  reconnectKnown(): Promise<readonly string[]>;
}
