export type CalendarTime =
  | { readonly kind: "day"; readonly date: string }
  | { readonly kind: "timed"; readonly start: string; readonly end: string; readonly timeZone: string };

export interface CalendarSchedule {
  readonly title: string;
  readonly time: CalendarTime;
}

/** Optional athlete-authored prescription hints; absent values remain unknown.
 * These are calendar markers, not completed measurements or executable rules. */
export interface CalendarMetadata {
  readonly sport?: "bike" | "run" | "swim" | "strength" | "other";
  readonly effort?: "any" | "easy" | "z2" | "z3";
  readonly paceSecondsPerKm?: number;
  readonly heartRateBpm?: number;
  readonly powerWatts?: number;
  readonly durationSeconds?: number;
  readonly distanceMeters?: number;
  readonly goal?: string;
  readonly labels?: readonly string[];
}
export interface CalendarImportPlan {
  readonly id: string;
  readonly name: string;
  readonly visible: boolean;
  readonly count: number;
}

export type CalendarFileEntry = CalendarSchedule & { readonly uid: string; readonly metadata?: CalendarMetadata };

export interface CalendarItem extends CalendarSchedule {
  readonly id: string;
  readonly source: "plan" | "import" | "custom";
  readonly date: string;
  readonly importBatchId?: string;
  readonly metadata?: CalendarMetadata;
}

export interface CalendarReview {
  readonly id: string;
  readonly local: CalendarSchedule;
  readonly external: CalendarSchedule | null;
  readonly reason: "conflict" | "external-deletion" | "external-title" | "unavailable-date";
}

export interface CalendarExchangeView {
  readonly items: readonly CalendarItem[];
  readonly connectedAccount: string | null;
  readonly googleAvailable: boolean;
  readonly reviews: readonly CalendarReview[];
  readonly sharing: boolean;
  readonly sharingImports: boolean;
  readonly lastSyncedAt: string | null;
  readonly revision?: number;
  readonly importPlans?: readonly CalendarImportPlan[];
  /** Includes hidden imported entries for management; items is the visible calendar. */
  readonly editableItems?: readonly CalendarItem[];
}

export interface CalendarImportPreview {
  readonly name: string;
  readonly entries: readonly CalendarFileEntry[];
  readonly notices?: readonly string[];
}

export interface CalendarExchangePort {
  getState(): Promise<CalendarExchangeView>;
  connectGoogle(): Promise<void>;
  setSharing(enabled: boolean): Promise<void>;
  setSharingImports(enabled: boolean): Promise<void>;
  disconnect(): Promise<void>;
  sync(): Promise<void>;
  resolveReview(review: CalendarReview, choice: "local" | "external"): Promise<void>;
  previewImport(): Promise<CalendarImportPreview | null>;
  importFile(preview: CalendarImportPreview): Promise<{ readonly imported: number; readonly duplicates: number }>;
  removeImportBatch(id: string): Promise<void>;
  shareIcs(filename?: string): Promise<void>;
  updateImportPlan(id: string, name: string, visible: boolean, expectedRevision: number): Promise<void>;
  saveSession(value: CalendarSchedule & { readonly metadata?: CalendarMetadata }, expectedRevision: number, id?: string): Promise<void>;
  deleteSession(id: string, expectedRevision: number): Promise<void>;
}

export interface GoogleCalendarAccount {
  readonly id: string;
  readonly label: string;
}

export interface RemoteCalendarEvent {
  readonly id: string;
  readonly etag: string;
  readonly schedule: CalendarSchedule | null;
  readonly unsupported?: boolean;
}

export interface GoogleCalendarPort {
  readonly available: boolean;
  connect(): Promise<GoogleCalendarAccount | null>;
  disconnect(): Promise<void>;
  createCalendar(accountId: string, timeZone: string): Promise<string>;
  getEvents(accountId: string, calendarId: string): Promise<readonly RemoteCalendarEvent[]>;
  insert(accountId: string, calendarId: string, id: string, value: CalendarSchedule): Promise<RemoteCalendarEvent>;
  update(accountId: string, calendarId: string, id: string, etag: string, value: CalendarSchedule): Promise<RemoteCalendarEvent>;
  remove(accountId: string, calendarId: string, id: string, etag: string): Promise<void>;
}

export interface CalendarFilePort {
  pick(): Promise<{ readonly name: string; readonly text: string; readonly format: "ics" | "csv" } | null>;
  shareIcs(text: string, filename?: string): Promise<void>;
}

export class GoogleCalendarAuthorizationError extends Error {}
