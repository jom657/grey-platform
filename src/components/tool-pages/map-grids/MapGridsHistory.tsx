import type { MapGridRunRow } from "@/lib/tool-pages/map-grids";
import type { Paged } from "@/lib/tool-pages/types";
import { ToolPager } from "../ToolPager";

function when(iso: string): string {
  // Fixed time zone so server and browser render the same text.
  return new Date(iso).toLocaleString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) + " UTC";
}

/** The History tab: finished scans, newest first. A failed scan shows a plain text, never the provider's. */
export function MapGridsHistory({ paged }: { paged: Paged<MapGridRunRow> }) {
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-border rounded-lg border border-border bg-card">
        {paged.items.map((r) => (
          <li key={r.runId} className="flex items-start gap-3 p-4">
            <span
              className={
                r.status === "FAILED"
                  ? "mt-0.5 shrink-0 rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-medium text-destructive ring-1 ring-inset ring-destructive/30"
                  : "mt-0.5 shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary ring-1 ring-inset ring-primary/30"
              }
            >
              {r.status === "FAILED" ? "Failed" : "Done"}
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-[13px] font-medium text-foreground">
                {r.businessName} · {r.gridLabel}
              </p>
              <p className="text-[12px] text-muted-foreground">{when(r.ranAt)}</p>
              {r.error ? <p className="text-[12px] text-muted-foreground">{r.error}</p> : null}
            </div>
          </li>
        ))}
      </ul>
      <ToolPager tab="history" paged={paged} noun="scans" />
    </div>
  );
}
