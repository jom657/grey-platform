// HighLevel calendars + appointments lib layer.
//
// Phase 4 surface: list calendars + list appointments inside a window.
// Phase 4b: createAppointment + listFreeSlots for the "Book a slot"
// flow on the project Calendar tab.
//
// All functions take a `locationId`; the action layer is responsible
// for resolving the right location from project context.

import { crmFetchJson } from "./client";
import { assertOutboundAllowed } from "@/lib/platform/outbound";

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

// ─── Free slots + appointment creation (Phase 4b) ───────────────────

/** A free-slot suggestion as returned by GHL. We normalize to ISO
 *  strings so the UI can format them with the user's locale. */
export type FreeSlot = {
  /** ISO start time. */
  startTime: string;
  /** ISO end time. Computed by HighLevel based on the calendar's
   *  configured slot duration. */
  endTime: string;
};

type FreeSlotsResponse = {
  /** GHL groups slots by date. Both shapes have been observed. */
  slots?: Record<string, FreeSlot[]>;
  // Some payloads flatten to a top-level array of timestamps.
  _dates_?: Record<string, { slots?: string[] }>;
};

/** Returns bookable slots for a calendar within a window. The shape
 *  HighLevel returns varies — we normalize to a flat ordered array of
 *  `{ startTime, endTime }`. */
export async function listFreeSlots(args: {
  locationId: string;
  calendarId: string;
  /** ISO or ms epoch. */
  startDate: string | number;
  endDate: string | number;
  /** Optional timezone override (IANA name). Defaults to the calendar's
   *  configured timezone server-side. */
  timezone?: string;
}): Promise<FreeSlot[]> {
  const startMs =
    typeof args.startDate === "number"
      ? args.startDate
      : new Date(args.startDate).getTime();
  const endMs =
    typeof args.endDate === "number"
      ? args.endDate
      : new Date(args.endDate).getTime();

  const url = new URL(
    `/calendars/${args.calendarId}/free-slots`,
    "https://services.leadconnectorhq.com"
  );
  url.searchParams.set("startDate", String(startMs));
  url.searchParams.set("endDate", String(endMs));
  if (args.timezone) url.searchParams.set("timezone", args.timezone);

  const json = await crmFetchJson<FreeSlotsResponse>(
    args.locationId,
    `${url.pathname}${url.search}`
  );

  // Modern API shape: { slots: { "2026-05-22": [{ startTime, endTime }] } }
  if (json.slots) {
    const flat: FreeSlot[] = [];
    for (const day of Object.keys(json.slots).sort()) {
      for (const slot of json.slots[day]) {
        flat.push(slot);
      }
    }
    return flat;
  }

  // Legacy shape: { _dates_: { "2026-05-22": { slots: ["2026-05-22T13:00:00Z", ...] } } }
  // We synthesize a 30-minute endTime since the legacy shape doesn't
  // include one — close enough to be useful, the actual booking will
  // round to whatever the calendar's configured duration is.
  if (json._dates_) {
    const flat: FreeSlot[] = [];
    for (const day of Object.keys(json._dates_).sort()) {
      const slots = json._dates_[day]?.slots ?? [];
      for (const startTime of slots) {
        const endTime = new Date(
          new Date(startTime).getTime() + 30 * 60 * 1000
        ).toISOString();
        flat.push({ startTime, endTime });
      }
    }
    return flat;
  }

  return [];
}

/** Input to createAppointment. Mirrors the subset of fields the UI
 *  collects in the booking modal — extend here if you need more. */
export type CreateAppointmentInput = {
  locationId: string;
  calendarId: string;
  contactId: string;
  /** ISO timestamps. */
  startTime: string;
  endTime: string;
  /** Optional human title. HighLevel falls back to the contact name. */
  title?: string;
  /** Optional internal notes — visible to staff in the GHL UI. */
  notes?: string;
  /** GHL's assignedUserId — staff member booked against. */
  assignedUserId?: string;
  /** "confirmed" | "new" — defaults to "new" so the calendar sends
   *  the standard booking confirmation if configured. */
  appointmentStatus?: "new" | "confirmed";
};

/** Creates a new appointment on a calendar. Returns the new appointment
 *  id so the UI can either link to it or just close the dialog. */
export async function createAppointment(
  args: CreateAppointmentInput
): Promise<{ id: string }> {
  assertOutboundAllowed("crm", args.contactId);
  const payload: Record<string, unknown> = {
    locationId: args.locationId,
    calendarId: args.calendarId,
    contactId: args.contactId,
    startTime: args.startTime,
    endTime: args.endTime,
    appointmentStatus: args.appointmentStatus ?? "new",
  };
  if (args.title) payload.title = args.title;
  if (args.notes) payload.notes = args.notes;
  if (args.assignedUserId) payload.assignedUserId = args.assignedUserId;

  const json = await crmFetchJson<{ id?: string; appointment?: { id?: string } }>(
    args.locationId,
    "/calendars/events/appointments",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );

  return { id: json.id ?? json.appointment?.id ?? "" };
}
