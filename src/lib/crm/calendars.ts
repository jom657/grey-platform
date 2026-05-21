// HighLevel calendars + appointments lib layer.
//
// Phase 4 surface: list calendars + list appointments inside a window.
// Create / reschedule deferred to a follow-up commit so the read-only
// path lands testable first.
//
// All functions take a `locationId`; the action layer is responsible
// for resolving the right location from project context.

import { crmFetchJson } from "./client";

/** One calendar configured in a sub-account. The Messages-style
 *  picker uses these to filter the appointment list. */
export type Calendar = {
  id: string;
  name: string;
  /** Some calendars are "service menus" rather than individual
   *  bookable calendars — we surface the kind so the UI can label them. */
  calendarType: string | null;
  isActive: boolean;
};

/** One appointment. Shape mirrors what the agenda view wants:
 *  - time window
 *  - who it's with
 *  - which staff member (if assigned)
 *  - status (confirmed / cancelled / no-show / etc.) */
export type Appointment = {
  id: string;
  calendarId: string;
  calendarName: string | null;
  title: string | null;
  contactId: string | null;
  contactName: string | null;
  assignedUserId: string | null;
  startTime: string; // ISO
  endTime: string;   // ISO
  status: string | null;
  appointmentStatus: string | null;
  address: string | null;
  notes: string | null;
};

// ─── Raw response shapes ─────────────────────────────────────────────

type RawCalendar = {
  id: string;
  name?: string;
  calendarType?: string;
  isActive?: boolean;
};

type CalendarsResponse = {
  calendars?: RawCalendar[];
};

type RawEvent = {
  id: string;
  calendarId?: string;
  title?: string;
  contactId?: string;
  /** Some payloads nest contact under `contact`, some flatten. */
  contact?: { id?: string; name?: string };
  assignedUserId?: string;
  startTime?: string;
  endTime?: string;
  /** "confirmed" | "cancelled" | "noshow" | etc. */
  appointmentStatus?: string;
  status?: string;
  address?: string;
  notes?: string;
};

type EventsResponse = {
  events?: RawEvent[];
  appointments?: RawEvent[]; // alternate naming in some responses
};

// ─── Public API ──────────────────────────────────────────────────────

/** Lists every calendar configured for the location. We cache nothing
 *  on the lib side — the action layer can decide whether to memoize. */
export async function listCalendars(locationId: string): Promise<Calendar[]> {
  const url = new URL("/calendars/", "https://services.leadconnectorhq.com");
  url.searchParams.set("locationId", locationId);

  const json = await crmFetchJson<CalendarsResponse>(
    locationId,
    `${url.pathname}${url.search}`
  );

  return (json.calendars ?? []).map((c) => ({
    id: c.id,
    name: c.name ?? "(unnamed calendar)",
    calendarType: c.calendarType ?? null,
    isActive: c.isActive ?? true,
  }));
}

/** Lists appointments across the supplied window. When `calendarId` is
 *  omitted we fetch every calendar's events and concatenate — handy
 *  for an "all upcoming" view. */
export async function listAppointments(args: {
  locationId: string;
  /** ISO timestamp or ms epoch — we pass straight through. */
  startTime: string | number;
  endTime: string | number;
  calendarId?: string;
}): Promise<Appointment[]> {
  // HighLevel's events endpoint takes ms-epoch timestamps. Coerce
  // both ISO strings and numbers to that wire format.
  const startMs = typeof args.startTime === "number"
    ? args.startTime
    : new Date(args.startTime).getTime();
  const endMs = typeof args.endTime === "number"
    ? args.endTime
    : new Date(args.endTime).getTime();

  // When no calendarId is supplied, enumerate the calendars first and
  // fan out. Saves the UI from having to coordinate two requests.
  const calendars =
    args.calendarId == null
      ? await listCalendars(args.locationId)
      : [{ id: args.calendarId, name: null }];

  const all: Appointment[] = [];

  for (const cal of calendars) {
    const url = new URL(
      "/calendars/events",
      "https://services.leadconnectorhq.com"
    );
    url.searchParams.set("locationId", args.locationId);
    url.searchParams.set("calendarId", cal.id);
    url.searchParams.set("startTime", String(startMs));
    url.searchParams.set("endTime", String(endMs));

    try {
      const json = await crmFetchJson<EventsResponse>(
        args.locationId,
        `${url.pathname}${url.search}`
      );
      const events = json.events ?? json.appointments ?? [];
      for (const e of events) {
        all.push({
          id: e.id,
          calendarId: e.calendarId ?? cal.id,
          calendarName: cal.name,
          title: e.title ?? null,
          contactId: e.contactId ?? e.contact?.id ?? null,
          contactName: e.contact?.name ?? null,
          assignedUserId: e.assignedUserId ?? null,
          startTime: e.startTime ?? "",
          endTime: e.endTime ?? "",
          status: e.status ?? null,
          appointmentStatus: e.appointmentStatus ?? null,
          address: e.address ?? null,
          notes: e.notes ?? null,
        });
      }
    } catch {
      // Per-calendar failures shouldn't kill the whole agenda — some
      // service-menu calendars 4xx on this endpoint. Skip + continue.
    }
  }

  // Sort by start ascending so the agenda view renders in order.
  return all.sort(
    (a, b) => Date.parse(a.startTime) - Date.parse(b.startTime)
  );
}
