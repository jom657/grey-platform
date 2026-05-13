import Link from "next/link";
import { ArrowUpRight, ExternalLink } from "lucide-react";
import { AnalyticsCard } from "./AnalyticsCard";
import type { ClientRow } from "@/lib/magnet/types";
import { cn } from "@/lib/utils";

function fmtMoney(n: number): string {
  if (n === 0) return "—";
  if (n >= 10_000) return `$${(n / 1_000).toFixed(1)}k`;
  return `$${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n)}`;
}

function fmtNum(n: number): string {
  if (n === 0) return "—";
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return new Intl.NumberFormat("en-US").format(n);
}

export function AnalyticsClientsTable({
  rows,
  windowLabel,
}: {
  rows: ClientRow[];
  windowLabel: string;
}) {
  return (
    <AnalyticsCard accent="primary">
      <div className="flex items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl ring-1 ring-inset shrink-0 bg-primary/12 text-primary ring-primary/25">
            <ArrowUpRight className="h-[17px] w-[17px]" />
          </div>
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold tracking-tight">
              Clients
            </h3>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              {rows.length} client{rows.length === 1 ? "" : "s"} · {windowLabel.toLowerCase()}
            </p>
          </div>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="text-[12px] text-muted-foreground py-6 text-center">
          No clients found in the magnet database.
        </p>
      ) : (
        <div className="overflow-x-auto -mx-2">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground">
                <th className="text-left font-medium px-2 pb-2">Business</th>
                <th className="text-left font-medium px-2 pb-2">Project</th>
                <th className="text-right font-medium px-2 pb-2">Spend</th>
                <th className="text-right font-medium px-2 pb-2">Leads</th>
                <th className="text-right font-medium px-2 pb-2">Sessions</th>
                <th className="text-right font-medium px-2 pb-2">GSC clicks</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {rows.map((r) => (
                <tr
                  key={r.magnetClientId}
                  className="group transition-colors hover:bg-muted/30"
                >
                  <td className="px-2 py-2.5">
                    <span className="font-medium text-foreground">
                      {r.businessName}
                    </span>
                    {r.clientName && r.clientName !== r.businessName && (
                      <span className="ml-2 text-[11px] text-muted-foreground">
                        {r.clientName}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-2.5">
                    {r.projectId ? (
                      <Link
                        href={`/projects/${r.projectId}`}
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        {r.projectName}
                        <ExternalLink className="h-3 w-3 opacity-60" />
                      </Link>
                    ) : (
                      <span
                        className={cn(
                          "inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-medium ring-1 ring-inset",
                          "bg-amber-500/10 text-amber-700 dark:text-amber-300 ring-amber-500/20"
                        )}
                      >
                        Not linked
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{fmtMoney(r.spend)}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{fmtNum(r.leads)}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{fmtNum(r.sessions)}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{fmtNum(r.gscClicks)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AnalyticsCard>
  );
}
