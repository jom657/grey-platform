"use client";

// Small pieces every tool's opened row uses.
import type { ReactNode } from "react";
import { Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The opened row's layout: what the tool does on the left, the newest items on the right. */
export function OpenedRow({ children, aside }: { children: ReactNode; aside: ReactNode }) {
  return (
    // w-0 min-w-full: a long name must not stretch the table.
    <div className="an-view-in grid w-0 min-w-full gap-x-10 gap-y-8 whitespace-normal px-1 py-4 sm:px-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-8">{children}</div>
      <div className="min-w-0">{aside}</div>
    </div>
  );
}

/** Settings in the row. In a narrow table it is only in the opened row. */
export function RowSettingsButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <Button size="sm" variant="ghost" className="hidden @xl:inline-flex" aria-label={`Settings for ${name}`} onClick={onClick}>
      <Settings aria-hidden />Settings
    </Button>
  );
}

const DOT = { good: "bg-good", warn: "bg-warn", bad: "bg-bad", none: "bg-foreground/25" } as const;

/** A state in words with a small dot, for lists. */
export function StateDot({ tone, children, className }: { tone: keyof typeof DOT; children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 align-middle text-xs text-foreground", className)}>
      <span aria-hidden className={cn("size-1.5 rounded-full", DOT[tone])} />{children}
    </span>
  );
}
