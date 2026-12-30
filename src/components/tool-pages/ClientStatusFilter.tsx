"use client";

import type { ReactNode } from "react";
import { STATUS_DOT, STATUS_LABEL } from "./ToolStatusChip";
import type { StatusFilter } from "@/lib/tool-pages/client-list";
import type { ToolStatus } from "@/lib/tool-pages/types";
import { cn } from "@/lib/utils";

const ORDER: ToolStatus[] = ["on", "off", "setup", "problem"];

/**
 * How many clients are on, off, need setup or have a problem: a bar split by share, and one button per
 * status that filters the table. On and Off always show; the other two only when there are any.
 */
export function ClientStatusFilter({ counts, value, onChange, note, children }: {
  counts: Record<ToolStatus, number>;
  value: StatusFilter;
  onChange: (v: StatusFilter) => void;
  /** A line about clients the table doesn't list. */
  note?: string;
  /** The search box, at the end of the filter row. */
  children?: ReactNode;
}) {
  const total = ORDER.reduce((n, s) => n + counts[s], 0);
  const shown = ORDER.filter((s) => s === "on" || s === "off" || counts[s] > 0);
  const options: { key: StatusFilter; label: string; count: number }[] = [
    { key: "all", label: "All", count: total },
    ...shown.map((s) => ({ key: s, label: STATUS_LABEL[s], count: counts[s] })),
  ];
  return (
    <div className="space-y-3">
      {/* One status for everyone is not a split: the counts already say it. */}
      {ORDER.filter((s) => counts[s] > 0).length > 1 ? (
        <div aria-hidden className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted">
          {shown.map((s) =>
            counts[s] > 0 ? (
              <span
                key={s}
                style={{ flexGrow: counts[s] }}
                className={cn(
                  "min-w-1.5 basis-0 transition-[flex-grow,opacity] duration-200 ease-out motion-reduce:transition-none",
                  STATUS_DOT[s],
                  value !== "all" && value !== s && "opacity-30",
                )}
              />
            ) : null,
          )}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-1">
          {options.map((o) => (
            <button
              key={o.key}
              type="button"
              aria-pressed={value === o.key}
              onClick={() => onChange(value === o.key ? "all" : o.key)}
              className={cn(
                "inline-flex h-8 items-center gap-2 rounded-full px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                value === o.key ? "bg-foreground text-background" : "text-foreground hover:bg-muted",
              )}
            >
              {o.key === "all" ? null : <span aria-hidden className={cn("size-2 rounded-full", STATUS_DOT[o.key])} />}
              {o.label}
              <span className={cn("tabular-nums", value === o.key ? "text-background/80" : "text-muted-foreground")}>{o.count}</span>
            </button>
          ))}
        </div>
        {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
        {children}
      </div>
    </div>
  );
}
