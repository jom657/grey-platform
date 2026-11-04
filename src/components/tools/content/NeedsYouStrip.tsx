"use client";

import { CheckCircle2 } from "lucide-react";
import { NEEDS_YOU_ORDER, type NeedsYouKey } from "@/lib/blog/needs-you";

const LABEL: Record<NeedsYouKey, string> = {
  DRAFTS: "Drafts to approve",
  KEYWORDS: "Keyword lists",
  CHANGES: "Client asked for changes",
  CLIENT_APPROVED: "Client approved",
  VIDEOS: "Videos to share",
  FAILED: "Failed",
};

const TONE: Record<NeedsYouKey, { idle: string; active: string }> = {
  DRAFTS: {
    idle: "text-amber-700 dark:text-amber-300 ring-amber-500/30 hover:bg-amber-500/10",
    active: "bg-amber-500/15 text-amber-800 dark:text-amber-200 ring-amber-500/60",
  },
  KEYWORDS: {
    idle: "text-primary ring-primary/30 hover:bg-primary/10",
    active: "bg-primary/15 text-primary ring-primary/60",
  },
  CHANGES: {
    idle: "text-rose-700 dark:text-rose-300 ring-rose-500/30 hover:bg-rose-500/10",
    active: "bg-rose-500/15 text-rose-800 dark:text-rose-200 ring-rose-500/60",
  },
  CLIENT_APPROVED: {
    idle: "text-emerald-700 dark:text-emerald-300 ring-emerald-500/30 hover:bg-emerald-500/10",
    active: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 ring-emerald-500/60",
  },
  VIDEOS: {
    idle: "text-sky-700 dark:text-sky-300 ring-sky-500/30 hover:bg-sky-500/10",
    active: "bg-sky-500/15 text-sky-800 dark:text-sky-200 ring-sky-500/60",
  },
  FAILED: {
    idle: "text-rose-700 dark:text-rose-300 ring-rose-500/30 hover:bg-rose-500/10",
    active: "bg-rose-500/15 text-rose-800 dark:text-rose-200 ring-rose-500/60",
  },
};

/**
 * What's waiting on the team, as filter chips over the Tracker. Clicking a chip
 * filters the rows (again clears it); Keyword lists jumps to the lists instead.
 */
export function NeedsYouStrip({
  counts,
  active,
  onSelect,
}: {
  counts: Record<NeedsYouKey, number>;
  active: NeedsYouKey | null;
  onSelect: (k: NeedsYouKey | null) => void;
}) {
  const shown = NEEDS_YOU_ORDER.filter((k) => counts[k] > 0);
  if (shown.length === 0)
    return (
      <p className="inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> All caught up
      </p>
    );
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Needs you">
      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Needs you</span>
      {shown.map((k) => {
        const on = active === k;
        return (
          <button
            key={k}
            type="button"
            aria-pressed={on}
            onClick={() => onSelect(on ? null : k)}
            className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium ring-1 ring-inset transition-colors ${
              on ? TONE[k].active : TONE[k].idle
            }`}
          >
            {LABEL[k]}
            <span className="tabular-nums font-semibold">{counts[k]}</span>
          </button>
        );
      })}
      {active && (
        <button type="button" onClick={() => onSelect(null)} className="text-[12px] text-muted-foreground underline-offset-2 hover:underline">
          Show all
        </button>
      )}
    </div>
  );
}
