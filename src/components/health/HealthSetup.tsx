"use client";

// "Setup to finish" on the Health page (redesign 2026-12-11, Jom): one row per
// agency with something left, least set up first. Collapsed, a row shows the
// agency's own setup (5 pips, own logins only), its clients as nothing / some /
// all five linked, and up to three next steps; it comes from the page's
// batched queries only. Opening a row loads its details once (agency steps with
// a chip each, and a client grid capped at 10) through loadSetupDetails;
// Expand all loads every agency's details in one request. Fully set up
// agencies and agencies with no clients fold into one line each. Scrolls
// inside its panel.
import { useState, useTransition } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { loadSetupDetails } from "@/actions/health-setup";
import {
  MAX_SQUARES,
  agencyStepChip,
  emailNote,
  unlinkedText,
  type AgencySetup,
  type AgencyStep,
  type ClientMix,
  type SetupCellState,
  type SetupDetails,
  type SetupGridColumn,
} from "@/lib/platform-health/view";
import { cn } from "@/lib/utils";

const MIX_CLASS = { none: "bg-bad", some: "bg-warn", all: "bg-good" } as const;
const MIX_LABEL = { none: "nothing linked", some: "some linked", all: "all five linked" } as const;

const COLUMN_LABEL: Record<SetupGridColumn, string> = {
  GOOGLE_GBP: "GBP",
  GOOGLE_GSC: "GSC",
  GOOGLE_GA: "GA",
  WEBSITE: "Site",
  DRIVE: "Drive",
  GOOGLE_ADS: "Ads",
  LSA: "LSA",
};

// Same states and words as the Agencies page grid (AgencyOnboarding), in semantic colours.
const CELL: Record<SetupCellState, { text: string; mark: string; cls: string }> = {
  CONNECTED: { text: "Linked", mark: "✓", cls: "text-good" },
  MISSING: { text: "Not linked", mark: "–", cls: "text-muted-foreground" },
  BROKEN: { text: "Broken", mark: "!", cls: "font-semibold text-bad" },
  NOT_USED: { text: "Not used", mark: "○", cls: "text-muted-foreground/70" },
  NOT_APPLICABLE: { text: "n/a", mark: "", cls: "text-muted-foreground/50" },
};

const CHIP: Record<AgencyStep["state"], string> = {
  OWN: "bg-good/12 text-good",
  PLATFORM: "bg-muted text-muted-foreground",
  BROKEN: "bg-bad/12 text-bad",
  NO_REPLY_TO: "bg-warn/15 text-warn",
  NOT_YET: "bg-warn/15 text-warn",
};

function Pips({ steps }: { steps: AgencyStep[] }) {
  return (
    <span aria-hidden className="flex gap-1">
      {steps.map((s) => (
        <span
          key={s.key}
          className={cn(
            "h-1.5 w-5 rounded-full",
            s.done ? "bg-good" : s.state === "BROKEN" ? "bg-bad" : "bg-muted-foreground/25",
          )}
        />
      ))}
    </span>
  );
}

function AgencyColumn({ a }: { a: AgencySetup }) {
  if (a.agencySteps.length === 0) return <div />;
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium text-muted-foreground sm:hidden">Agency</p>
      <Pips steps={a.agencySteps} />
      <p className="mt-1 text-xs text-muted-foreground">
        <span className="tabular-nums">{a.agencyDone}</span> of <span className="tabular-nums">{a.agencySteps.length}</span> setup steps done
      </p>
    </div>
  );
}

function ClientSquares({ mix, total, name }: { mix: ClientMix; total: number; name: string }) {
  const label = `${name} clients: ${mix.none} ${MIX_LABEL.none}, ${mix.some} ${MIX_LABEL.some}, ${mix.all} ${MIX_LABEL.all}`;
  const order = ["none", "some", "all"] as const;
  if (total > MAX_SQUARES) {
    return (
      <span role="img" aria-label={label} className="flex h-2.5 w-full max-w-48 overflow-hidden rounded-full bg-muted">
        {order.map((k) =>
          mix[k] > 0 ? <span key={k} className={MIX_CLASS[k]} style={{ width: `${(mix[k] / total) * 100}%` }} /> : null,
        )}
      </span>
    );
  }
  return (
    <span role="img" aria-label={label} className="flex max-w-56 flex-wrap gap-[3px]">
      {order.flatMap((k) => Array.from({ length: mix[k] }, (_, i) => <span key={`${k}${i}`} className={cn("h-2.5 w-2.5 rounded-[2px]", MIX_CLASS[k])} />))}
    </span>
  );
}

function ClientsColumn({ a }: { a: AgencySetup }) {
  const line = unlinkedText(a.unlinked, a.clients);
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium text-muted-foreground sm:hidden">Clients</p>
      <ClientSquares mix={a.mix} total={a.clients} name={a.name} />
      <p className={cn("mt-1 text-xs", line.bad ? "font-medium text-bad" : "text-muted-foreground")}>{line.text}</p>
    </div>
  );
}

function Details({ a, details, error }: { a: AgencySetup; details: SetupDetails | undefined; error: string | null }) {
  return (
    <div className="grid gap-5 border-t border-border/60 bg-muted/20 px-4 py-4 sm:pl-10 lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)]">
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">Agency setup</p>
        <ul className="mt-2 space-y-1.5">
          {a.agencySteps.map((s) => (
            <li key={s.key} className="flex items-center justify-between gap-3 text-sm">
              <span className="truncate text-foreground">{s.label}</span>
              <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", CHIP[s.state])}>{agencyStepChip(s)}</span>
            </li>
          ))}
        </ul>
        <Link
          href={`/admin/agencies/${a.id}?view=accounts#connected-accounts`}
          prefetch={false}
          className="mt-3 inline-block text-xs font-medium text-primary hover:underline"
        >
          Connected accounts
        </Link>
      </div>
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">Clients</p>
        {error ? (
          <p role="alert" className="mt-2 text-sm text-bad">
            {error}
          </p>
        ) : !details ? (
          <p className="mt-2 text-sm text-muted-foreground" aria-live="polite">
            Loading clients…
          </p>
        ) : (
          <div className="mt-1 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="py-1.5 pr-3 font-medium">Client</th>
                  {details.columns.map((c) => (
                    <th key={c} className="whitespace-nowrap px-2 py-1.5 font-medium">
                      {COLUMN_LABEL[c]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {details.clients.map((c) => (
                  <tr key={c.id} className="border-t border-border/50">
                    <td className="max-w-[14rem] truncate py-1.5 pr-3 text-foreground">{c.name}</td>
                    {details.columns.map((col) => {
                      const s = CELL[c.cells[col] ?? "MISSING"];
                      return (
                        <td key={col} className={cn("whitespace-nowrap px-2 py-1.5 text-xs", s.cls)} title={s.text}>
                          <span aria-hidden>{s.mark}</span>
                          <span className="sr-only">{s.text}</span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            {details.more > 0 && (
              <Link
                href={`/admin/agencies?open=${a.id}#agency-${a.id}`}
                prefetch={false}
                className="mt-2 inline-block text-xs font-medium text-primary hover:underline"
              >
                and <span className="tabular-nums">{details.more}</span> more
              </Link>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function AgencyRow({
  a,
  open,
  onToggle,
  details,
  error,
}: {
  a: AgencySetup;
  open: boolean;
  onToggle: () => void;
  details: SetupDetails | undefined;
  error: string | null;
}) {
  const note = emailNote(a);
  const detailId = `setup-${a.id}`;
  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        aria-controls={detailId}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a")) return;
          onToggle();
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggle();
          }
        }}
        className={cn(
          "grid cursor-pointer grid-cols-1 gap-x-6 gap-y-2.5 px-4 py-3.5 outline-none transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 sm:grid-cols-[1rem_minmax(0,0.9fr)_minmax(0,0.8fr)_minmax(0,0.9fr)_minmax(0,1.3fr)] sm:items-start",
          open && "bg-muted/30",
        )}
      >
        <ChevronRight
          aria-hidden
          className={cn("hidden h-4 w-4 text-muted-foreground transition-transform sm:mt-0.5 sm:block", open && "rotate-90")}
        />
        <div className="min-w-0">
          <Link href={`/admin/agencies/${a.id}`} prefetch={false} className="block truncate text-sm font-semibold text-foreground hover:underline">
            {a.name}
          </Link>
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
        <AgencyColumn a={a} />
        <ClientsColumn a={a} />
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground sm:hidden">Next</p>
          <ul className="mt-0.5 space-y-0.5 sm:mt-0">
            {a.steps.map((s) => (
              <li key={s.text} className="text-sm text-foreground">
                {s.text}
              </li>
            ))}
          </ul>
          {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
        </div>
      </div>
      {open && (
        <div id={detailId}>
          <Details a={a} details={details} error={error} />
        </div>
      )}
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
  const [open, setOpen] = useState<Set<string>>(new Set());
  // Loaded details, kept for the life of the page (client-side cache).
  const [details, setDetails] = useState<Record<string, SetupDetails>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState<Set<string>>(new Set());
  const [, startTransition] = useTransition();

  function load(ids: string[]) {
    const need = ids.filter((id) => !details[id] && !loading.has(id));
    if (need.length === 0) return;
    setLoading((prev) => new Set([...prev, ...need]));
    setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !need.includes(k))));
    startTransition(async () => {
      let res: Awaited<ReturnType<typeof loadSetupDetails>>;
      try {
        res = await loadSetupDetails(need);
      } catch {
        res = { ok: false, error: "Couldn't load the clients. Try again." };
      }
      if (res.ok) {
        const got = res.details;
        setDetails((prev) => ({ ...prev, ...Object.fromEntries(got.map((d) => [d.agencyId, d])) }));
      } else {
        const msg = res.error;
        setErrors((prev) => ({ ...prev, ...Object.fromEntries(need.map((id) => [id, msg])) }));
      }
      setLoading((prev) => new Set([...prev].filter((id) => !need.includes(id))));
    });
  }

  function toggle(id: string) {
    const opening = !open.has(id);
    setOpen((prev) => {
      const next = new Set(prev);
      if (opening) next.add(id);
      else next.delete(id);
      return next;
    });
    if (opening) load([id]);
  }

  const allOpen = todo.length > 0 && todo.every((a) => open.has(a.id));
  function toggleAll() {
    if (allOpen) {
      setOpen(new Set());
      return;
    }
    const ids = todo.map((a) => a.id);
    setOpen(new Set(ids));
    load(ids);
  }

  return (
    <section aria-labelledby="setup" className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-3">
        <div>
          <h2 id="setup" className="text-base font-semibold text-foreground">
            Setup to finish {todo.length > 0 && <span className="font-normal tabular-nums text-muted-foreground">{todo.length}</span>}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Each agency&apos;s own logins, and its clients&apos; accounts to link.</p>
        </div>
        <div className="flex items-baseline gap-4">
          {todo.length > 0 && (
            <button type="button" onClick={toggleAll} className="text-xs font-medium text-primary hover:underline">
              {allOpen ? "Collapse all" : "Expand all"}
            </button>
          )}
          <Link href="/admin/agencies" className="text-xs font-medium text-primary hover:underline">
            Per-client checklist
          </Link>
        </div>
      </header>
      {todo.length > 0 && (
        <div
          aria-hidden
          className="hidden gap-x-6 border-b border-border px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground sm:grid sm:grid-cols-[1rem_minmax(0,0.9fr)_minmax(0,0.8fr)_minmax(0,0.9fr)_minmax(0,1.3fr)]"
        >
          <span />
          <span>Agency</span>
          <span>Agency setup</span>
          <span>Clients</span>
          <span>Next</span>
        </div>
      )}
      {/* Its own scroll: a long agency list never stretches the page. */}
      <div className="max-h-[36rem] overflow-y-auto overscroll-contain">
        {total === 0 && <p className="px-4 py-6 text-sm text-muted-foreground">No agencies yet.</p>}
        {total > 0 && todo.length === 0 && (
          <p className="px-4 py-6 text-sm text-foreground">Every agency with clients is fully set up.</p>
        )}
        <ul className="divide-y divide-border">
          {todo.map((a) => (
            <AgencyRow
              key={a.id}
              a={a}
              open={open.has(a.id)}
              onToggle={() => toggle(a.id)}
              details={details[a.id]}
              error={errors[a.id] ?? null}
            />
          ))}
        </ul>
        <Folded label={["agency fully set up", "agencies fully set up"]} rows={done} note={(a) => `${a.clients} ${a.clients === 1 ? "client" : "clients"}`} />
        <Folded label={["agency with no clients yet", "agencies with no clients yet"]} rows={empty} note={() => "Not set up"} />
      </div>
    </section>
  );
}
