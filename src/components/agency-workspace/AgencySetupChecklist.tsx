// "Get this agency ready" on the team's agency page: the three setup steps in
// order, each with the one button that fixes it. All done: a single line.
import Link from "next/link";
import { Check, CircleCheck } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SetupStep } from "@/lib/agency-workspace/setup-steps";
import { opensAgency } from "@/lib/agencies/constants";

export function AgencySetupChecklist({ steps }: { steps: SetupStep[] }) {
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) {
    return (
      <div role="status" className="flex items-center gap-2 rounded-2xl border border-border bg-card px-5 py-3.5 text-sm text-foreground">
        <CircleCheck className="h-4 w-4 shrink-0 text-good" aria-hidden />
        This agency is ready: logins connected, every client linked and a report day set.
      </div>
    );
  }
  // The first unfinished step is the one to do now; it carries the strong button.
  const current = steps.findIndex((s) => !s.done);

  return (
    <section aria-labelledby="setup-title" className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="setup-title" className="text-base font-semibold text-foreground">Get this agency ready</h2>
        <span className="text-xs tabular-nums text-muted-foreground">{done} of {steps.length} done</span>
      </div>
      <div className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        <span className="bg-good transition-[width]" style={{ width: `${(done / steps.length) * 100}%` }} />
      </div>
      <ol className="mt-2 divide-y divide-border">
        {steps.map((step, i) => {
          const isCurrent = i === current;
          return (
            <li key={step.key} className="flex gap-3 py-3.5">
              <span
                aria-hidden
                className={cn(
                  "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                  step.done && "bg-[var(--good-soft)] text-good",
                  !step.done && isCurrent && "bg-primary text-primary-foreground",
                  !step.done && !isCurrent && "border border-border text-muted-foreground",
                )}
              >
                {step.done ? <Check className="h-3.5 w-3.5" /> : i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                  <div className="min-w-0">
                    <p className={cn("text-sm font-medium", step.done ? "text-muted-foreground" : "text-foreground")}>
                      {step.title}
                      <span className="sr-only">{step.done ? " (done)" : " (to do)"}</span>
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{step.detail}</p>
                  </div>
                  {step.action && (
                    <Link
                      href={step.action.href}
                      prefetch={opensAgency(step.action.href) ? false : undefined}
                      className={cn(buttonVariants({ size: "sm", variant: isCurrent ? "default" : "outline" }), "rounded-full")}
                    >
                      {step.action.label}
                    </Link>
                  )}
                </div>
                {/* Per-client fixes only for the step to do now: the client table below has the rest. */}
                {isCurrent && step.items.length > 0 && (
                  <ul className="mt-2.5 space-y-2">
                    {step.items.map((item, j) => (
                      <li
                        key={item.action.href}
                        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 rounded-xl bg-muted/50 px-3 py-2"
                      >
                        <span className="min-w-0 text-sm text-foreground">{item.text}</span>
                        <Link
                          href={item.action.href}
                          prefetch={opensAgency(item.action.href) ? false : undefined}
                          className={cn(
                            buttonVariants({ size: "sm", variant: isCurrent && j === 0 ? "default" : "outline" }),
                            "h-8 rounded-full",
                          )}
                        >
                          {item.action.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
