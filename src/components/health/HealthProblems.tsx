// Open problems on the Health page: filter chips by category (links that set
// ?kind=), then problems grouped per agency, platform-level first, each with
// its type, how long it's been open and a Fix link. Scrolls inside its panel.
import Link from "next/link";
import { CircleCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { opensAgency } from "@/lib/agencies/constants";
import { formatSince } from "./NeedsAttention";
import {
  CATEGORIES,
  type AgencyProblems,
  type HealthCategory,
  type ProblemRow,
} from "@/lib/platform-health/view";

const TAG_CLASS: Record<HealthCategory, string> = {
  logins: "bg-[var(--bad-soft)] text-bad",
  analytics: "bg-[var(--warn-soft)] text-warn",
  automations: "bg-[var(--bad-soft)] text-bad",
  email: "bg-[var(--warn-soft)] text-warn",
};
const TAG = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.tag])) as Record<HealthCategory, string>;

function Problem({ row }: { row: ProblemRow }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5">
      <span className={cn("inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", TAG_CLASS[row.category])}>
        {TAG[row.category]}
      </span>
      <span className="min-w-[12rem] flex-1 text-sm text-foreground">
        {row.clientName && !row.message.startsWith(row.clientName) ? (
          <span className="text-muted-foreground">{row.clientName}: </span>
        ) : null}
        {row.message}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground">{formatSince(row.since)}</span>
      {row.fixHref && (
        <Link
          href={row.fixHref}
          prefetch={opensAgency(row.fixHref) ? false : undefined}
          className="shrink-0 rounded-full border border-border px-3 py-1 text-xs font-medium text-foreground hover:bg-muted"
        >
          Fix
        </Link>
      )}
    </li>
  );
}

export function HealthProblems({
  groups,
  counts,
  total,
  category,
  notSetUp,
}: {
  groups: AgencyProblems[];
  counts: Record<HealthCategory, number>;
  /** Every open problem in scope: "All clear" only when this is 0. */
  total: number;
  category: HealthCategory | null;
  /** Agencies with no clients, for the empty-state wording. */
  notSetUp: number;
}) {
  const chips: { key: HealthCategory | null; label: string; count: number }[] = [
    { key: null, label: "All problems", count: total },
    ...CATEGORIES.map((c) => ({ key: c.key, label: c.label, count: counts[c.key] })),
  ];

  return (
    <section aria-labelledby="needs-attention" className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card">
      <header className="space-y-3 border-b border-border px-4 py-3">
        <h2 id="needs-attention" className="text-base font-semibold text-foreground">
          Needs attention {total > 0 && <span className="font-normal tabular-nums text-muted-foreground">{total}</span>}
        </h2>
        <nav aria-label="Filter problems" className="flex flex-wrap gap-1.5">
          {chips.map((c) => {
            const active = c.key === category;
            return (
              <Link
                key={c.key ?? "all"}
                href={c.key ? `/health?kind=${c.key}` : "/health"}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  active ? "border-transparent bg-foreground text-background" : "border-border text-muted-foreground hover:bg-muted",
                )}
              >
                {c.label}
                <span className={cn("tabular-nums", !active && c.count > 0 && c.key !== null && "text-bad")}>{c.count}</span>
              </Link>
            );
          })}
        </nav>
      </header>

      {/* Its own scroll: hundreds of problems never stretch the page. */}
      <div className="max-h-[32rem] overflow-y-auto overscroll-contain">
        {total === 0 && (
          <p className="flex items-center gap-2 px-4 py-6 text-sm text-foreground">
            <CircleCheck aria-hidden className="h-4 w-4 text-good" />
            {notSetUp === 0
              ? "All clear. No logins, analytics sources or automations are failing."
              : `Nothing is failing, but ${notSetUp} ${notSetUp === 1 ? "agency has" : "agencies have"} no clients yet, so there is nothing to check.`}
          </p>
        )}
        {total > 0 && groups.length === 0 && (
          <p className="px-4 py-6 text-sm text-muted-foreground">No problems of this type.</p>
        )}
        {groups.map((g) => (
          <div key={`${g.agencyId ?? "-"}|${g.agencyName}`} className="border-b border-border last:border-0">
            <div className="sticky top-0 z-10 flex items-baseline justify-between gap-3 border-b border-border bg-muted/80 px-4 py-2 backdrop-blur">
              <h3 className="truncate text-sm font-semibold text-foreground">{g.agencyName}</h3>
              {g.agencyId ? (
                <Link href={`/admin/agencies/${g.agencyId}`} prefetch={false} className="shrink-0 text-xs font-medium text-primary hover:underline">
                  Open agency
                </Link>
              ) : (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {g.agencyName === "Platform" ? "platform-wide" : "team work"}
                </span>
              )}
            </div>
            <ul className="divide-y divide-border">
              {g.rows.map((r) => (
                <Problem key={r.id} row={r} />
              ))}
            </ul>
            {g.more > 0 && <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">and {g.more} more</p>}
          </div>
        ))}
      </div>
    </section>
  );
}
