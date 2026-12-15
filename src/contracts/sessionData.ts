export const sensorChannels = ["heartRateBpm", "powerWatts", "cadenceRpm", "speedMetersPerSecond"] as const;
export type SensorChannel = typeof sensorChannels[number];

export interface SensorPacket {
  readonly timestamp: number;
  readonly deviceId: string;
  readonly deviceName: string;
  readonly service: string;
  readonly characteristic: string;
  readonly base64: string;
  readonly readings: Partial<Record<SensorChannel, number | null>>;
}

export interface RecordedTelemetry {
  readonly file: string;
  readonly packetCount: number;
  readonly truncated: boolean;
  readonly channels: readonly SensorChannel[];
  readonly means: Partial<Record<SensorChannel, number>>;
}

export interface JournalFilesPort {
  preview(id: string, kind: "record" | "route" | "sensors"): Promise<string>;
  share(id: string, kind: "record" | "route" | "sensors"): Promise<void>;
  /** Saved Bluetooth packets of a recorded session; [] when none were recorded. */
  sensorPackets?(id: string): Promise<readonly SensorPacket[]>;
}
