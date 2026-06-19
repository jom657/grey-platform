"use client";

// Shared visual language for the Approvals surface. Centralising the status
// system here keeps the card view, list view, detail header, and board cards
// perfectly consistent — one source of truth for colour + label semantics.

import { cn } from "@/lib/utils";
import type { ApprovalItemStatus } from "@prisma/client";

type StatusKey = ApprovalItemStatus | "PENDING" | "APPROVED" | "CHANGES_REQUESTED";

export const STATUS_META: Record<string, { label: string; short: string; pill: string; dot: string; bar: string }> = {
  PENDING: {
    label: "Pending",
    short: "Pending",
    pill: "bg-muted/70 text-muted-foreground ring-1 ring-inset ring-border/70",
    dot: "bg-muted-foreground/50",
    bar: "bg-muted-foreground/30",
  },
  APPROVED: {
    label: "Approved",
    short: "Approved",
    pill: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/30",
    dot: "bg-emerald-500",
    bar: "bg-emerald-500",
  },
  CHANGES_REQUESTED: {
    label: "Changes requested",
    short: "Changes",
    pill: "bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-1 ring-inset ring-amber-500/30",
    dot: "bg-amber-500",
    bar: "bg-amber-500",
  },
};

export function StatusBadge({
  status, short = false, className,
}: {
  status: StatusKey;
  short?: boolean;
  className?: string;
}) {
  const m = STATUS_META[status] ?? STATUS_META.PENDING;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium backdrop-blur-sm",
        m.pill,
        className,
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", m.dot)} />
      {short ? m.short : m.label}
    </span>
  );
}

// Proportional bar: approved (emerald) | changes (amber) | pending (muted).
export function SegmentedProgress({
  approved, changes, pending, className,
}: {
  approved: number;
  changes: number;
  pending: number;
  className?: string;
}) {
  const total = approved + changes + pending;
  if (total === 0) {
    return <div className={cn("h-1.5 w-full rounded-full bg-muted/40", className)} />;
  }
  const pct = (n: number) => `${(n / total) * 100}%`;
  return (
    <div className={cn("flex h-1.5 w-full overflow-hidden rounded-full bg-muted/40", className)}>
      {approved > 0 && <div className="bg-emerald-500 transition-all" style={{ width: pct(approved) }} />}
      {changes > 0 && <div className="bg-amber-500 transition-all" style={{ width: pct(changes) }} />}
      {pending > 0 && <div className="bg-muted-foreground/30 transition-all" style={{ width: pct(pending) }} />}
    </div>
  );
}

// Inline count legend with status dots. Used under the progress bar.
export function CountLegend({
  approved, changes, pending, className,
}: {
  approved: number;
  changes: number;
  pending: number;
  className?: string;
}) {
  const items = [
    { n: approved, dot: STATUS_META.APPROVED.dot, label: "approved" },
    { n: changes, dot: STATUS_META.CHANGES_REQUESTED.dot, label: "changes" },
    { n: pending, dot: STATUS_META.PENDING.dot, label: "pending" },
  ];
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-xs", className)}>
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1.5 tabular-nums">
          <span className={cn("h-1.5 w-1.5 rounded-full", it.dot)} />
          <span className="font-medium text-foreground">{it.n}</span>
          <span className="text-muted-foreground">{it.label}</span>
        </span>
      ))}
    </div>
  );
}
