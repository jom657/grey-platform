"use client";

import { Check, X, HelpCircle, Sparkles } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { PhotoChecklist, ChecklistState } from "@/lib/photos/checklist";

const CHIP: Record<ChecklistState, string> = {
  ok: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25",
  fallback: "bg-sky-500/12 text-sky-600 dark:text-sky-300 ring-sky-500/25",
  missing: "bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-rose-500/25",
  unknown: "bg-muted text-muted-foreground ring-border/60",
};
const ICON = { ok: Check, fallback: Sparkles, missing: X, unknown: HelpCircle };

/** One chip per setup item; optional items that are missing render muted, not red. */
export function ChecklistChips({ checklist, compact }: { checklist: PhotoChecklist; compact?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1">
      {checklist.items.map((it) => {
        const state: ChecklistState = !it.required && it.state === "missing" ? "unknown" : it.state;
        const Icon = ICON[state];
        return (
          <Tooltip key={it.key}>
            <TooltipTrigger asChild>
              <span
                aria-label={`${it.label}: ${state}`}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${CHIP[state]}`}
              >
                <Icon className="h-3 w-3" />
                {compact ? it.label.split(" ")[0] : it.label}
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-[260px]">
              <p className="font-semibold">{it.label}</p>
              <p>{it.hint}</p>
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
