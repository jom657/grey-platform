"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, BarChart3, ChevronRight, Loader2 } from "lucide-react";
import { setAgencyScope } from "@/actions/agencies";
import type { AgencySummaryResult } from "@/actions/analytics";
import type { AgencySummaryRow, SummaryMetric } from "@/lib/analytics/agency-summary";
import { cn } from "@/lib/utils";
import { fmtNum } from "./number-format";

/**
 * All agencies: one row per agency from its clients' Health Scores (50 = flat).
 * Clicking a row opens that agency's view on its Analytics.
 */
export function AgencySummaryView({ summary }: { summary: AgencySummaryResult }) {
  const router = useRouter();
  const [pending, start] = useTransition();

  function open(agencyId: string) {
    start(async () => {
      await setAgencyScope(agencyId);
      router.refresh();
    });
  }

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-8 sm:px-6">
      <div className="flex items-center gap-3.5">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary/12 ring-1 ring-inset ring-primary/20">
          <BarChart3 className="h-5 w-5 text-primary" />
        </div>
        <div className="min-w-0">
          <h1 className="text-[26px] font-bold leading-none tracking-tight">Analytics</h1>
          <p className="mt-1.5 text-[13px] text-muted-foreground">
            How each agency&apos;s clients are doing: {summary.windowLabel.toLowerCase()} against the period before.
          </p>
        </div>
      </div>

      {!summary.configured && (
        <p className="mt-6 rounded-xl border border-border/60 bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
          Analytics isn&apos;t connected in this environment, so there are no scores yet.
        </p>
      )}

      <div className="mt-6 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b border-border/60 text-left text-xs text-muted-foreground">
                <th className="px-4 py-3 font-medium">Agency</th>
                <th className="px-4 py-3 font-medium">Score</th>
                <th className="px-4 py-3 font-medium">Improving / steady / declining</th>
                <th className="px-4 py-3 font-medium">Search clicks</th>
                <th className="px-4 py-3 font-medium">GBP actions</th>
                <th className="px-4 py-3 font-medium">Leads</th>
                <th className="px-4 py-3 font-medium">Needs attention</th>
                <th className="w-10 px-4 py-3" aria-label="Open" />
              </tr>
            </thead>
            <tbody>
              {summary.rows.map((r) => (
                <Row key={r.agencyId} row={r} onOpen={() => open(r.agencyId)} disabled={pending} />
              ))}
              {summary.rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-muted-foreground">
                    No agencies yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Score is the average Health Score of the agency&apos;s clients: 50 means no change, above 50 is improving.
        Calls aren&apos;t included until call tracking is connected.
      </p>
    </div>
  );
}

function Row({ row, onOpen, disabled }: { row: AgencySummaryRow; onOpen: () => void; disabled: boolean }) {
  return (
    <tr
      onClick={disabled ? undefined : onOpen}
      onKeyDown={(e) => {
        if (!disabled && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onOpen();
        }
      }}
      tabIndex={0}
      aria-label={`Open ${row.name}`}
      className="cursor-pointer border-b border-border/40 transition-colors last:border-0 hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none"
    >
      <td className="px-4 py-3.5">
        <p className="font-medium text-foreground">{row.name}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {row.clientCount === 1 ? "1 client" : `${row.clientCount} clients`}
        </p>
      </td>
      <td className="px-4 py-3.5">
        <Score score={row.score} />
      </td>
      <td className="px-4 py-3.5 tabular-nums">
        {row.clientCount === 0 ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span>
            <span className="text-emerald-600 dark:text-emerald-400">{row.improving}</span>
            <span className="text-muted-foreground"> / </span>
            <span className="text-foreground">{row.steady}</span>
            <span className="text-muted-foreground"> / </span>
            <span className="text-rose-600 dark:text-rose-400">{row.declining}</span>
          </span>
        )}
      </td>
      <td className="px-4 py-3.5">
        <Metric m={row.searchClicks} />
      </td>
      <td className="px-4 py-3.5">
        <Metric m={row.gbpActions} />
      </td>
      <td className="px-4 py-3.5">
        <Metric m={row.leads} />
      </td>
      <td className="px-4 py-3.5 tabular-nums">
        {row.needsAttention > 0 ? (
          <span className="inline-flex rounded-full bg-amber-500/12 px-2 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-500/25 dark:text-amber-400">
            {row.needsAttention}
          </span>
        ) : (
          <span className="text-muted-foreground">0</span>
        )}
      </td>
      <td className="px-4 py-3.5 text-muted-foreground">
        {disabled ? <Loader2 className="h-4 w-4 animate-spin" /> : <ChevronRight className="h-4 w-4" />}
      </td>
    </tr>
  );
}

function Score({ score }: { score: number | null }) {
  if (score === null) return <span className="text-xs text-muted-foreground">No data</span>;
  const up = score > 50;
  const down = score < 50;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-base font-semibold tabular-nums",
        up && "text-emerald-600 dark:text-emerald-400",
        down && "text-rose-600 dark:text-rose-400",
        !up && !down && "text-foreground",
      )}
    >
      {up && <ArrowUp className="h-3.5 w-3.5" />}
      {down && <ArrowDown className="h-3.5 w-3.5" />}
      {score}
    </span>
  );
}

function Metric({ m }: { m: SummaryMetric }) {
  if (m.current === 0 && m.prior === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="tabular-nums">
      <span className="text-foreground">{fmtNum(m.current)}</span>
      {m.deltaPct !== null && (
        <span
          className={cn(
            "ml-1.5 text-xs",
            m.deltaPct > 0 && "text-emerald-600 dark:text-emerald-400",
            m.deltaPct < 0 && "text-rose-600 dark:text-rose-400",
            m.deltaPct === 0 && "text-muted-foreground",
          )}
        >
          {m.deltaPct > 0 ? "+" : ""}
          {m.deltaPct}%
        </span>
      )}
    </span>
  );
}
