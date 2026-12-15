export interface SensorDevice {
  readonly id: string;
  readonly name: string;
  readonly services: readonly string[];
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
}
