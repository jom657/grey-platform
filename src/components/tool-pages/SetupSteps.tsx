"use client";

// What a client still needs before a tool can work for it, in the opened row.
import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export type SetupStep = {
  key: string;
  done: boolean;
  text: string;
  /** Shown while it isn't done. */
  hint?: string;
  /** Shown while it isn't done, to someone who can change it. */
  action?: ReactNode;
};

export function SetupSteps({ steps, before, canWrite }: {
  steps: SetupStep[];
  /** Ends "2 steps left before", e.g. "replies can go out". */
  before: string;
  canWrite: boolean;
}) {
  const left = steps.filter((s) => !s.done).length;
  return (
    <section className="space-y-3">
      <h3 className="text-base font-semibold text-foreground">{left === 1 ? "One step left" : `${left} steps left`} before {before}</h3>
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {steps.map((s) => (
          <li key={s.key} className="flex items-center gap-3 px-4 py-3">
            <span
              aria-hidden
              className={cn("flex size-5 shrink-0 items-center justify-center rounded-full", s.done ? "bg-good text-white dark:text-background" : "border-2 border-warn")}
            >
              {s.done ? <Check className="size-3.5" strokeWidth={3} /> : null}
            </span>
            <span className="min-w-0 flex-1">
              <span className={cn("block text-sm font-medium", s.done ? "text-muted-foreground" : "text-foreground")}>
                <span className="sr-only">{s.done ? "Done: " : "Still to do: "}</span>
                {s.text}
              </span>
              {!s.done && s.hint ? <span className="block text-sm text-muted-foreground">{s.hint}</span> : null}
            </span>
            {!s.done && canWrite ? s.action : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
