import Link from "next/link";
import type { LsaHistoryItem } from "@/lib/tool-pages/lsa";
import type { Paged } from "@/lib/tool-pages/types";
import { ToolPager } from "../ToolPager";

function when(iso: string): string {
  // Fixed time zone so server and browser render the same text.
  return new Date(iso).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
}

/** The History tab: ratings sent to Google and replies sent to leads, newest first. */
export function LsaHistory({ paged }: { paged: Paged<LsaHistoryItem> }) {
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-border rounded-lg border border-border bg-card">
        {paged.items.map((h) => (
          <li key={`${h.kind}-${h.id}`} className="flex items-start gap-3 p-4">
            <span className="mt-0.5 shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary ring-1 ring-inset ring-primary/30">
              {h.label}
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-[12px] text-muted-foreground">
                {h.businessName} · {when(h.at)}
              </p>
              <p className="line-clamp-2 text-[13px] leading-relaxed text-foreground">{h.text}</p>
            </div>
            <Link
              href={`/portal/tools/lsa/${h.lsaCustomerId}/leads/${h.leadId}`}
              className="shrink-0 text-[12px] font-medium text-primary hover:underline"
            >
              Open lead
            </Link>
          </li>
        ))}
      </ul>
      <ToolPager tab="history" paged={paged} noun="items" />
    </div>
  );
}
