import { fmtDate } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

export function MapGridCard({ report }: { report: ClientReport }) {
  const g = report.mapGrid;
  if (!g || g.links.length === 0) return null;
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="text-lg font-semibold text-foreground">Map rankings</h2>
      <p className="mb-3 text-sm text-muted-foreground">How you rank on Google Maps around each location</p>
      <ul className="divide-y divide-border/60 text-sm">
        {g.links.map((l) => (
          <li key={l.id} className="flex items-center justify-between py-2">
            {l.url ? (
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="font-medium text-foreground underline decoration-[color:var(--report-accent)] decoration-2 underline-offset-4">
                {l.label}
              </a>
            ) : (
              <span className="font-medium text-foreground">{l.label}</span>
            )}
            <span className="text-muted-foreground">
              {l.keywordCount} {l.keywordCount === 1 ? "keyword" : "keywords"} tracked, checked {fmtDate(l.ranAt)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
