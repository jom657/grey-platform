"use client";

import { useState } from "react";
import { Calendar } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AnalyticsWindow, CustomRange } from "@/lib/analytics/types";

const PRESETS: { id: Exclude<AnalyticsWindow, "custom">; label: string }[] = [
  { id: "7d", label: "7d" },
  { id: "30d", label: "30d" },
  { id: "mtd", label: "MTD" },
];

function isoToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isoMinusDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function shortRangeLabel(range: CustomRange): string {
  const f = (iso: string) => {
    const [y, m, d] = iso.split("-");
    const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${month[Number(m) - 1]} ${Number(d)}, ${y.slice(2)}`;
  };
  return `${f(range.start)} – ${f(range.end)}`;
}

export function AnalyticsWindowToggle({
  value,
  customRange,
  onChange,
  disabled,
  tone = "default",
}: {
  value: AnalyticsWindow;
  customRange?: CustomRange;
  onChange: (next: AnalyticsWindow, customRange?: CustomRange) => void;
  disabled?: boolean;
  /** "band": light-on-dark style for the analytics band. */
  tone?: "default" | "band";
}) {
  const band = tone === "band";
  const [open, setOpen] = useState(false);
  const [draftStart, setDraftStart] = useState(customRange?.start ?? isoMinusDays(30));
  const [draftEnd, setDraftEnd] = useState(customRange?.end ?? isoToday());
  const [error, setError] = useState<string | null>(null);

  const handleOpenChange = (next: boolean) => {
    if (next) {
      // Sync the draft to the current selection (or sensible defaults) on open.
      setDraftStart(customRange?.start ?? isoMinusDays(30));
      setDraftEnd(customRange?.end ?? isoToday());
      setError(null);
    }
    setOpen(next);
  };

  const apply = () => {
    if (!draftStart || !draftEnd) {
      setError("Both dates are required.");
      return;
    }
    if (draftEnd < draftStart) {
      setError("End date must be on or after the start date.");
      return;
    }
    onChange("custom", { start: draftStart, end: draftEnd });
    setOpen(false);
  };

  const customActive = value === "custom" && !!customRange;

  return (
    <div className="flex items-center gap-1.5">
      <div
        className={cn(
          "flex items-center gap-0.5 p-0.5 ring-1 ring-inset",
          band ? "rounded-[12px] bg-white/5 ring-white/15" : "rounded-md bg-muted/50 ring-border/40"
        )}
      >
        {PRESETS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            disabled={disabled}
            onClick={() => onChange(opt.id)}
            className={cn(
              "font-medium transition-colors tabular-nums",
              band ? "rounded-[10px] px-3 py-1.5 text-[13px]" : "rounded-sm px-2.5 py-1 text-[11px]",
              value === opt.id
                ? band
                  ? "bg-white/15 text-white"
                  : "bg-card text-foreground shadow-sm ring-1 ring-inset ring-border/60"
                : band
                  ? "text-white/65 hover:text-white"
                  : "text-muted-foreground hover:text-foreground",
              disabled && "opacity-60 cursor-not-allowed"
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            className={cn(
              "inline-flex items-center gap-1.5 font-medium tabular-nums transition-colors ring-1 ring-inset",
              band ? "rounded-[12px] px-3 py-2 text-[13px]" : "rounded-md px-2.5 py-[5px] text-[11px]",
              band
                ? customActive
                  ? "bg-white/15 text-white ring-white/25"
                  : "bg-white/5 text-white/70 hover:text-white ring-white/15"
                : customActive
                  ? "bg-primary/12 text-primary ring-primary/30"
                  : "bg-muted/50 text-muted-foreground hover:text-foreground ring-border/40",
              disabled && "opacity-60 cursor-not-allowed"
            )}
          >
            <Calendar className="h-3 w-3" />
            {customActive && customRange ? shortRangeLabel(customRange) : "Custom"}
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[300px] p-3 space-y-3">
          <div>
            <p className="text-[11px] uppercase tracking-[0.12em] font-semibold text-muted-foreground">
              Custom date range
            </p>
            <p className="text-[10.5px] text-muted-foreground mt-0.5">
              Inclusive — both dates count.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[10.5px] text-muted-foreground uppercase tracking-wide">Start</span>
              <input
                type="date"
                value={draftStart}
                max={draftEnd}
                onChange={(e) => setDraftStart(e.target.value)}
                className="w-full rounded-md border border-border/70 bg-background px-2 py-1.5 text-[12px] tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10.5px] text-muted-foreground uppercase tracking-wide">End</span>
              <input
                type="date"
                value={draftEnd}
                min={draftStart}
                max={isoToday()}
                onChange={(e) => setDraftEnd(e.target.value)}
                className="w-full rounded-md border border-border/70 bg-background px-2 py-1.5 text-[12px] tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
            </label>
          </div>
          {error && (
            <p className="text-[11px] text-rose-600 dark:text-rose-300">{error}</p>
          )}
          <div className="flex items-center gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[11px]"
              onClick={() => {
                setDraftStart(isoMinusDays(30));
                setDraftEnd(isoToday());
              }}
            >
              Reset
            </Button>
            <div className="flex-1" />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[11px]"
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-7 px-2.5 text-[11px]"
              onClick={apply}
            >
              Apply
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
