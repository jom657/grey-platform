"use client";

// Booking flow for the project Calendar tab. Three-step modal:
//   1. Pick a calendar (skipped if only one is available)
//   2. Pick a contact (debounced search)
//   3. Pick a free slot in a date window, fill title/notes, submit
//
// Errors surface inline next to whichever step failed — calendar
// listing errors at the top, slot-fetch errors next to the day
// picker, submit errors above the submit button.

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import {
  AlertCircle,
  CalendarPlus,
  Check,
  Loader2,
  Search,
  User,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  createProjectAppointment,
  listProjectCalendars,
  listProjectFreeSlots,
  searchProjectContacts,
} from "@/actions/crm";
import type { Calendar, FreeSlot } from "@/lib/crm/calendars";
import type { ContactSearchResult } from "@/lib/crm/contacts";

type Props = {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Fires after a successful booking so the parent can refetch the
   *  agenda and surface the new event. */
  onBooked: () => void;
};

export function NewAppointmentDialog({
  projectId,
  open,
  onOpenChange,
  onBooked,
}: Props) {
  const [calendars, setCalendars] = useState<Calendar[]>([]);
  const [calendarsLoading, setCalendarsLoading] = useState(false);
  const [calendarsError, setCalendarsError] = useState<string | null>(null);

  const [calendarId, setCalendarId] = useState<string | null>(null);
  const [contact, setContact] = useState<ContactSearchResult | null>(null);
  const [startDate, setStartDate] = useState<string>(() => {
    // Default to tomorrow so the slot search returns a useful set
    // immediately rather than half-empty "rest of today" results.
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d.toISOString().slice(0, 10);
  });
  const [selectedSlot, setSelectedSlot] = useState<FreeSlot | null>(null);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, startSubmit] = useTransition();

  // ── Calendars: load on first open, cache for the modal's lifetime.
  // Loading-flag setState inside the effect is intentional — the user
  // needs to see the spinner immediately on dialog open, before the
  // promise resolves. The "cascading renders" lint rule is a false
  // positive for this standard fetch-on-mount pattern.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open || calendars.length > 0) return;
    setCalendarsLoading(true);
    setCalendarsError(null);
    listProjectCalendars(projectId)
      .then((c) => {
        setCalendars(c);
        // If only one calendar exists, skip the picker entirely.
        if (c.length === 1) setCalendarId(c[0].id);
      })
      .catch((err) =>
        setCalendarsError(err instanceof Error ? err.message : String(err))
      )
      .finally(() => setCalendarsLoading(false));
  }, [open, calendars.length, projectId]);

  // Reset transient state when the modal closes — keeps the next open
  // from showing stale errors / selections. Same false-positive class
  // as above; the resets need to happen synchronously when `open`
  // flips false so the next open paints clean.
  useEffect(() => {
    if (open) return;
    setContact(null);
    setSelectedSlot(null);
    setTitle("");
    setNotes("");
    setSubmitError(null);
  }, [open]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const canSubmit = !!(
    calendarId &&
    contact?.id &&
    selectedSlot &&
    !submitting
  );

  const handleSubmit = () => {
    if (!canSubmit) return;
    setSubmitError(null);
    startSubmit(async () => {
      try {
        await createProjectAppointment({
          projectId,
          calendarId: calendarId!,
          contactId: contact!.id,
          startTime: selectedSlot!.startTime,
          endTime: selectedSlot!.endTime,
          title: title.trim() || undefined,
          notes: notes.trim() || undefined,
        });
        onBooked();
        onOpenChange(false);
      } catch (err) {
        setSubmitError(err instanceof Error ? err.message : String(err));
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarPlus className="h-5 w-5 text-primary" />
            New appointment
          </DialogTitle>
          <DialogDescription>
            Book a slot on a HighLevel calendar for this project&rsquo;s linked
            sub-account.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 py-2">
          {/* Step 1: calendar */}
          <CalendarStep
            calendars={calendars}
            loading={calendarsLoading}
            error={calendarsError}
            value={calendarId}
            onChange={(id) => {
              setCalendarId(id);
              setSelectedSlot(null); // slots are calendar-specific
            }}
          />

          {/* Step 2: contact */}
          {calendarId && (
            <ContactStep
              projectId={projectId}
              value={contact}
              onChange={setContact}
            />
          )}

          {/* Step 3: slot + details */}
          {calendarId && contact && (
            <SlotStep
              projectId={projectId}
              calendarId={calendarId}
              startDate={startDate}
              onStartDateChange={setStartDate}
              selectedSlot={selectedSlot}
              onSelectSlot={setSelectedSlot}
            />
          )}

          {selectedSlot && (
            <div className="space-y-3 border-t pt-4">
              <div>
                <label className="text-[12px] font-medium block mb-1">
                  Title <span className="text-muted-foreground font-normal">(optional)</span>
                </label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={contact?.name ?? "Appointment"}
                  className="w-full rounded-md border border-border/60 bg-background px-2 py-1.5 text-[13px]"
                />
              </div>
              <div>
                <label className="text-[12px] font-medium block mb-1">
                  Internal notes <span className="text-muted-foreground font-normal">(optional)</span>
                </label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Visible to staff in HighLevel"
                  rows={2}
                  className="w-full rounded-md border border-border/60 bg-background px-2 py-1.5 text-[13px] resize-none"
                />
              </div>
            </div>
          )}

          {submitError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-[12px] text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <span>{submitError}</span>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={!canSubmit}>
            {submitting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 mr-2 animate-spin" />
                Booking…
              </>
            ) : (
              <>
                <Check className="h-3.5 w-3.5 mr-2" />
                Book appointment
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Step 1: Calendar picker ─────────────────────────────────────────

function CalendarStep({
  calendars,
  loading,
  error,
  value,
  onChange,
}: {
  calendars: Calendar[];
  loading: boolean;
  error: string | null;
  value: string | null;
  onChange: (id: string) => void;
}) {
  return (
    <div>
      <label className="text-[12px] font-semibold block mb-1.5">
        1. Calendar
      </label>
      {loading && (
        <div className="text-[12px] text-muted-foreground flex items-center gap-2">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Loading calendars…
        </div>
      )}
      {error && (
        <div className="text-[12px] text-rose-500 flex items-start gap-2">
          <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          {error}
        </div>
      )}
      {!loading && !error && calendars.length === 0 && (
        <p className="text-[12px] text-muted-foreground">
          No calendars configured in this sub-account.
        </p>
      )}
      {!loading && !error && calendars.length > 0 && (
        <select
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value)}
          className="w-full rounded-md border border-border/60 bg-background px-2 py-1.5 text-[13px]"
        >
          <option value="">Select a calendar…</option>
          {calendars.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

// ─── Step 2: Contact picker (debounced search) ───────────────────────

function ContactStep({
  projectId,
  value,
  onChange,
}: {
  projectId: string;
  value: ContactSearchResult | null;
  onChange: (c: ContactSearchResult | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ContactSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Debounce: 250ms after the user stops typing, fire the search. We
  // also fire once with an empty query on first focus so the dropdown
  // has something to show.
  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      setSearching(true);
      setError(null);
      searchProjectContacts({ projectId, query, limit: 15 })
        .then((rows) => {
          if (!cancelled) setResults(rows);
        })
        .catch((err) => {
          if (!cancelled) setError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [projectId, query]);

  return (
    <div>
      <label className="text-[12px] font-semibold block mb-1.5">
        2. Contact
      </label>
      {value ? (
        <div className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/30 px-3 py-2">
          <div className="flex items-center gap-2 min-w-0">
            <User className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium truncate">{value.name}</p>
              <p className="text-[11px] text-muted-foreground truncate">
                {value.email ?? value.phone ?? "—"}
              </p>
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={() => onChange(null)}>
            Change
          </Button>
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name, email, or phone…"
              className="w-full rounded-md border border-border/60 bg-background pl-8 pr-2 py-1.5 text-[13px]"
            />
          </div>
          {error && (
            <p className="text-[11px] text-rose-500 flex items-center gap-1">
              <AlertCircle className="h-3 w-3" />
              {error}
            </p>
          )}
          <div className="max-h-[180px] overflow-y-auto rounded-md border border-border/60 divide-y divide-border/60">
            {searching && results.length === 0 && (
              <div className="flex items-center justify-center py-6 text-[12px] text-muted-foreground gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Searching…
              </div>
            )}
            {!searching && results.length === 0 && (
              <p className="px-3 py-4 text-[12px] text-muted-foreground text-center">
                No matches
              </p>
            )}
            {results.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => onChange(r)}
                className="w-full text-left px-3 py-2 hover:bg-muted/40 transition-colors"
              >
                <p className="text-[13px] font-medium truncate">{r.name}</p>
                <p className="text-[11px] text-muted-foreground truncate">
                  {r.email ?? r.phone ?? "—"}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Step 3: Slot picker ────────────────────────────────────────────

function SlotStep({
  projectId,
  calendarId,
  startDate,
  onStartDateChange,
  selectedSlot,
  onSelectSlot,
}: {
  projectId: string;
  calendarId: string;
  startDate: string;
  onStartDateChange: (date: string) => void;
  selectedSlot: FreeSlot | null;
  onSelectSlot: (s: FreeSlot) => void;
}) {
  const [slots, setSlots] = useState<FreeSlot[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Window: chosen start date through +7 days. Long enough that most
  // calendars have something bookable; short enough that the picker
  // doesn't drown the user in slots.
  const range = useMemo(() => {
    const start = new Date(`${startDate}T00:00:00`);
    const end = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);
    return {
      startISO: start.toISOString(),
      endISO: end.toISOString(),
    };
  }, [startDate]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await listProjectFreeSlots({
        projectId,
        calendarId,
        startDate: range.startISO,
        endDate: range.endISO,
      });
      setSlots(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [projectId, calendarId, range.startISO, range.endISO]);

  useEffect(() => {
    load();
  }, [load]);

  // Group slots by local day for a compact display.
  const grouped = useMemo(() => {
    const map = new Map<string, FreeSlot[]>();
    for (const s of slots) {
      const key = new Date(s.startTime).toDateString();
      const list = map.get(key) ?? [];
      list.push(s);
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [slots]);

  return (
    <div>
      <label className="text-[12px] font-semibold block mb-1.5">
        3. Pick a slot
      </label>
      <div className="flex items-center gap-2 mb-2">
        <input
          type="date"
          value={startDate}
          onChange={(e) => onStartDateChange(e.target.value)}
          className="rounded-md border border-border/60 bg-background px-2 py-1 text-[12px]"
        />
        <span className="text-[11px] text-muted-foreground">
          + 7 days
        </span>
      </div>

      {loading && (
        <div className="flex items-center justify-center py-8 text-[12px] text-muted-foreground gap-2">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Loading free slots…
        </div>
      )}
      {error && (
        <p className="text-[12px] text-rose-500 flex items-start gap-2">
          <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          {error}
        </p>
      )}
      {!loading && !error && grouped.length === 0 && (
        <p className="text-[12px] text-muted-foreground text-center py-6">
          No free slots in this window. Try a different start date.
        </p>
      )}

      <div className="space-y-3 max-h-[260px] overflow-y-auto">
        {grouped.map(([day, daySlots]) => (
          <div key={day}>
            <p className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-muted-foreground mb-1.5">
              {new Date(day).toLocaleDateString(undefined, {
                weekday: "short",
                month: "short",
                day: "numeric",
              })}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {daySlots.map((s) => {
                const isSelected = selectedSlot?.startTime === s.startTime;
                return (
                  <button
                    key={s.startTime}
                    type="button"
                    onClick={() => onSelectSlot(s)}
                    className={cn(
                      "px-2.5 py-1 rounded-md text-[12px] font-medium border transition-colors tabular-nums",
                      isSelected
                        ? "bg-primary text-slate-900 border-primary"
                        : "bg-background border-border/60 hover:bg-muted/40"
                    )}
                  >
                    {new Date(s.startTime).toLocaleTimeString(undefined, {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
