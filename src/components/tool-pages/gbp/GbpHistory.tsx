import { ExternalLink } from "lucide-react";
import type { GbpHistoryItem } from "@/lib/tool-pages/gbp";
import type { Paged } from "@/lib/tool-pages/types";
import { ToolPager } from "../ToolPager";

function when(iso: string): string {
  // Fixed time zone so server and browser render the same text.
  return new Date(iso).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
}

/** The History tab: published, scheduled or failed posts and posted replies, newest first. Errors arrive already plain for agency users. */
export function GbpHistory({ paged }: { paged: Paged<GbpHistoryItem> }) {
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-border rounded-lg border border-border bg-card">
        {paged.items.map((h) => (
          <li key={`${h.kind}-${h.id}`} className="flex items-start gap-3 p-4">
            <span
              className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${
                h.error
                  ? "bg-destructive/10 text-destructive ring-destructive/30"
                  : h.note
                    ? "bg-muted text-muted-foreground ring-border"
                    : "bg-primary/10 text-primary ring-primary/30"
              }`}
            >
              {h.error ? "Failed" : h.note ? "Scheduled" : h.kind === "post" ? "Post" : "Reply"}
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-[12px] text-muted-foreground">
                {h.businessName} · {when(h.at)}
              </p>
              <p className="text-[13px] leading-relaxed text-foreground line-clamp-2">
                {h.text || <span className="italic text-muted-foreground">(no text)</span>}
              </p>
              {h.note ? <p className="text-[12px] text-muted-foreground">{h.note}</p> : null}
              {h.error ? <p className="text-[12px] text-destructive">{h.error}</p> : null}
            </div>
            {h.url ? (
              <a href={h.url} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-primary hover:underline">
                View <ExternalLink className="h-3 w-3" />
              </a>
            ) : null}
          </li>
        ))}
      </ul>
      <ToolPager tab="history" paged={paged} noun="items" />
    </div>
  );
}
