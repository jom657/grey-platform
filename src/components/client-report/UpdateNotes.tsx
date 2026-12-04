import { monthName } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

export function UpdateNotes({ report }: { report: ClientReport }) {
  if (report.notes.length === 0) return null;
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="text-lg font-semibold text-foreground">This month&apos;s update</h2>
      <p className="mb-3 text-sm text-muted-foreground">From your {report.agency.brandName} team, {monthName(report.month)}</p>
      <div className="space-y-3">
        {report.notes.map((n) => (
          <p key={n.createdAt + n.body} className="whitespace-pre-wrap text-[15px] text-foreground">
            {n.body}
            <small className="mt-0.5 block text-[13px] text-muted-foreground">
              {new Date(n.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}
            </small>
          </p>
        ))}
      </div>
    </section>
  );
}
