"use client";

// Shared bits for Tools → Video editor: the lifted pane (docs/ui-patterns.md §1),
// the section header (§2) and the status chip (§4).
import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Pane({ children, className, padded = true }: { children: ReactNode; className?: string; padded?: boolean }) {
  return (
    <div
      className={cn(
        "relative isolate overflow-hidden rounded-2xl",
        padded && "p-5",
        "ring-1 ring-border/70 dark:ring-foreground/[0.08]",
        "bg-gradient-to-b from-primary/[0.04] via-card to-card",
        "dark:from-[oklch(0.17_0.05_248)] dark:via-[oklch(0.15_0.048_248)] dark:to-[oklch(0.135_0.046_248)]",
        "shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)]",
        "dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)]",
        className
      )}
    >
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
      <span aria-hidden className="pointer-events-none absolute -top-20 -right-20 h-40 w-40 rounded-full bg-primary/[0.06] dark:bg-primary/[0.08] blur-3xl" />
      <div className="relative min-w-0">{children}</div>
    </div>
  );
}

export function SectionHeader({
  icon: Icon,
  title,
  subtitle,
  iconClass = "bg-primary/12 text-primary ring-primary/20",
  action,
}: {
  icon: ComponentType<{ className?: string }>;
  title: ReactNode;
  subtitle?: ReactNode;
  iconClass?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <div className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset", iconClass)}>
          <Icon className="h-[17px] w-[17px]" />
        </div>
        <div className="min-w-0">
          <h3 className="truncate text-[15px] font-semibold tracking-tight">{title}</h3>
          {subtitle && <p className="mt-0.5 text-[11px] text-muted-foreground">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}

const STATUS: Record<string, { label: string; chip: string; dot: string }> = {
  IDLE: { label: "Idle", chip: "bg-slate-500/10 text-slate-600 dark:text-slate-300 ring-slate-500/20", dot: "bg-slate-400" },
  RUNNING: { label: "Running", chip: "bg-blue-500/10 text-blue-700 dark:text-blue-300 ring-blue-500/25", dot: "bg-blue-500 animate-pulse" },
  FAILED: { label: "Failed", chip: "bg-rose-500/10 text-rose-600 dark:text-rose-300 ring-rose-500/20", dot: "bg-rose-400" },
  FINAL: { label: "Final", chip: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ring-emerald-500/25", dot: "bg-emerald-500" },
  DRAFT: { label: "Draft", chip: "bg-amber-500/12 text-amber-700 dark:text-amber-300 ring-amber-500/25", dot: "bg-amber-500" },
};

export function StatusChip({ status, label }: { status: string; label?: string }) {
  const s = STATUS[status] ?? STATUS.IDLE;
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium leading-none ring-1 ring-inset", s.chip)}>
      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", s.dot)} />
      {label ?? s.label}
    </span>
  );
}

export function UsagePill({ used, cap, enabled }: { used: number; cap: number; enabled: boolean }) {
  if (!enabled) return <StatusChip status="FAILED" label="Paused by an admin" />;
  const full = used >= cap;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium leading-none ring-1 ring-inset tabular-nums",
        full
          ? "bg-rose-500/10 text-rose-600 dark:text-rose-300 ring-rose-500/20"
          : "bg-muted/85 dark:bg-card/40 text-muted-foreground ring-border/60"
      )}
      title="Video editor runs started today (resets at midnight PHT)"
    >
      Runs today: {used} / {cap}
    </span>
  );
}

export const fmtDuration = (sec: number) => {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
