// "Setup to finish" on the Health page (redesign 2026-12-09): one row per agency
// that still has setup left, least set up first. Progress counts accounts
// (clients x required accounts), so it moves as each one is linked, and the
// row says the next steps in words: client email first, then the account most
// clients are missing. Fully set up agencies and agencies with no clients fold
// into one line each. Scrolls inside its panel.
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { emailNote, type AgencySetup } from "@/lib/platform-health/view";

function Progress({ a }: { a: AgencySetup }) {
  const pct = a.needed === 0 ? 0 : Math.round((a.linked / a.needed) * 100);
  return (
    <div className="min-w-0">
      <span
        role="progressbar"
        aria-label={`${a.name} accounts linked`}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        className="block h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <span className="block h-full rounded-full bg-good" style={{ width: `${pct}%` }} />
      </span>
      <p className="mt-1 text-xs text-muted-foreground">
        <span className="tabular-nums">{a.linked}</span> of <span className="tabular-nums">{a.needed}</span> client accounts linked
      </p>
    </div>
  );
}

function AgencyRow({ a }: { a: AgencySetup }) {
  const note = emailNote(a);
  return (
    <li>
      <Link
        href={`/admin/agencies/${a.id}`}
        prefetch={false}
        className="grid grid-cols-1 gap-x-6 gap-y-2.5 px-4 py-3.5 transition-colors hover:bg-muted/40 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,1.4fr)_1rem] sm:items-start"
      >
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-foreground">{a.name}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            <span className="tabular-nums">{a.clients}</span> {a.clients === 1 ? "client" : "clients"}
            {a.problems > 0 && (
              <>
                {", "}
                <span className="font-medium text-bad">
                  <span className="tabular-nums">{a.problems}</span> broken
                </span>
              </>
            )}
          </p>
        </div>
        <Progress a={a} />
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">Next</p>
          <ul className="mt-0.5 space-y-0.5">
            {a.steps.map((s) => (
              <li key={s.text} className="text-sm text-foreground">
                {s.text}
              </li>
            ))}
          </ul>
          {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
        </div>
        <ChevronRight aria-hidden className="hidden h-4 w-4 self-center text-muted-foreground sm:block" />
      </Link>
    </li>
  );
}

/** A folded list of agencies with nothing left to do here. `label` is [one, many]. */
function Folded({ label, rows, note }: { label: [string, string]; rows: AgencySetup[]; note: (a: AgencySetup) => string }) {
  if (rows.length === 0) return null;
  return (
    <details className="group border-t border-border">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm text-muted-foreground hover:text-foreground">
        <ChevronRight aria-hidden className="h-4 w-4 transition-transform group-open:rotate-90" />
        <span className="tabular-nums">{rows.length}</span> {rows.length === 1 ? label[0] : label[1]}
      </summary>
      <ul className="divide-y divide-border border-t border-border">
        {rows.map((a) => (
          <li key={a.id}>
            <Link
              href={`/admin/agencies/${a.id}`}
              prefetch={false}
              className="flex items-center justify-between gap-3 px-4 py-2.5 pl-10 text-sm hover:bg-muted/40"
            >
              <span className="truncate text-foreground">{a.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{note(a)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function HealthSetup({ todo, done, empty }: { todo: AgencySetup[]; done: AgencySetup[]; empty: AgencySetup[] }) {
  const total = todo.length + done.length + empty.length;
  return (
    <section aria-labelledby="setup" className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-3">
        <div>
          <h2 id="setup" className="text-base font-semibold text-foreground">
            Setup to finish {todo.length > 0 && <span className="font-normal tabular-nums text-muted-foreground">{todo.length}</span>}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Client accounts to link and client email to turn on, per agency.</p>
        </div>
        <Link href="/admin/agencies" className="text-xs font-medium text-primary hover:underline">
          Per-client checklist
        </Link>
      </header>
      {/* Its own scroll: a long agency list never stretches the page. */}
      <div className="max-h-[30rem] overflow-y-auto overscroll-contain">
        {total === 0 && <p className="px-4 py-6 text-sm text-muted-foreground">No agencies yet.</p>}
        {total > 0 && todo.length === 0 && (
          <p className="px-4 py-6 text-sm text-foreground">Every agency with clients is fully set up.</p>
        )}
        <ul className="divide-y divide-border">
          {todo.map((a) => (
            <AgencyRow key={a.id} a={a} />
          ))}
        </ul>
        <Folded label={["agency fully set up", "agencies fully set up"]} rows={done} note={(a) => `${a.clients} ${a.clients === 1 ? "client" : "clients"}`} />
        <Folded label={["agency with no clients yet", "agencies with no clients yet"]} rows={empty} note={() => "Not set up"} />
      </div>
    </section>
  );
}
