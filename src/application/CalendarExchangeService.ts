import { RevisionConflictError } from "../contracts";
import type { Clock, ContentHasher, IdGenerator } from "../contracts";
import type {
  CalendarExchangePort, CalendarExchangeView, CalendarFileEntry, CalendarFilePort, CalendarImportPreview,
  CalendarItem, CalendarMetadata, CalendarReview, CalendarSchedule, GoogleCalendarAccount, GoogleCalendarPort,
} from "../contracts/calendarExchange";
import { GoogleCalendarAuthorizationError } from "../contracts/calendarExchange";
import type { PlanSnapshot } from "../contracts/training";
import { localDateAt } from "../domain";
import { calendarDate, calendarExportFilename, sameCalendarSchedule, sameCalendarTime, validateCalendarMetadata, validateCalendarSchedule } from "../domain/calendarExchange";
import { parseCalendarFile, writeCalendarFile } from "../domain/calendarFiles";

interface Imported extends CalendarFileEntry { readonly id: string; readonly batch: string; readonly source?: "custom" }
interface ImportPlan { readonly id: string; readonly name: string; readonly visible: boolean }
interface Published { readonly id: string; readonly eventId: string; readonly baseline: CalendarSchedule; readonly managedEtag?: string }
export interface CalendarExchangeSnapshot {
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly imports: readonly Imported[];
  readonly account: GoogleCalendarAccount | null;
  readonly connected: boolean;
  readonly calendarId: string | null;
  readonly sharing: boolean;
  readonly sharingImports: boolean;
  readonly removedImports: readonly string[];
  readonly published: readonly Published[];
  readonly ignored: readonly string[];
  readonly reviews: readonly CalendarReview[];
  readonly lastSyncedAt: string | null;
  readonly importPlans?: readonly ImportPlan[];
}

interface StateStore {
  load(): Promise<CalendarExchangeSnapshot>;
  save(state: CalendarExchangeSnapshot, revision: number): Promise<void>;
}

interface PlanPort {
  getPlan(): Promise<PlanSnapshot>;
  rescheduleFromCalendar(id: string, revision: number, schedule: CalendarSchedule): Promise<void>;
}

const maxImported = 2_000;
const maxManaged = 5_000;

export function emptyCalendarExchange(): CalendarExchangeSnapshot {
  return { schemaVersion: 1, revision: 0, imports: [], account: null, connected: false, calendarId: null, sharing: false,
    sharingImports: false, removedImports: [], published: [], ignored: [], reviews: [], lastSyncedAt: null };
}

export function parseCalendarExchange(input: unknown): CalendarExchangeSnapshot {
  const state = input as CalendarExchangeSnapshot;
  const validId = (id: unknown) => typeof id === "string" && id.length > 0 && id.length <= 500;
  if (!state || state.schemaVersion !== 1 || !Number.isSafeInteger(state.revision) || state.revision < 0 ||
      typeof state.sharing !== "boolean" || typeof state.sharingImports !== "boolean" || typeof state.connected !== "boolean" ||
      !Array.isArray(state.removedImports) || state.removedImports.length > maxManaged || !state.removedImports.every(validId) ||
      !Array.isArray(state.imports) || state.imports.length > maxImported ||
      !Array.isArray(state.published) || state.published.length > maxManaged ||
      !Array.isArray(state.ignored) || state.ignored.length > maxManaged || !state.ignored.every(validId) ||
      !Array.isArray(state.reviews) || state.reviews.length > maxManaged ||
      (state.account !== null && (!state.account || !validId(state.account.id) || !validId(state.account.label))) ||
      (state.calendarId !== null && (!validId(state.calendarId) || state.calendarId === "primary" || !state.account)) ||
      (state.connected && !state.account) || (state.sharing && !state.connected) ||
      (state.lastSyncedAt !== null && (typeof state.lastSyncedAt !== "string" || !Number.isFinite(Date.parse(state.lastSyncedAt)))))
    throw new Error("Invalid local calendar settings");
  const ids = new Set<string>();
  const eventIds = new Set<string>();
  for (const item of state.imports) {
    if (!item || !validId(item.id) || !validId(item.uid) || !validId(item.batch) || ids.has(item.id))
      throw new Error("Invalid imported calendar entry");
    validateCalendarSchedule(item);
    if (item.metadata !== undefined) validateCalendarMetadata(item.metadata);
    if (item.source !== undefined && item.source !== "custom") throw new Error("Invalid calendar session source");
    ids.add(item.id);
  }
  if (state.importPlans !== undefined) {
    if (!Array.isArray(state.importPlans) || state.importPlans.length > maxImported || new Set(state.importPlans.map(item => item?.id)).size !== state.importPlans.length)
      throw new Error("Invalid calendar import plans");
    for (const item of state.importPlans) if (!item || !validId(item.id) || typeof item.name !== "string" || !item.name.trim() || item.name.length > 120 || /[\r\n\u0000]/.test(item.name) || typeof item.visible !== "boolean")
      throw new Error("Invalid calendar import plan name");
  }
  ids.clear();
  for (const item of state.published) {
    if (!item || !validId(item.id) || !validId(item.eventId) || ids.has(item.id) || eventIds.has(item.eventId) ||
        (item.managedEtag !== undefined && !validId(item.managedEtag)))
      throw new Error("Invalid managed Google event");
    validateCalendarSchedule(item.baseline);
    ids.add(item.id);
    eventIds.add(item.eventId);
  }
  for (const item of state.reviews) {
    if (!item || !ids.has(item.id) || !["conflict", "external-deletion", "external-title", "unavailable-date"].includes(item.reason))
      throw new Error("Invalid calendar review");
    validateCalendarSchedule(item.local);
    if (item.external !== null) validateCalendarSchedule(item.external);
  }
  return state;
}

function copySchedule(value: CalendarSchedule): CalendarSchedule { return { title: value.title, time: { ...value.time } }; }
function copyMetadata(metadata?: CalendarMetadata) { return metadata === undefined ? {} : { metadata: { ...metadata, ...(metadata.labels ? { labels: [...metadata.labels] } : {}) } }; }
function importPlans(state: CalendarExchangeSnapshot): readonly ImportPlan[] {
  const batches = [...new Set([...(state.importPlans ?? []).map(plan => plan.id), ...state.imports.filter(item => item.source !== "custom").map(item => item.batch)])];
  const saved = new Map(state.importPlans?.map(plan => [plan.id, plan]));
  return batches.map((id, index) => saved.get(id) ?? { id, name: `Imported plan ${index + 1}`, visible: true });
}
function visibleItems(state: CalendarExchangeSnapshot, items: readonly CalendarItem[]): readonly CalendarItem[] {
  const hidden = new Set(importPlans(state).filter(plan => !plan.visible).map(plan => plan.id));
  return items.filter(item => !item.importBatchId || !hidden.has(item.importBatchId)).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

export class CalendarExchangeService implements CalendarExchangePort {
  private running: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: StateStore,
    private readonly plan: PlanPort,
    private readonly google: GoogleCalendarPort,
    private readonly files: CalendarFilePort,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    private readonly hasher: ContentHasher,
    private readonly timeZone: string,
    private readonly readOnly = false,
  ) {}

  async getState(): Promise<CalendarExchangeView> {
    const state = await this.store.load();
    const editableItems = [...(await this.localSchedule(state)).values()].filter(({ revision }) => revision !== null).map(({ item }) => item);
    const items = visibleItems(state, editableItems);
    const counts = new Map<string, number>();
    for (const item of state.imports) counts.set(item.batch, (counts.get(item.batch) ?? 0) + 1);
    return { items, connectedAccount: state.connected ? state.account?.label ?? null : null, googleAvailable: !this.readOnly && this.google.available,
      reviews: state.reviews, sharing: state.sharing, sharingImports: state.sharingImports, lastSyncedAt: state.lastSyncedAt,
      revision: state.revision, editableItems,
      importPlans: importPlans(state).map(plan => ({ ...plan, count: counts.get(plan.id) ?? 0 })) };
  }

  async connectGoogle(): Promise<void> {
    await this.write(async () => {
      const state = await this.store.load();
      if (state.connected) return;
      const account = await this.google.connect();
      if (!account) return;
      const sameAccount = state.account?.id === account.id;
      await this.save(state, { account, connected: true, ...(sameAccount ? {} : {
        calendarId: null, sharing: false, sharingImports: false, removedImports: [], reviews: [], published: [], ignored: [], lastSyncedAt: null,
      }) });
    });
  }

  async disconnect(): Promise<void> {
    await this.write(async () => {
      const state = await this.store.load();
      if (this.google.available) await this.google.disconnect();
      // Keep the account's dedicated calendar mapping for a later reconnect.
      await this.save(state, { connected: false, sharing: false, reviews: [] });
    });
  }

  async setSharing(enabled: boolean): Promise<void> {
    await this.write(async () => {
      const state = await this.store.load();
      if (enabled && !state.connected) throw new Error("Connect Google before sharing planned workouts.");
      await this.save(state, { sharing: enabled });
    });
  }

  async setSharingImports(enabled: boolean): Promise<void> {
    await this.write(async () => {
      const state = await this.store.load();
      if (enabled && !state.sharing) throw new Error("Enable calendar sharing before including imported schedules.");
      const importedIds = new Set(state.imports.map(({ id }) => id));
      await this.save(state, { sharingImports: enabled, reviews: enabled ? state.reviews : state.reviews.filter(({ id }) => !importedIds.has(id)) });
    });
  }

  async previewImport(): Promise<CalendarImportPreview | null> {
    this.requirePersonal();
    const file = await this.files.pick();
    return file ? { name: file.name, entries: parseCalendarFile(file.text, file.format, this.timeZone), notices: file.format === "ics" ? [
      "Review every date and time before saving. IANA timezone names use this device’s timezone rules; embedded timezone definitions are not applied.",
      ...(file.text.toUpperCase().includes("BEGIN:VALARM") ? ["Reminders are not imported and no invitations or replies are sent."] : []),
    ] : [] } : null;
  }

  async importFile(preview: CalendarImportPreview) {
    return this.write(async () => {
      const state = await this.store.load();
      const known = new Set(state.imports.map((item) => item.uid));
      const batch = this.ids.next();
      const items: Imported[] = [];
      if (!preview || !Array.isArray(preview.entries) || preview.entries.length > 500 || typeof preview.name !== "string" || !preview.name.trim() || preview.name.length > 120 || /[\r\n\u0000]/.test(preview.name))
        throw new Error("Use a plan name up to 120 characters and at most 500 events");
      for (const entry of preview.entries) {
        validateCalendarSchedule(entry);
        if (entry.metadata !== undefined) validateCalendarMetadata(entry.metadata);
        if (typeof entry.uid !== "string" || !entry.uid.trim() || entry.uid.length > 500) throw new Error("Invalid import event ID");
        if (known.has(entry.uid)) continue;
        known.add(entry.uid);
        items.push({ ...copySchedule(entry), ...copyMetadata(entry.metadata), uid: entry.uid, batch, id: this.ids.next() });
      }
      if (items.length) await this.save(state, { imports: [...state.imports, ...items], importPlans: [...importPlans(state), { id: batch, name: preview.name.trim(), visible: true }] });
      return { imported: items.length, duplicates: preview.entries.length - items.length };
    });
  }

  async removeImportBatch(id: string): Promise<void> {
    await this.write(async () => {
      const state = await this.store.load();
      const removed = new Set(state.imports.filter((item) => item.batch === id).map((item) => item.id));
      await this.save(state, { imports: state.imports.filter((item) => !removed.has(item.id)),
        importPlans: importPlans(state).filter(plan => plan.id !== id),
        removedImports: [...state.removedImports, ...state.published.filter((item) => removed.has(item.id)).map(({ id: itemId }) => itemId)],
        reviews: state.reviews.filter((item) => !removed.has(item.id)) });
    });
  }

  async updateImportPlan(id: string, name: string, visible: boolean, expectedRevision: number): Promise<void> {
    await this.write(async () => {
      const state = await this.store.load();
      this.requireRevision(state, expectedRevision);
      const plans = importPlans(state);
      if (!plans.some(plan => plan.id === id)) throw new Error("Imported plan no longer exists");
      await this.save(state, { importPlans: plans.map(plan => plan.id === id ? { id, name: name.trim(), visible } : plan) });
    });
  }

  async saveSession(value: CalendarSchedule & { readonly metadata?: CalendarMetadata }, expectedRevision: number, id?: string): Promise<void> {
    await this.write(async () => {
      const state = await this.store.load();
      this.requireRevision(state, expectedRevision);
      validateCalendarSchedule(value);
      if (value.metadata !== undefined) validateCalendarMetadata(value.metadata);
      const existing = id ? state.imports.find(item => item.id === id) : undefined;
      if (id && !existing) throw new Error("Only custom or imported calendar sessions can be edited here. Edit training prescriptions in Workouts.");
      const sessionId = existing?.id ?? this.ids.next();
      const next: Imported = { ...copySchedule(value), ...copyMetadata(value.metadata), id: sessionId,
        uid: existing?.uid ?? `${sessionId}@trainingnotes.local`, batch: existing?.batch ?? `custom-${sessionId}`, ...(existing ? (existing.source ? { source: existing.source } : {}) : { source: "custom" as const }) };
      await this.save(state, { imports: existing ? state.imports.map(item => item.id === existing.id ? next : item) : [...state.imports, next] });
    });
  }

  async deleteSession(id: string, expectedRevision: number): Promise<void> {
    await this.write(async () => {
      const state = await this.store.load();
      this.requireRevision(state, expectedRevision);
      if (!state.imports.some(item => item.id === id)) throw new Error("Only imported or custom calendar sessions can be deleted here");
      await this.save(state, { imports: state.imports.filter(item => item.id !== id),
        removedImports: [...new Set([...state.removedImports, ...state.published.filter(item => item.id === id).map(item => item.id)])],
        reviews: state.reviews.filter(item => item.id !== id) });
    });
  }

  async shareIcs(filename?: string): Promise<void> {
    this.requirePersonal();
    const state = await this.store.load();
    const items = await this.items(state);
    const importedUids = new Map(state.imports.map(({ id, uid }) => [id, uid]));
    await this.files.shareIcs(writeCalendarFile(items.map((item) => ({ ...copySchedule(item), ...copyMetadata(item.metadata), uid: importedUids.get(item.id) ?? `${item.id}@trainingnotes.local` })), this.clock.now()), calendarExportFilename(filename));
  }

  async sync(): Promise<void> {
    await this.write(async () => {
      let state = await this.store.load();
      const account = state.account;
      if (!account || !state.sharing) throw new Error("Enable Google sharing before syncing.");
      const calendarId = state.calendarId ?? await this.google.createCalendar(account.id, this.timeZone);
      if (calendarId !== state.calendarId) state = await this.save(state, { calendarId });
      const remote = new Map((await this.google.getEvents(account.id, calendarId)).map((event) => [event.id, event]));
      const published = new Map(state.published.map((item) => [item.id, item]));
      const reviews: CalendarReview[] = [];
      const local = await this.localSchedule(state);
      const now = localDateAt(this.clock.now(), this.timeZone);

      for (const { item, revision } of local.values()) {
        if (item.source !== "plan" && !state.sharingImports) continue;
        if (state.ignored.includes(item.id)) continue;
        const mapping = published.get(item.id);
        if (!mapping) {
          if (item.date < now || revision === null) continue;
          const eventId = await this.eventId(item.id);
          const existing = remote.get(eventId);
          if (existing?.unsupported || (existing && !existing.schedule)) continue;
          const result = existing ?? await this.google.insert(account.id, calendarId, eventId, copySchedule(item));
          if (!result.schedule) throw new Error("Google did not return a valid published event.");
          published.set(item.id, { id: item.id, eventId, baseline: copySchedule(existing ? item : result.schedule),
            ...(!existing && result.etag ? { managedEtag: result.etag } : {}) });
          continue;
        }
        const event = remote.get(mapping.eventId);
        if (event?.unsupported || revision === null) continue;
        const current = copySchedule(item);
        const cloud = event?.schedule ?? null;
        if (!cloud) {
          reviews.push({ id: item.id, local: current, external: null, reason: "external-deletion" });
          continue;
        }
        if (sameCalendarSchedule(current, cloud)) {
          published.set(item.id, { ...mapping, baseline: current });
          continue;
        }
        const localChanged = !sameCalendarSchedule(current, mapping.baseline);
        const remoteChanged = !sameCalendarSchedule(cloud, mapping.baseline);
        if (remoteChanged && (localChanged || cloud.title !== mapping.baseline.title)) {
          reviews.push({ id: item.id, local: current, external: cloud, reason: localChanged ? "conflict" : "external-title" });
        } else if (remoteChanged) {
          if (item.source === "plan" && (item.date < now || calendarDate(cloud.time) < now)) {
            reviews.push({ id: item.id, local: current, external: cloud, reason: "unavailable-date" });
            continue;
          }
          if (!sameCalendarTime(cloud.time, current.time)) state = await this.applyLocal(state, item, revision, cloud);
          published.set(item.id, { ...mapping, baseline: cloud });
        } else if (event) {
          const updated = await this.google.update(account.id, calendarId, mapping.eventId, event.etag, current);
          if (!updated.schedule) throw new Error("Google did not confirm the event update.");
          // A PATCH preserves other Google fields. It does not certify that the event is safe to delete later.
          published.set(item.id, { id: mapping.id, eventId: mapping.eventId, baseline: updated.schedule });
        }
      }
      // An explicitly removed import batch is deleted remotely only if the event is unchanged.
      for (const mapping of published.values()) {
        if (!state.sharingImports || !state.removedImports.includes(mapping.id) || local.has(mapping.id) || state.ignored.includes(mapping.id)) continue;
        const event = remote.get(mapping.eventId);
        if (event?.unsupported || (event?.schedule && (!mapping.managedEtag || event.etag !== mapping.managedEtag))) continue;
        if (event?.schedule) await this.google.remove(account.id, calendarId, mapping.eventId, event.etag);
        published.delete(mapping.id);
      }
      await this.save(state, { published: [...published.values()], removedImports: state.removedImports.filter((id) => published.has(id)), reviews, lastSyncedAt: this.clock.now() });
    });
  }

  async resolveReview(review: CalendarReview, choice: "local" | "external"): Promise<void> {
    await this.write(async () => {
      let state = await this.store.load();
      const active = state.reviews.find((item) => item.id === review.id);
      const mapping = state.published.find((item) => item.id === review.id);
      const local = (await this.localSchedule(state)).get(review.id);
      const { account, calendarId } = state;
      if (!state.sharing || !active || !mapping || !local || local.revision === null || !account || !calendarId ||
          (local.item.source !== "plan" && !state.sharingImports) ||
          JSON.stringify(active) !== JSON.stringify(review) || !sameCalendarSchedule(local.item, review.local))
        throw new RevisionConflictError("The calendar review changed. Sync again before applying it.");
      const remote = await this.google.getEvents(account.id, calendarId);
      const event = remote.find((item) => item.id === mapping.eventId);
      const cloud = event?.schedule ?? null;
      if (event?.unsupported || (cloud && review.external ? !sameCalendarSchedule(cloud, review.external) : cloud !== review.external))
        throw new RevisionConflictError("The Google event changed. Sync again before applying it.");
      let nextMapping: Published = mapping;
      let ignored = state.ignored;
      if (choice === "external") {
        if (cloud) {
          state = await this.applyLocal(state, local.item, local.revision, cloud);
          nextMapping = { ...mapping, baseline: cloud };
        } else {
          ignored = [...ignored, review.id];
        }
      } else {
        const eventId = cloud ? mapping.eventId : await this.eventId(`${mapping.eventId}:restore`);
        const priorRestore = remote.find((item) => item.id === eventId);
        if (!cloud && priorRestore && (!priorRestore.schedule || !sameCalendarSchedule(priorRestore.schedule, review.local)))
          throw new RevisionConflictError("The Google restoration changed. Review the calendar before retrying.");
        const result = cloud && event ? await this.google.update(account.id, calendarId, eventId, event.etag, review.local)
          : priorRestore ?? await this.google.insert(account.id, calendarId, eventId, review.local);
        if (!result.schedule) throw new Error("Google did not confirm the review decision.");
        nextMapping = { id: review.id, eventId, baseline: result.schedule };
      }
      await this.save(state, { ignored, published: state.published.map((item) => item.id === review.id ? nextMapping : item),
        reviews: state.reviews.filter((item) => item.id !== review.id) });
    });
  }

  private async applyLocal(state: CalendarExchangeSnapshot, item: CalendarItem, revision: number, schedule: CalendarSchedule) {
    if (item.source === "plan") {
      await this.plan.rescheduleFromCalendar(item.id, revision, schedule);
      return state;
    }
    return this.save(state, { imports: state.imports.map((entry) => entry.id === item.id ? { ...entry, ...copySchedule(schedule) } : entry) });
  }

  private async localSchedule(state: CalendarExchangeSnapshot) {
    const plan = await this.plan.getPlan();
    const latest = new Map(plan.workouts.map((item) => [item.id, item]));
    const result = new Map<string, { item: CalendarItem; revision: number | null }>();
    for (const workout of latest.values()) {
      const time = workout.calendarTime ?? { kind: "day" as const, date: workout.localDate };
      result.set(workout.id, { item: { id: workout.id, source: "plan", title: workout.title, time, date: workout.localDate },
        revision: workout.status === "scheduled" ? workout.revision : null });
    }
    for (const entry of state.imports) result.set(entry.id, { item: {
      ...copySchedule(entry), ...copyMetadata(entry.metadata), id: entry.id, source: entry.source ?? "import", date: calendarDate(entry.time), ...(entry.source === "custom" ? {} : { importBatchId: entry.batch }),
    }, revision: 0 });
    return result;
  }

  private async items(state: CalendarExchangeSnapshot) {
    return visibleItems(state, [...(await this.localSchedule(state)).values()].filter(({ revision }) => revision !== null).map(({ item }) => item));
  }

  private async eventId(id: string) { return `tn${(await this.hasher.sha256(id)).toLowerCase()}`; }

  private write<T>(operation: () => Promise<T>): Promise<T> {
    this.requirePersonal();
    const result = this.running.then(operation).catch(async (error: unknown) => {
      if (error instanceof GoogleCalendarAuthorizationError) {
        const state = await this.store.load();
        if (state.connected) await this.save(state, { connected: false, sharing: false, reviews: [] });
      }
      throw error;
    });
    this.running = result.catch(() => undefined);
    return result;
  }

  private requirePersonal() {
    if (this.readOnly) throw new Error("Development examples are read-only.");
  }

  private requireRevision(state: CalendarExchangeSnapshot, revision: number) {
    if (revision !== state.revision) throw new RevisionConflictError("The calendar changed. Reload before editing.");
  }

  private async save(state: CalendarExchangeSnapshot, change: Partial<CalendarExchangeSnapshot>) {
    const next = parseCalendarExchange({ ...state, ...change, revision: state.revision + 1 });
    await this.store.save(next, state.revision);
    return next;
  }
}
