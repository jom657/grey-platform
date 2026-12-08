// Agencies summary at the top of the Health page: one row per agency with its
// clients, open problems, onboarding progress and four status dots. Problems
// first. The list scrolls inside its own panel; agencies with no clients fold
// into one line at the bottom.
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AgencySummary } from "@/lib/platform-health/view";

function noticeDay(d: Date): string {
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

function Dot({ ok, label, title }: { ok: boolean; label: string; title?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground" title={title}>
      <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", ok ? "bg-good" : "bg-bad")} />
      {label}
      <span className="sr-only">{ok ? ": OK" : ": needs attention"}</span>
    </span>
  );
}

function emailTitle(a: AgencySummary): string {
  if (a.clientEmail === "ON") return "Client email is on";
  if (a.clientEmail === "NOTICE") return `Client email starts ${a.noticeEndsAt ? noticeDay(a.noticeEndsAt) : "soon"}`;
  return `Client email is off${a.clientEmailReason ? `: ${a.clientEmailReason}` : ""}`;
}

function AgencyRow({ a }: { a: AgencySummary }) {
  const pct = a.connectTotal === 0 ? 0 : Math.round((a.connected / a.connectTotal) * 100);
  return (
    <li>
      <Link
        href={`/admin/agencies/${a.id}`}
        prefetch={false}
        className="grid grid-cols-1 gap-x-6 gap-y-2.5 px-4 py-3.5 transition-colors hover:bg-muted/40 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1.3fr)] lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1.2fr)_auto_1rem] lg:items-center"
      >
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-foreground">{a.name}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            <span className="tabular-nums">{a.clients}</span> {a.clients === 1 ? "client" : "clients"}
            {" · "}
            {a.problems === 0 ? (
              <span className="text-good">all good</span>
            ) : (
              <span className="font-medium text-bad">
                <span className="tabular-nums">{a.problems}</span> {a.problems === 1 ? "problem" : "problems"}
              </span>
            )}
          </p>
        </div>
        <div className="min-w-0">
          <span
            role="progressbar"
            aria-label={`${a.name} onboarding`}
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            className="block h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <span className="block h-full rounded-full bg-good" style={{ width: `${pct}%` }} />
          </span>
          <p className="mt-1 text-xs text-muted-foreground">
            <span className="tabular-nums">{a.connected}</span> of <span className="tabular-nums">{a.connectTotal}</span>{" "}
            {a.connectTotal === 1 ? "client" : "clients"} fully connected
          </p>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 sm:col-span-2 lg:col-span-1">
          <Dot ok={a.logins === 0} label="Logins" />
          <Dot ok={a.analytics === 0} label="Analytics" />
          <Dot ok={a.automations === 0} label="Automations" />
          <Dot ok={a.clientEmail !== "OFF"} label="Email" title={emailTitle(a)} />
        </div>
        <ChevronRight aria-hidden className="hidden h-4 w-4 text-muted-foreground lg:block" />
      </Link>
    </li>
  );
}

export function HealthAgencies({ active, empty }: { active: AgencySummary[]; empty: AgencySummary[] }) {
  const total = active.length + empty.length;
  const withProblems = active.filter((a) => a.problems > 0).length;
  return (
    <section aria-labelledby="agencies" className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-3">
        <h2 id="agencies" className="text-base font-semibold text-foreground">
          Agencies <span className="font-normal tabular-nums text-muted-foreground">{total}</span>
        </h2>
        <div className="flex items-baseline gap-4 text-xs">
          <span className={withProblems ? "font-medium text-bad" : "text-muted-foreground"}>
            {withProblems === 0 ? "No agency has problems" : `${withProblems} with problems`}
          </span>
          <Link href="/admin/agencies" className="font-medium text-primary hover:underline">
            Onboarding by agency
          </Link>
        </div>
      </header>
      {/* Its own scroll: a long agency list never stretches the page. */}
      <div className="max-h-[26rem] overflow-y-auto overscroll-contain">
        {total === 0 && <p className="px-4 py-6 text-sm text-muted-foreground">No agencies yet.</p>}
        <ul className="divide-y divide-border">
          {active.map((a) => (
            <AgencyRow key={a.id} a={a} />
          ))}
        </ul>
        {empty.length > 0 && (
          <details className="group border-t border-border">
            <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm text-muted-foreground hover:text-foreground">
              <ChevronRight aria-hidden className="h-4 w-4 transition-transform group-open:rotate-90" />
              <span className="tabular-nums">{empty.length}</span> {empty.length === 1 ? "agency" : "agencies"} with no clients yet
            </summary>
            <ul className="divide-y divide-border border-t border-border">
              {empty.map((a) => (
                <li key={a.id}>
                  <Link
                    href={`/admin/agencies/${a.id}`}
                    prefetch={false}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 pl-10 text-sm hover:bg-muted/40"
                  >
                    <span className="truncate text-foreground">{a.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">Not set up</span>
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </section>
  );
}
