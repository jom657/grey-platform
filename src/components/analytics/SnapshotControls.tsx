"use client";

// Shared header control for the on-demand single-client tabs (Site Health, AI
// Visibility, Rank Tracker, Backlinks). Shows when the snapshot was last taken
// and a Refresh button that re-runs the live/paid API. Everything else on those
// tabs reads from the saved snapshot, so this is the only spot that spends.

import { RefreshCw, Clock } from "lucide-react";

function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "just now";
  const diffMin = Math.round((Date.now() - then) / 60_000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  const diffD = Math.round(diffH / 24);
  return `${diffD}d ago`;
}

export function SnapshotControls({
  fetchedAt,
  pending,
  onRefresh,
  caveat,
}: {
  /** ISO timestamp of the saved snapshot, or null when nothing is saved yet. */
  fetchedAt: string | null;
  pending: boolean;
  onRefresh: () => void;
  /** Short data-provenance note shown inline (e.g. "Country-level US SERP"). */
  caveat?: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/50 bg-card/40 px-4 py-2.5 backdrop-blur-sm">
      <div className="flex min-w-0 items-center gap-2 text-[12px] text-muted-foreground">
        <Clock className="h-3.5 w-3.5 shrink-0 opacity-70" />
        <span className="font-medium text-foreground/80">
          {pending
            ? "Refreshing…"
            : fetchedAt
              ? `Updated ${timeAgo(fetchedAt)}`
              : "Not run yet"}
        </span>
        {caveat && (
          <span className="hidden truncate text-muted-foreground/70 sm:inline">
            · {caveat}
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={onRefresh}
        disabled={pending}
        className="inline-flex items-center gap-1.5 rounded-lg border border-border/60 bg-gradient-to-b from-foreground/[0.06] to-transparent px-3 py-1.5 text-xs font-medium text-foreground/85 transition-colors hover:border-primary/40 hover:text-foreground disabled:opacity-60"
      >
        <RefreshCw className={pending ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
        Refresh
      </button>
    </div>
  );
}
