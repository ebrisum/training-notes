import type { ActivityProfile, ActivityProfilePort, ActivityProfileSet } from "../contracts/activityProfile";
import { defaultProfiles, noteActivityStart, parseActivityProfile, parseActivityProfiles } from "../domain/activityProfile";

export interface ActivityProfileStore {
  load(): Promise<ActivityProfileSet>;
  save(snapshot: ActivityProfileSet, expectedRevision: number): Promise<void>;
}

export class ActivityProfileService implements ActivityProfilePort {
  constructor(private readonly store: ActivityProfileStore) {}

  load(): Promise<ActivityProfileSet> {
    return this.store.load();
  }

  async saveProfile(profile: ActivityProfile, revision: number): Promise<ActivityProfileSet> {
    const clean = parseActivityProfile(JSON.parse(JSON.stringify(profile)));
    const current = await this.store.load();
    const exists = current.profiles.some((item) => item.id === clean.id);
    const next: ActivityProfileSet = {
      ...current,
      version: 1,
      revision: revision + 1,
      profiles: exists ? current.profiles.map((item) => (item.id === clean.id ? clean : item)) : [...current.profiles, clean],
    };
    await this.store.save(next, revision);
    return next;
  }

  async noteStart(activity: string, environment: "indoor" | "outdoor", hour: number): Promise<void> {
    const current = await this.store.load();
    const next = parseActivityProfiles({ ...noteActivityStart(current, activity, environment, hour), revision: current.revision + 1 });
    await this.store.save(next, current.revision);
  }

  async reset(id: string, revision: number): Promise<ActivityProfileSet> {
    const original = defaultProfiles().find((item) => item.id === id);
    if (!original) throw new Error("This profile has no default to reset to.");
    return this.saveProfile(original, revision);
  }
}
