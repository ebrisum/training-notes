import type { DashboardPort, DashboardSnapshot } from "./dashboard";

export interface PersonalDashboard {
  readonly id: string;
  readonly title: string;
  readonly layout: DashboardSnapshot;
}

export interface PersonalDashboardCollection {
  readonly revision: number;
  readonly activeId: string | null;
  /** Explicit launch preference, independent of the last-used personal dashboard. */
  readonly defaultDashboard: PersonalDashboardDefault | null;
  readonly items: readonly PersonalDashboard[];
}

export type PersonalDashboardDefault =
  | { readonly kind: "personal"; readonly id: string }
  | { readonly kind: "recipe"; readonly digest: string };

export interface PersonalDashboardStore {
  load(): Promise<PersonalDashboardCollection>;
  save(
    next: PersonalDashboardCollection,
    expectedRevision: number,
  ): Promise<void>;
}

export interface PersonalDashboardPort {
  list(): Promise<PersonalDashboardCollection>;
  create(title: string, expectedRevision: number): Promise<PersonalDashboard>;
  select(id: string, expectedRevision: number): Promise<void>;
  setDefault(dashboard: PersonalDashboardDefault | null, expectedRevision: number): Promise<void>;
  open(id: string): DashboardPort;
}
