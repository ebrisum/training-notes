import { sensorChannels } from "../contracts/sessionData";
import type { RecordedTelemetry, SensorChannel, SensorPacket } from "../contracts/sessionData";

export const sensorPacketLimit = 100_000;

const boundedString = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;

export function validateSensorPacket(value: unknown): asserts value is SensorPacket {
  const packet = value as SensorPacket;
  if (!packet || typeof packet !== "object" || Object.keys(packet).length !== 7 ||
      !Number.isSafeInteger(packet.timestamp) || packet.timestamp < 0 || !boundedString(packet.deviceId, 160) ||
      !boundedString(packet.deviceName, 160) || !boundedString(packet.service, 80) || !boundedString(packet.characteristic, 80) ||
      !boundedString(packet.base64, 512) || !/^[A-Za-z0-9+/]+={0,2}$/.test(packet.base64) || !packet.readings ||
      typeof packet.readings !== "object" || Array.isArray(packet.readings) ||
      !Object.entries(packet.readings).every(([key, sample]) => sensorChannels.includes(key as SensorChannel) &&
        (sample === null || typeof sample === "number" && Number.isFinite(sample)))) throw new Error("Invalid Bluetooth measurement packet");
}

export function validateRecordedTelemetry(value: unknown, entryId: string): asserts value is RecordedTelemetry {
  const telemetry = value as RecordedTelemetry;
  if (!telemetry || typeof telemetry !== "object" || Object.keys(telemetry).length !== 5 ||
      telemetry.file !== `sensors-${entryId}.r1.json` || !Number.isSafeInteger(telemetry.packetCount) ||
      telemetry.packetCount < 0 || (telemetry.packetCount === 0 && !telemetry.truncated) || telemetry.packetCount > sensorPacketLimit || typeof telemetry.truncated !== "boolean" ||
      !Array.isArray(telemetry.channels) || new Set(telemetry.channels).size !== telemetry.channels.length ||
      !telemetry.channels.every((key) => sensorChannels.includes(key)) || !telemetry.means ||
      typeof telemetry.means !== "object" || Array.isArray(telemetry.means) ||
      !Object.entries(telemetry.means).every(([key, sample]) => telemetry.channels.includes(key as SensorChannel) &&
        typeof sample === "number" && Number.isFinite(sample))) throw new Error("Invalid recorded sensor summary");
}

/** Preserve all sources. Summary cards use one source per channel, with the most observed samples. */
export function summarizeSensorTrace(entryId: string, packets: readonly SensorPacket[], truncated: boolean): RecordedTelemetry {
  const means: Partial<Record<SensorChannel, number>> = {};
  const channels: SensorChannel[] = [];
  for (const channel of sensorChannels) {
    const sources = new Map<string, { count: number; sum: number }>();
    for (const packet of packets) {
      const value = packet.readings[channel];
      if (value === null || value === undefined) continue;
      const key = `${packet.deviceId}:${packet.service}:${packet.characteristic}`;
      const summary = sources.get(key) ?? { count: 0, sum: 0 };
      summary.count++;
      summary.sum += value;
      sources.set(key, summary);
    }
    let best: { count: number; sum: number } | undefined;
    for (const value of sources.values()) if (!best || value.count > best.count) best = value;
    if (best) { channels.push(channel); means[channel] = best.sum / best.count; }
  }
  const result = { file: `sensors-${entryId}.r1.json`, packetCount: packets.length, truncated, channels, means };
  validateRecordedTelemetry(result, entryId);
  return result;
}
