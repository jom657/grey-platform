"use client";

// The client's report day on the client page (team or portal) (1-31, empty clears it).
// `focused` (from ?focus=report-day): scrolled into view, highlighted and the field focused.
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays } from "lucide-react";
import { toast } from "sonner";
import { setPortalClientReportDay, setTeamClientReportDay } from "@/actions/client-report-day";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ordinal } from "@/lib/clients/report-day";

/** Saves through the action that matches the host: the portal checks the agency session, the team console the team one. */
export function saveReportDay(scope: "team" | "portal", agencyId: string, clientAccountId: string, value: string) {
  return scope === "portal" ? setPortalClientReportDay(clientAccountId, value) : setTeamClientReportDay(agencyId, clientAccountId, value);
}

export function ReportDayCard({
  agencyId,
  clientAccountId,
  reportDay,
  readOnly,
  focused = false,
  scope = "team",
}: {
  agencyId: string;
  clientAccountId: string;
  reportDay: number | null;
  readOnly: boolean;
  focused?: boolean;
  scope?: "team" | "portal";
}) {
  const router = useRouter();
  const [value, setValue] = useState(reportDay == null ? "" : String(reportDay));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ref = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!focused) return;
    ref.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    input.current?.focus({ preventScroll: true });
  }, [focused]);

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const r = await saveReportDay(scope, agencyId, clientAccountId, value);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      toast.success(r.reportDay == null ? "Report day cleared" : `Report day set to the ${ordinal(r.reportDay)}`);
      router.refresh();
    });
  }

  const dirty = value.trim() !== (reportDay == null ? "" : String(reportDay));

  return (
    <section
      ref={ref}
      id="report-day"
      className={cn(
        "scroll-mt-24 rounded-2xl border bg-card p-5 transition-shadow",
        focused ? "border-primary ring-2 ring-primary/30" : "border-border",
      )}
    >
      <div className="flex items-center gap-2.5">
        <CalendarDays className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h2 className="text-lg font-semibold text-foreground">Report day</h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {reportDay == null
          ? "The monthly report goes out on this day of the month. No day is set yet."
          : `The monthly report goes out on the ${ordinal(reportDay)} of each month. Short months use their last day.`}
      </p>
      <form onSubmit={save} className="mt-4 flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <label htmlFor="report-day-input" className="text-xs font-medium text-muted-foreground">
            Day of the month (1 to 31)
          </label>
          <Input
            ref={input}
            id="report-day-input"
            inputMode="numeric"
            autoComplete="off"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
            disabled={readOnly || pending}
            className="w-28"
            aria-invalid={!!error}
            aria-describedby={error ? "report-day-error" : undefined}
          />
        </div>
        <Button type="submit" size="sm" disabled={readOnly || pending || !dirty} title={readOnly ? "Only admins and managers can change this" : undefined}>
          {pending ? "Saving..." : "Save report day"}
        </Button>
      </form>
      {error && (
        <p id="report-day-error" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
