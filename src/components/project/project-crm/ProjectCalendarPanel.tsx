"use client";

// Calendar sub-tab: agenda view of upcoming HighLevel appointments.
//
// Read-only first pass — the user-flow is "see what's booked for this
// client this week" rather than "schedule a new one from MagnetOS".
// Create/reschedule is deferred to a follow-up commit so the read path
// ships testable.
//
// Layout: a window selector at the top + a date-grouped list. Sticky
// date dividers keep context as the user scrolls through a long agenda.

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Calendar as CalendarIcon,
  Clock,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  User,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { listProjectAppointments, listProjectCalendars } from "@/actions/crm";
import type { Appointment, Calendar } from "@/lib/crm/calendars";
import { NewAppointmentDialog } from "./NewAppointmentDialog";

type WindowChoice = "7d" | "30d" | "90d";

export function ProjectCalendarPanel({ projectId }: { projectId: string }) {
  const [windowChoice, setWindowChoice] = useState<WindowChoice>("30d");
  const [calendarId, setCalendarId] = useState<string | "all">("all");
  const [calendars, setCalendars] = useState<Calendar[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newDialogOpen, setNewDialogOpen] = useState(false);

  /** Days of forward-looking window per choice. We always start at
   *  "today 00:00" so the day's earlier-but-still-upcoming bookings
   *  surface. */
  const range = useMemo(() => {
    const days = windowChoice === "7d" ? 7 : windowChoice === "30d" ? 30 : 90;
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start.getTime() + days * 24 * 60 * 60 * 1000);
    return {
      startISO: start.toISOString(),
      endISO: end.toISOString(),
      days,
    };
  }, [windowChoice]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Calendars are cheap to refetch but we only do it on first
      // mount + manual refresh — they don't change often during a
      // session.
      const calendarsPromise =
        calendars.length === 0 ? listProjectCalendars(projectId) : Promise.resolve(calendars);

      const [cals, appts] = await Promise.all([
        calendarsPromise,
        listProjectAppointments({
          projectId,
          startTime: range.startISO,
          endTime: range.endISO,
          calendarId: calendarId === "all" ? undefined : calendarId,
        }),
      ]);

      setCalendars(cals);
      setAppointments(appts);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
    // calendars omitted from deps on purpose — including it would force
    // a second-render fetch right after first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, range.startISO, range.endISO, calendarId]);

  useEffect(() => {
    load();
  }, [load]);

  // Group by local-day so the agenda renders with date dividers. Map
  // preserves insertion order which matches our sorted input.
  const grouped = useMemo(() => {
    const map = new Map<string, Appointment[]>();
    for (const a of appointments) {
      const dayKey = a.startTime
        ? new Date(a.startTime).toDateString()
        : "(no start time)";
      const list = map.get(dayKey) ?? [];
      list.push(a);
      map.set(dayKey, list);
    }
    return Array.from(map.entries());
  }, [appointments]);

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Header / filters */}
      <div className="border-b px-4 py-2.5 flex items-center gap-3 flex-wrap">
        <div className="inline-flex items-center rounded-md border border-border/60 p-0.5 bg-card/60">
          {(["7d", "30d", "90d"] as WindowChoice[]).map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => setWindowChoice(w)}
              className={cn(
                "px-2.5 py-1 text-[12px] font-medium rounded-[5px] transition-colors",
                windowChoice === w
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {w === "7d" ? "Next 7 days" : w === "30d" ? "Next 30 days" : "Next 90 days"}
            </button>
          ))}
        </div>

        {calendars.length > 0 && (
          <select
            value={calendarId}
            onChange={(e) => setCalendarId(e.target.value)}
            className="rounded-md border border-border/60 bg-background px-2 py-1 text-[12px]"
          >
            <option value="all">All calendars ({calendars.length})</option>
            {calendars.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}

        <div className="ml-auto flex items-center gap-3">
          <span className="text-[11px] text-muted-foreground">
            {appointments.length} appointment{appointments.length === 1 ? "" : "s"}
          </span>
          <Button
            variant="default"
            size="sm"
            onClick={() => setNewDialogOpen(true)}
            className="h-7 gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" />
            New appointment
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={load}
            disabled={loading}
            className="h-7 px-2"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          </Button>
        </div>
      </div>

      {/* Booking dialog — controlled by state above. Lazily renders;
          no calendar/contact/slot data fetched until open=true. */}
      <NewAppointmentDialog
        projectId={projectId}
        open={newDialogOpen}
        onOpenChange={setNewDialogOpen}
        onBooked={() => {
          // Refetch the agenda so the new appointment surfaces
          // immediately. The user may need to jump to a different
          // window if their booking is outside the current one — we
          // leave that to them.
          load();
        }}
      />

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4 min-h-0">
        {loading && appointments.length === 0 && (
          <div className="flex items-center justify-center py-16 text-muted-foreground gap-2 text-sm">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading appointments…
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-[12px] text-rose-700 dark:text-rose-300 flex items-start gap-2">
            <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {!loading && !error && grouped.length === 0 && (
          <div className="text-center py-16">
            <div className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/12 ring-1 ring-inset ring-primary/25 text-primary">
              <CalendarIcon className="h-5 w-5" />
            </div>
            <p className="mt-3 text-[14px] font-semibold">No upcoming appointments</p>
            <p className="mt-1 text-[12px] text-muted-foreground">
              Nothing booked in the next {range.days} days{" "}
              {calendarId !== "all" && "for the selected calendar"}.
            </p>
          </div>
        )}

        <div className="space-y-5">
          {grouped.map(([day, appts]) => (
            <DayGroup key={day} day={day} appointments={appts} />
          ))}
        </div>
      </div>
    </div>
  );
}

function DayGroup({
  day,
  appointments,
}: {
  day: string;
  appointments: Appointment[];
}) {
  const date = new Date(day);
  const label = isToday(date)
    ? "Today"
    : isTomorrow(date)
      ? "Tomorrow"
      : date.toLocaleDateString(undefined, {
          weekday: "long",
          month: "short",
          day: "numeric",
        });

  return (
    <div>
      <div className="sticky top-0 z-10 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/70 py-1.5 mb-2 border-b border-border/40">
        <h4 className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
          {label}
          <span className="ml-2 normal-case font-normal tracking-normal">
            {appointments.length} appt{appointments.length === 1 ? "" : "s"}
          </span>
        </h4>
      </div>
      <div className="space-y-2">
        {appointments.map((a) => (
          <AppointmentCard key={a.id} appointment={a} />
        ))}
      </div>
    </div>
  );
}

function AppointmentCard({ appointment }: { appointment: Appointment }) {
  const status = appointment.appointmentStatus ?? appointment.status ?? null;
  const statusClass = statusBadgeClass(status);

  return (
    <div className="rounded-lg border border-border/60 bg-card/60 p-3 hover:bg-card transition-colors">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-semibold">
            {appointment.title || appointment.contactName || "(untitled appointment)"}
          </p>
          <div className="mt-1 flex items-center gap-3 flex-wrap text-[11.5px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3" />
              {fmtTimeRange(appointment.startTime, appointment.endTime)}
            </span>
            {appointment.contactName && (
              <span className="inline-flex items-center gap-1">
                <User className="h-3 w-3" />
                {appointment.contactName}
              </span>
            )}
            {appointment.address && (
              <span className="inline-flex items-center gap-1 truncate max-w-[260px]">
                <MapPin className="h-3 w-3 shrink-0" />
                <span className="truncate">{appointment.address}</span>
              </span>
            )}
            {appointment.calendarName && (
              <span className="inline-flex items-center gap-1">
                <CalendarIcon className="h-3 w-3" />
                {appointment.calendarName}
              </span>
            )}
          </div>
          {appointment.notes && (
            <p className="mt-2 text-[12px] text-muted-foreground line-clamp-2">
              {appointment.notes}
            </p>
          )}
        </div>
        {status && (
          <span
            className={cn(
              "inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium ring-1 ring-inset whitespace-nowrap",
              statusClass
            )}
          >
            {status}
          </span>
        )}
      </div>
    </div>
  );
}

// ─── Helpers ─────────────────────────────────────────────────────────

function isToday(d: Date): boolean {
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

function isTomorrow(d: Date): boolean {
  const t = new Date();
  t.setDate(t.getDate() + 1);
  return (
    d.getFullYear() === t.getFullYear() &&
    d.getMonth() === t.getMonth() &&
    d.getDate() === t.getDate()
  );
}

function fmtTimeRange(startIso: string, endIso: string): string {
  if (!startIso) return "—";
  const s = new Date(startIso);
  const startStr = s.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  if (!endIso) return startStr;
  const e = new Date(endIso);
  const endStr = e.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  return `${startStr} – ${endStr}`;
}

/** Map HighLevel's appointmentStatus strings onto our semantic badge
 *  palette. Unrecognized statuses get a neutral chip. */
function statusBadgeClass(status: string | null): string {
  if (!status) return "bg-muted text-muted-foreground ring-border/60";
  const s = status.toLowerCase();
  if (s.includes("confirm")) return "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25";
  if (s.includes("cancel")) return "bg-rose-500/12 text-rose-500 ring-rose-500/25";
  if (s.includes("noshow") || s.includes("no-show") || s.includes("no_show"))
    return "bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-amber-500/25";
  if (s.includes("show")) return "bg-sky-500/12 text-sky-500 ring-sky-500/25";
  return "bg-muted text-muted-foreground ring-border/60";
}
