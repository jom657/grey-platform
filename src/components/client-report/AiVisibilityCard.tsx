import { fmtDate } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

export function AiVisibilityCard({ report }: { report: ClientReport }) {
  const v = report.aiVisibility;
  if (!v || v.engines.length === 0) return null;
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="text-lg font-semibold text-foreground">Are AI assistants mentioning you?</h2>
      <p className="mb-3 text-sm text-muted-foreground">Checked {fmtDate(v.fetchedAt)}, using common customer questions</p>
      <ul className="divide-y divide-border/60 text-sm">
        {v.engines.map((e) => (
          <li key={e.engine} className="flex items-center justify-between py-2">
            <span className="text-foreground">{e.engine}</span>
            <span className={`font-semibold ${e.mentioned ? "text-good" : "text-muted-foreground"}`}>{e.mentioned ? "Mentions you" : "Not mentioned yet"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
