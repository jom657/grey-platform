import { ExternalLink } from "lucide-react";
import type { ContentHistoryItem } from "@/lib/tool-pages/content";
import type { Paged } from "@/lib/tool-pages/types";
import { ToolPager } from "../ToolPager";

function when(iso: string): string {
  // Fixed time zone so server and browser render the same text.
  return new Date(iso).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
}

const LABEL: Record<ContentHistoryItem["status"], string> = {
  PUBLISHED: "Published",
  PARTIAL: "Partly published",
  FAILED: "Failed",
  SCHEDULED: "Scheduled",
};

/**
 * The History tab: published, partly published and failed posts (blog and social), plus scheduled
 * social posts, newest first. Errors arrive already plain for agency users.
 */
export function ContentHistory({ paged }: { paged: Paged<ContentHistoryItem> }) {
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-border rounded-lg border border-border bg-card">
        {paged.items.map((h) => (
          <li key={h.id} className="flex items-start gap-3 p-4">
            <span
              className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${
                h.status === "FAILED"
                  ? "bg-destructive/10 text-destructive ring-destructive/30"
                  : h.status === "PARTIAL" || h.status === "SCHEDULED"
                    ? "bg-muted text-muted-foreground ring-border"
                    : "bg-primary/10 text-primary ring-primary/30"
              }`}
            >
              {LABEL[h.status]}
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-[12px] text-muted-foreground">
                {h.businessName} · {when(h.at)}
              </p>
              <p className="text-[13px] font-medium leading-snug text-foreground line-clamp-2">{h.title}</p>
              {h.channels?.length ? <p className="text-[12px] text-muted-foreground">{h.channels.join(", ")}</p> : null}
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
      <ToolPager tab="history" paged={paged} noun="posts" />
    </div>
  );
}
