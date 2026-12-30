"use client";

// A client's row on the SEO Fixes page, opened: what is still missing, the open fixes with the most to
// gain, and what the done ones changed. A fix opens in the shared fix panel.
import Link from "next/link";
import { ChevronRight, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LiveChip, TYPE_LABEL, fmtSigned, pathOf } from "@/components/tools/seo-fixes/fix-shared";
import type { SeoClientInsight } from "@/lib/tool-pages/seo-insights";
import type { SeoClientToolRow } from "@/lib/tool-pages/seo-fixes";
import { cn } from "@/lib/utils";
import { dateText } from "../ActivityChart";
import { OpenedRow } from "../opened-row";
import { SetupSteps } from "../SetupSteps";
import { formatRunTime } from "../ToolClientsTable";

export const clicksTone = (n: number) => (n > 0 ? "text-good" : n < 0 ? "text-bad" : "text-muted-foreground");

export function SeoClientPanel({ row, insight, canWrite, onFix, onSettings }: {
  row: SeoClientToolRow;
  insight: SeoClientInsight;
  canWrite: boolean;
  onFix: (id: string) => void;
  /** Our team only: the cap is set there. */
  onSettings?: () => void;
}) {
  const { top, open, done } = insight;
  const scan = !row.enabled
    ? "The weekly scan is off for this client."
    : row.status === "setup"
      ? "The weekly scan starts once Search Console is connected."
      : `Each scan suggests up to ${row.cap} ${row.cap === 1 ? "fix" : "fixes"}.${row.next ? ` Next scan: ${formatRunTime(row.next)}.` : ""}`;
  return (
    <OpenedRow
      aside={
        <section className="space-y-3">
          <h3 className="text-base font-semibold text-foreground">What done fixes changed</h3>
          {done.length === 0 ? (
            <p className="text-sm text-muted-foreground">Mark a fix done and its result shows here about 5 weeks later.</p>
          ) : (
            <>
              <ul className="-mx-2">
                {done.map((f) => (
                  <li key={f.id}>
                    <button
                      type="button"
                      onClick={() => onFix(f.id)}
                      className="flex w-full items-start gap-3 rounded-lg px-2 py-2 text-left outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-foreground">{pathOf(f.pageUrl)}</span>
                        <span className="block text-xs text-muted-foreground">{TYPE_LABEL[f.type]}, done {f.doneAt ? dateText(f.doneAt.slice(0, 10)) : ""}</span>
                      </span>
                      {typeof f.result?.deltaClicks === "number" ? (
                        <span className={cn("shrink-0 text-sm font-semibold tabular-nums", clicksTone(f.result.deltaClicks))}>
                          {fmtSigned(f.result.deltaClicks)} <span className="text-xs font-normal text-muted-foreground">clicks</span>
                        </span>
                      ) : f.liveCheck ? (
                        <LiveChip state={f.liveCheck} />
                      ) : (
                        <span className="shrink-0 text-xs text-muted-foreground">Not measured yet</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">Google clicks in the 28 days after, against the 28 days before.</p>
            </>
          )}
        </section>
      }
    >
      {row.status === "setup" && row.fixHref ? (
        <SetupSteps
          before="fixes can be found"
          canWrite={canWrite}
          steps={[{
            key: "gsc",
            done: false,
            text: "Connect the client's Search Console",
            hint: "The scan reads which pages lose clicks from it.",
            action: <Button asChild size="sm" variant="outline"><Link href={row.fixHref}>Open setup</Link></Button>,
          }]}
        />
      ) : null}
      <section className="space-y-3">
        <h3 className="text-base font-semibold text-foreground">{open === 0 ? "No open fixes" : "Biggest open fixes"}</h3>
        {open === 0 ? null : (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {top.map((f) => (
              <li key={f.id}>
                <button
                  type="button"
                  onClick={() => onFix(f.id)}
                  className="group/fix flex w-full items-center gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">{pathOf(f.pageUrl)}</span>
                    <span className="block truncate text-sm text-muted-foreground">{TYPE_LABEL[f.type]}{f.query ? ` for "${f.query}"` : ""}</span>
                    {f.gainLabel ? <span className="block text-xs text-foreground sm:hidden">{f.gainLabel}</span> : null}
                  </span>
                  {f.gainLabel ? <span className="hidden shrink-0 text-sm font-medium tabular-nums text-foreground sm:block">{f.gainLabel}</span> : null}
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-hover/fix:translate-x-0.5 motion-reduce:transition-none" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="max-w-[62ch] text-sm text-muted-foreground">{scan}</p>
        {open > top.length ? (
          <Button asChild size="sm" variant="outline"><Link href="/portal/tools/seo-fixes?tab=review">See every open fix</Link></Button>
        ) : null}
      </section>
      {onSettings ? <Button size="sm" variant="outline" onClick={onSettings}><Settings aria-hidden />Change settings</Button> : null}
    </OpenedRow>
  );
}
