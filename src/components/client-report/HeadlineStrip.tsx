import { AnimatedNumber } from "@/components/analytics/AnimatedNumber";
import { changeText, fmtNumber } from "./format";
import type { Headline, HeadlineKey } from "@/lib/reports/client-report";

const COUNTS: readonly HeadlineKey[] = ["calls", "leads"];

// Static class names so Tailwind sees them. Three stats stack on a phone so no empty cell shows.
const COLS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-1 min-[760px]:grid-cols-3",
  4: "grid-cols-2 min-[760px]:grid-cols-4",
};

/** The headline numbers as one divided box. Nothing renders when there are none; a decline is quiet, never red. */
export function HeadlineStrip({ headline }: { headline: Headline[] }) {
  if (headline.length === 0) return null;
  return (
    <div className={`grid gap-px overflow-hidden rounded-2xl border border-border bg-border ${COLS[headline.length] ?? COLS[4]}`}>
      {headline.map((h) => {
        const change = changeText(h.value, h.prev, COUNTS.includes(h.key) ? "count" : "percent");
        return (
          <div key={h.key} data-stat={h.key} className="bg-card p-4 sm:p-5">
            <p className="text-sm text-muted-foreground">{h.label}</p>
            <p className="mt-1 text-4xl font-semibold tabular-nums text-foreground">
              <AnimatedNumber value={fmtNumber(h.value)} />
            </p>
            {change.text && (
              <p className={`mt-1 text-sm ${change.good === true ? "font-medium text-[color:var(--report-accent)]" : "text-muted-foreground"}`}>{change.text}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
