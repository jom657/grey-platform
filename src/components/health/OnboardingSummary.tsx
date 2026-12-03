import Link from "next/link";

export type OnboardingSummaryRow = { agencyId: string; agencyName: string; complete: number; total: number };

export function OnboardingSummary({ rows }: { rows: OnboardingSummaryRow[] }) {
  return (
    <section aria-labelledby="onboarding" className="space-y-3">
      <div className="flex items-baseline justify-between">
        <h2 id="onboarding" className="text-lg font-semibold text-foreground">Onboarding</h2>
        <Link href="/health/onboarding" className="text-sm text-primary hover:underline">Open matrix ›</Link>
      </div>
      <div className="divide-y divide-border rounded-lg border border-border bg-card">
        {rows.length === 0 && <p className="p-4 text-sm text-muted-foreground">No agencies yet.</p>}
        {rows.map((r) => {
          const pct = r.total === 0 ? 0 : Math.round((r.complete / r.total) * 100);
          return (
            <Link key={r.agencyId} href="/health/onboarding" className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm hover:bg-muted/50">
              <span className="w-48 truncate font-medium text-foreground">{r.agencyName}</span>
              <span
                role="progressbar"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-2 min-w-24 flex-1 overflow-hidden rounded-full bg-muted"
              >
                <span className="block h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
              </span>
              <span className="text-muted-foreground">
                {r.total === 0 ? "No clients yet" : `${r.complete} of ${r.total} clients fully connected`}
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
