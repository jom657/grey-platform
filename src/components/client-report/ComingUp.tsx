import { fmtDay } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

/** The agency's plan for the rest of the month, as plain text; hidden when there's none. `subtitle` replaces "Updated {date}". */
export function ComingUp({ plan, subtitle }: { plan: ClientReport["plan"]; subtitle?: string }) {
  if (!plan || !plan.body.trim()) return null;
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="text-lg font-semibold text-foreground">Coming up</h2>
      <p className="mb-3 text-sm text-muted-foreground">{subtitle ?? `Updated ${fmtDay(plan.updatedAt)}`}</p>
      <p className="whitespace-pre-wrap text-[15px] text-foreground">{plan.body}</p>
    </section>
  );
}
