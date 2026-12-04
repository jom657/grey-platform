import { fmtNumber, fmtPosition, monthName } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

export function TopSearches({ report }: { report: ClientReport }) {
  if (report.topSearches.length === 0) return null;
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="text-lg font-semibold text-foreground">Top searches that found you</h2>
      <p className="mb-3 text-sm text-muted-foreground">Google Search Console, {monthName(report.month)}</p>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-muted-foreground">
            <th className="py-2 font-medium">Search</th>
            <th className="py-2 text-right font-medium">Clicks</th>
            <th className="py-2 text-right font-medium">Position</th>
          </tr>
        </thead>
        <tbody>
          {report.topSearches.map((s) => (
            <tr key={s.query} className="border-b border-border/60 last:border-0">
              <td className="py-2 pr-3 text-foreground">{s.query}</td>
              <td className="py-2 text-right tabular-nums text-foreground">{fmtNumber(s.clicks)}</td>
              <td className="py-2 text-right tabular-nums">
                <span className="text-foreground">{fmtPosition(s.position)}</span>
                {s.positionChange !== null && s.positionChange !== 0 && (
                  <span className={`ml-1.5 font-semibold ${s.positionChange > 0 ? "text-good" : "text-bad"}`}>
                    {s.positionChange > 0 ? "▲" : "▼"} {fmtPosition(Math.abs(s.positionChange))}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
