import { RevisionConflictError, type IdGenerator } from "../contracts";
import type { DashboardPort, DashboardSnapshot } from "../contracts/dashboard";
import type {
  PersonalDashboard,
  PersonalDashboardCollection,
  PersonalDashboardDefault,
  PersonalDashboardPort,
  PersonalDashboardStore,
} from "../contracts/personalDashboards";
import type { RecipeCollection } from "../contracts/recipeInstallation";
import { emptyDashboardSnapshot } from "../domain/dashboard";
import {
  dashboardTitle,
  parsePersonalDashboards,
  parsePersonalDashboardDefault,
  personalDashboardLimit,
} from "../domain/personalDashboards";
import { validateTrainingId } from "../domain/training";
import { DashboardService } from "./DashboardService";

/** Owns personal layouts, last-used selection and an independently chosen launch default. */
export class PersonalDashboardService implements PersonalDashboardPort {
  constructor(
    private readonly store: PersonalDashboardStore,
    private readonly ids: IdGenerator,
    private readonly recipeCatalogue?: () => Promise<RecipeCollection>,
  ) {}

  async list() {
    return parsePersonalDashboards(await this.store.load());
  }

  async create(
    title: string,
    expectedRevision: number,
  ): Promise<PersonalDashboard> {
    const current = await this.expect(expectedRevision);
    if (current.items.length >= personalDashboardLimit)
      throw new Error("The dashboard collection is full.");
    const id = this.ids.next();
    validateTrainingId(id);
    if (current.items.some((item) => item.id === id))
      throw new RevisionConflictError();
    const dashboard = {
      id,
      title: dashboardTitle(title),
      layout: emptyDashboardSnapshot(),
    };
    await this.store.save(
      {
        revision: current.revision + 1,
        activeId: id,
        defaultDashboard: current.defaultDashboard,
        items: [...current.items, dashboard],
      },
      current.revision,
    );
    return dashboard;
  }

  async select(id: string, expectedRevision: number): Promise<void> {
    const current = await this.expect(expectedRevision);
    this.find(current, id);
    if (current.activeId !== id)
      await this.store.save(
        { ...current, revision: current.revision + 1, activeId: id },
        current.revision,
      );
  }

  open(id: string): DashboardPort {
    return new DashboardService({
      load: async () => this.find(await this.list(), id).layout,
      save: (snapshot, expected) => this.saveLayout(id, snapshot, expected),
    });
  }

  async setDefault(dashboard: PersonalDashboardDefault | null, expectedRevision: number): Promise<void> {
    const requested = parsePersonalDashboardDefault(dashboard);
    const current = await this.expect(expectedRevision);
    if (requested?.kind === "personal") this.find(current, requested.id);
    if (requested?.kind === "recipe") {
      if (!this.recipeCatalogue || !(await this.recipeCatalogue()).installs.some(item => item.digest === requested.digest))
        throw new Error("The installed dashboard is unavailable.");
    }
    if (JSON.stringify(current.defaultDashboard) !== JSON.stringify(requested))
      await this.store.save({ ...current, revision: current.revision + 1, defaultDashboard: requested }, current.revision);
  }

  async selectedLayout(): Promise<DashboardSnapshot> {
    const current = await this.list();
    return current.activeId
      ? this.find(current, current.activeId).layout
      : emptyDashboardSnapshot();
  }

  private async saveLayout(
    id: string,
    layout: DashboardSnapshot,
    expectedRevision: number,
  ) {
    const current = await this.list();
    const prior = this.find(current, id);
    if (prior.layout.revision !== expectedRevision)
      throw new RevisionConflictError();
    await this.store.save(
      {
        ...current,
        revision: current.revision + 1,
        items: current.items.map((item) =>
          item.id === id ? { ...item, layout } : item,
        ),
      },
      current.revision,
    );
  }

  private async expect(expectedRevision: number) {
    const current = await this.list();
    if (current.revision !== expectedRevision)
      throw new RevisionConflictError();
    return current;
  }

  private find(
    current: PersonalDashboardCollection,
    id: string,
  ): PersonalDashboard {
    validateTrainingId(id);
    const match = current.items.find((item) => item.id === id);
    if (!match) throw new Error("This dashboard is unavailable.");
    return match;
  }
}
