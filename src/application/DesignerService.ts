import type { Clock, JournalEntry } from "../contracts";
import type { Capability, DesignerDevice, DesignerMode, DesignerPairing, DesignerPort, DesignerSave, DesignerSnapshot, EngineSession } from "../contracts/designer";
import { deriveCapabilities, engineSessions, formatPairingKey, pairingKeyId, pruneExpired, sampleSessions } from "../domain/designer";

export interface DesignerStore {
  load(): Promise<DesignerSnapshot>;
  save(next: DesignerSnapshot, expectedRevision: number): Promise<void>;
  /** Revision numbers on disk, any order. */
  revisions(): Promise<readonly number[]>;
  /** Reads (and upgrades) one stored revision. */
  loadRevision(revision: number): Promise<DesignerSnapshot>;
}

export interface DesignerDeviceStore {
  load(): Promise<DesignerDevice>;
  save(next: DesignerDevice, expectedRevision: number): Promise<void>;
}

/**
 * Loads and saves the designer file; reads local sessions for on-device calculations.
 * In sample mode every read and write goes to a separate, labelled sample file and a generated
 * journal, so trying the designer or an AI connection never touches the athlete's own data.
 * Pairing with the desktop companion is per device and shared by both modes.
 */
export class DesignerService implements DesignerPort {
  constructor(
    private readonly personal: DesignerStore,
    private readonly sample: DesignerStore,
    private readonly devices: DesignerDeviceStore,
    private readonly entries: { list(): Promise<readonly JournalEntry[]> },
    private readonly clock: Clock,
    private readonly today: () => string,
    private readonly randomBytes: (count: number) => Uint8Array,
    readonly appVersion: string,
  ) {}

  async mode(): Promise<DesignerMode> {
    return (await this.devices.load()).mode;
  }

  setMode(mode: DesignerMode): Promise<void> {
    return this.updateDevice((device) => ({ ...device, mode }));
  }

  device(): Promise<DesignerDevice> {
    return this.devices.load();
  }

  async pair(): Promise<DesignerPairing> {
    const key = formatPairingKey(this.randomBytes(20));
    const pairing = { key, keyId: pairingKeyId(key), createdAt: this.clock.now() };
    await this.updateDevice((device) => ({ ...device, pairing }));
    return pairing;
  }

  unpair(): Promise<void> {
    return this.updateDevice((device) => ({ ...device, pairing: null }));
  }

  async markImported(id: string): Promise<boolean> {
    const device = await this.devices.load();
    if (device.imported.includes(id)) return false;
    await this.devices.save({ ...device, revision: device.revision + 1, imported: [...device.imported, id].slice(-500) }, device.revision);
    return true;
  }

  private async updateDevice(change: (device: DesignerDevice) => DesignerDevice): Promise<void> {
    const device = await this.devices.load();
    await this.devices.save({ ...change(device), revision: device.revision + 1 }, device.revision);
  }

  private async store(): Promise<DesignerStore> {
    return (await this.mode()) === "sample" ? this.sample : this.personal;
  }

  async load(): Promise<DesignerSnapshot> {
    return pruneExpired(await (await this.store()).load(), this.clock.now());
  }

  async sessions(): Promise<readonly EngineSession[]> {
    if ((await this.mode()) === "sample") return sampleSessions(this.today());
    return engineSessions(await this.entries.list());
  }

  async capabilities(): Promise<readonly Capability[]> {
    const [snapshot, sessions] = await Promise.all([(await this.store()).load(), this.sessions()]);
    return deriveCapabilities(sessions, snapshot.metricSettings);
  }

  /** `next` carries the revision it was read at; saving returns the stored revision. */
  async save(next: DesignerSnapshot): Promise<DesignerSnapshot> {
    const saved = { ...next, revision: next.revision + 1, savedAt: this.clock.now(), appVersion: this.appVersion };
    await (await this.store()).save(saved, next.revision);
    return saved;
  }

  async saves(): Promise<readonly DesignerSave[]> {
    const store = await this.store();
    const revisions = [...(await store.revisions())].sort((a, b) => b - a).slice(0, 30);
    const saves: DesignerSave[] = [];
    for (const revision of revisions) {
      try {
        const snapshot = await store.loadRevision(revision);
        saves.push({ revision, savedAt: snapshot.savedAt, appVersion: snapshot.appVersion, schemaVersion: snapshot.schemaVersion, dashboards: snapshot.dashboards.length, modules: snapshot.dashboards.reduce((sum, item) => sum + item.modules.length, 0) });
      } catch { /* an unreadable revision is simply not offered */ }
    }
    return saves;
  }

  async restore(revision: number): Promise<DesignerSnapshot> {
    const store = await this.store();
    const [earlier, latest] = await Promise.all([store.loadRevision(revision), store.load()]);
    // Drafts, permissions and activity stay as they are now; dashboards and settings go back.
    return this.save({ ...earlier, revision: latest.revision, drafts: latest.drafts, grants: latest.grants, activity: latest.activity, outbox: latest.outbox });
  }
}
