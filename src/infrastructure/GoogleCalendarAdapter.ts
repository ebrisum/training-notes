import { Platform } from "react-native";
import { RevisionConflictError } from "../contracts";
import type { CalendarSchedule, CalendarTime, GoogleCalendarPort, RemoteCalendarEvent } from "../contracts/calendarExchange";
import { GoogleCalendarAuthorizationError } from "../contracts/calendarExchange";
import { nextCalendarDate, validateCalendarSchedule } from "../domain/calendarExchange";

const scope = "https://www.googleapis.com/auth/calendar.app.created";
const api = "https://www.googleapis.com/calendar/v3";
const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_CALENDAR_IOS_CLIENT_ID;

interface GoogleEvent {
  id?: string;
  etag?: string;
  status?: string;
  summary?: string;
  recurrence?: string[];
  recurringEventId?: string;
  start?: { date?: string; dateTime?: string; timeZone?: string };
  end?: { date?: string; dateTime?: string; timeZone?: string };
}

function encodeTime(time: CalendarTime) {
  return time.kind === "day" ? { start: { date: time.date }, end: { date: nextCalendarDate(time.date) } } : {
    start: { dateTime: time.start, timeZone: time.timeZone }, end: { dateTime: time.end, timeZone: time.timeZone },
  };
}

function readEvent(event: GoogleEvent, fallbackZone: string): RemoteCalendarEvent {
  if (typeof event.id !== "string" || !event.id) throw new Error("Google returned an event without an ID.");
  const identity = { id: event.id, etag: typeof event.etag === "string" ? event.etag : "" };
  if (event.status === "cancelled") return { ...identity, schedule: null };
  try {
    if (!identity.etag || typeof event.summary !== "string" || event.recurrence || event.recurringEventId) throw new Error();
    const day = event.start?.date;
    const time: CalendarTime = day && event.end?.date === nextCalendarDate(day)
      ? { kind: "day", date: day }
      : { kind: "timed", start: new Date(event.start?.dateTime ?? "").toISOString(),
        end: new Date(event.end?.dateTime ?? "").toISOString(), timeZone: event.start?.timeZone ?? fallbackZone };
    const schedule = { title: event.summary, time };
    validateCalendarSchedule(schedule);
    return { ...identity, schedule };
  } catch {
    return { ...identity, schedule: null, unsupported: true };
  }
}

export class GoogleCalendarAdapter implements GoogleCalendarPort {
  readonly available = Platform.OS === "android" ||
    (Platform.OS === "ios" && !!iosClientId?.endsWith(".apps.googleusercontent.com"));

  constructor(private readonly timeZone: string) {}

  async connect() {
    try {
      const native = await this.native();
      if (Platform.OS === "android") await native.GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      const result = await native.GoogleSignin.signIn();
      if (!native.isSuccessResponse(result)) return null;
      const signedIn = result.data;
      if (!signedIn.scopes.includes(scope)) {
        const permission = await native.GoogleSignin.addScopes({ scopes: [scope] });
        if (!permission || !native.isSuccessResponse(permission) || permission.data.user.id !== signedIn.user.id ||
            !permission.data.scopes.includes(scope)) {
          throw new GoogleCalendarAuthorizationError("Google Calendar permission was not granted. Choose the Calendar permission when Google asks for access.");
        }
      }
      return { id: signedIn.user.id, label: signedIn.user.email };
    } catch (error) {
      if (Platform.OS === "android" && (error as { code?: string } | null)?.code === "10") {
        throw new Error("Google sign-in needs an Android OAuth client for app.trainingnotes.foundation and this build’s signing SHA-1. Open Google OAuth setup to register them.");
      }
      throw error;
    }
  }

  async disconnect() {
    const { GoogleSignin } = await this.native();
    await GoogleSignin.signOut();
  }

  async createCalendar(accountId: string, timeZone: string): Promise<string> {
    const response = await this.request(accountId, "/calendars", {
      method: "POST", body: JSON.stringify({ summary: "Training Notes", timeZone }),
    });
    const calendar = await response.json() as { id?: string };
    if (typeof calendar.id !== "string" || !calendar.id || calendar.id === "primary")
      throw new Error("Google did not return a dedicated calendar.");
    return calendar.id;
  }

  async getEvents(accountId: string, calendarId: string): Promise<readonly RemoteCalendarEvent[]> {
    const events: RemoteCalendarEvent[] = [];
    let pageToken: string | undefined;
    let pages = 0;
    do {
      const query = new URLSearchParams({ maxResults: "250", showDeleted: "true",
        fields: "nextPageToken,items(id,etag,status,summary,start,end,recurrence,recurringEventId)" });
      if (pageToken) query.set("pageToken", pageToken);
      const response = await this.request(accountId, `${this.eventsPath(calendarId)}?${query}`);
      const page = await response.json() as { items?: GoogleEvent[]; nextPageToken?: string };
      events.push(...(page.items ?? []).map((event) => readEvent(event, this.timeZone)));
      if (++pages > 25 || events.length > 5_000 || (page.nextPageToken && page.nextPageToken === pageToken))
        throw new Error("The dedicated Google calendar is too large to sync safely.");
      pageToken = page.nextPageToken;
    } while (pageToken);
    return events;
  }

  async insert(accountId: string, calendarId: string, id: string, value: CalendarSchedule): Promise<RemoteCalendarEvent> {
    const response = await this.request(accountId, this.eventsPath(calendarId), {
      method: "POST", body: JSON.stringify({ id, summary: value.title, ...encodeTime(value.time) }),
    });
    return readEvent(await response.json() as GoogleEvent, this.timeZone);
  }

  async update(accountId: string, calendarId: string, id: string, etag: string, value: CalendarSchedule): Promise<RemoteCalendarEvent> {
    if (!etag) throw new Error("Refresh the calendar to review the latest event version.");
    const response = await this.request(accountId, `${this.eventsPath(calendarId)}/${encodeURIComponent(id)}`, {
      method: "PATCH", headers: { "If-Match": etag }, body: JSON.stringify({ summary: value.title, ...encodeTime(value.time) }),
    });
    return readEvent(await response.json() as GoogleEvent, this.timeZone);
  }

  async remove(accountId: string, calendarId: string, id: string, etag: string): Promise<void> {
    if (!etag) throw new Error("Refresh the calendar to review the latest event version.");
    await this.request(accountId, `${this.eventsPath(calendarId)}/${encodeURIComponent(id)}`, {
      method: "DELETE", headers: { "If-Match": etag },
    });
  }

  private eventsPath(id: string): string {
    if (!id || id === "primary") throw new Error("Only the dedicated Training Notes calendar can be used.");
    return `/calendars/${encodeURIComponent(id)}/events`;
  }

  private async native() {
    if (!this.available) throw new Error("This build has no Google Calendar OAuth configuration.");
    const native = await import("@react-native-google-signin/google-signin");
    native.GoogleSignin.configure({ scopes: [scope], ...(iosClientId ? { iosClientId } : {}) });
    return native;
  }

  private async request(accountId: string, path: string, init?: RequestInit): Promise<Response> {
    const native = await this.native();
    const result = native.GoogleSignin.getCurrentUser() ?? (await native.GoogleSignin.signInSilently()).data;
    if (result?.user.id !== accountId) throw new GoogleCalendarAuthorizationError("Reconnect the Google account linked to this calendar.");
    const { accessToken } = await native.GoogleSignin.getTokens();
    const headers = new Headers(init?.headers);
    headers.set("Authorization", `Bearer ${accessToken}`);
    if (init?.body) headers.set("Content-Type", "application/json");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    let response: Response;
    try {
      response = await fetch(api + path, { ...init, headers, signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }
    if (response.status === 409 || response.status === 412)
      throw new RevisionConflictError("Google changed this event. Sync again to review its current version.");
    if (response.status === 401) throw new GoogleCalendarAuthorizationError("Google Calendar authorization expired. Reconnect to continue.");
    if (!response.ok) throw new Error(`Google Calendar returned ${response.status}. Check your connection and calendar access.`);
    return response;
  }
}
