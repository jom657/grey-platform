"use client";

import { formatDistanceToNow } from "date-fns";
import { Wrench } from "lucide-react";
import type { FixRow } from "@/actions/seo-fixes";
import { LiveChip, TypeChip, pathOf } from "./fix-shared";

/* Queue view: every fix matching the filters, biggest expected gain first. */
export function FixQueue({ rows, onOpen, showClient }: { rows: FixRow[]; onOpen: (id: string) => void; showClient: boolean }) {
  if (rows.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-6 py-16 text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 ring-1 ring-inset ring-primary/20">
          <Wrench className="h-5 w-5 text-primary" />
        </span>
        <p className="mt-3 text-[14px] font-semibold">No fixes here</p>
        <p className="mt-1 text-[12.5px] text-muted-foreground">
          Try another filter, or run Scan now on a client in the By client view.
        </p>
      </div>
    );
  }
  return (
    <div className="analytics-table-scroll overflow-auto rounded-2xl border border-border/60 max-h-[72vh]">
      <table className="w-full min-w-[820px] text-[12.5px]">
        <thead className="sticky top-0 z-10 bg-card">
          <tr className="text-left text-[10.5px] uppercase tracking-wide text-muted-foreground">
            <th className="p-2.5">Fix</th>
            {showClient && <th className="p-2.5">Client</th>}
            <th className="p-2.5">Page</th>
            <th className="p-2.5" title="Title/meta: estimated extra clicks a month. Refresh: clicks lost over 3 months. Schema: the page's search impressions.">
              Impact
            </th>
            <th className="p-2.5">Status</th>
            <th className="p-2.5">Found</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} onClick={() => onOpen(r.id)} className="cursor-pointer border-t border-border/50 align-top hover:bg-muted/30">
              <td className="p-2.5">
                <TypeChip type={r.type} />
              </td>
              {showClient && <td className="p-2.5 font-medium">{r.clientName}</td>}
              <td className="p-2.5 max-w-[320px]">
                <p className="truncate font-medium" title={r.pageUrl}>
                  {pathOf(r.pageUrl)}
                </p>
                {r.query && <p className="truncate text-muted-foreground">“{r.query}”</p>}
              </td>
              <td className="p-2.5 tabular-nums whitespace-nowrap">
                {r.gainLabel ?? (r.expectedGain ? `+${r.expectedGain}` : "—")}
              </td>
              <td className="p-2.5">
                {r.status === "DONE" ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-emerald-600 dark:text-emerald-400">Done</span>
                    <LiveChip state={r.liveCheck} />
                  </div>
                ) : r.status === "SKIPPED" ? (
                  <span className="text-muted-foreground">Skipped</span>
                ) : (
                  <span>Open</span>
                )}
              </td>
              <td className="p-2.5 whitespace-nowrap text-muted-foreground">
                {formatDistanceToNow(new Date(r.createdAt), { addSuffix: true })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
