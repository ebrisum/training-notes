import type { FileStore } from "../contracts";
import type { KnownSensor, SensorDetails, SensorRegistry } from "../contracts/sensors";
import {
  emptySensorRegistry,
  forgetSensor,
  parseSensorRegistry,
  rememberSensor,
  setSensorAutoConnect,
  updateSensorBattery,
} from "../domain/sensorCapabilities";

const FILE = "sensors.json";

/** Remembered Bluetooth devices in one small JSON file, written atomically through a single writer. */
export class FileSensorRegistry {
  private pending: Promise<unknown> = Promise.resolve();
  private cache: SensorRegistry | undefined;

  constructor(private readonly files: FileStore, private readonly now: () => string = () => new Date().toISOString()) {}

  async load(): Promise<SensorRegistry> {
    await this.pending.catch(() => undefined);
    return this.read();
  }

  async known(): Promise<readonly KnownSensor[]> {
    return (await this.load()).sensors;
  }

  remember(device: { id: string; name: string; services: readonly string[]; details: SensorDetails }) {
    return this.update((registry) => rememberSensor(registry, device, this.now()));
  }
  battery(id: string, percent: number) {
    return this.update((registry) => (registry.sensors.some((sensor) => sensor.id === id) ? updateSensorBattery(registry, id, percent, this.now()) : registry));
  }
  setAutoConnect(id: string, autoConnect: boolean) {
    return this.update((registry) => setSensorAutoConnect(registry, id, autoConnect));
  }
  forget(id: string) {
    return this.update((registry) => forgetSensor(registry, id));
  }

  private update(change: (registry: SensorRegistry) => SensorRegistry): Promise<void> {
    const operation = this.pending.catch(() => undefined).then(async () => {
      const next = parseSensorRegistry(change(await this.read()));
      await this.files.writeAtomic(FILE, JSON.stringify(next, null, 2) + "\n");
      this.cache = next;
    });
    this.pending = operation;
    return operation;
  }

  private async read(): Promise<SensorRegistry> {
    if (this.cache) return this.cache;
    const names = await this.files.list();
    if (!names.includes(FILE)) return (this.cache = emptySensorRegistry());
    try {
      this.cache = parseSensorRegistry(JSON.parse(await this.files.read(FILE)));
    } catch {
      // A damaged registry only loses remembered devices; the sensors can be connected again.
      this.cache = emptySensorRegistry();
    }
    return this.cache;
  }
}
