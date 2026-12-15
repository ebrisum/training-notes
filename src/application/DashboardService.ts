import type {
  DashboardPort,
  DashboardSnapshot,
  DashboardStore,
} from "../contracts/dashboard";
import { parseDashboardSnapshot } from "../domain/dashboard";

/** Coordinates only the local view context and placement snapshot. */
export class DashboardService implements DashboardPort {
  constructor(private readonly store: DashboardStore) {}

  async load(): Promise<DashboardSnapshot> {
    return parseDashboardSnapshot(await this.store.load());
  }

  async save(draft: DashboardSnapshot): Promise<DashboardSnapshot> {
    const currentDraft = parseDashboardSnapshot(draft);
    const next = parseDashboardSnapshot({
      ...currentDraft,
      revision: currentDraft.revision + 1,
    });
    await this.store.save(next, currentDraft.revision);
    return parseDashboardSnapshot(next);
  }
}
