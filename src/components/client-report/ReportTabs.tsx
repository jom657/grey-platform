import Link from "next/link";
import { BarChart3, Home, ListChecks } from "lucide-react";
import type { LinkFor, ReportView } from "./views";

const TABS = [
  { view: "overview", label: "Overview", Icon: Home },
  { view: "analytics", label: "Analytics", Icon: BarChart3 },
  { view: "work", label: "Work and goals", Icon: ListChecks },
] as const;

/**
 * Desktop: a row under the header. Phones (<760px): a fixed bottom bar. Hidden in print.
 * Overview and Work keep the month between them; Analytics ignores it, so links to and from it carry none
 * (back from Analytics opens the default report).
 */
export function ReportTabs({ view, month, linkFor }: { view: ReportView; month?: string; linkFor: LinkFor }) {
  const href = (v: ReportView) => linkFor({ month: v === "analytics" || view === "analytics" ? undefined : month, view: v });
  return (
    <>
      <nav aria-label="Report sections" className="report-tabs hidden border-b border-border bg-card px-5 sm:px-7 min-[760px]:flex">
        {TABS.map(({ view: v, label }) => {
          const active = v === view;
          return (
            <Link
              key={v}
              href={href(v)}
              aria-current={active ? "page" : undefined}
              className={`an-press -mb-px flex min-h-[44px] items-center border-b-2 px-4 text-[15px] ${active ? "border-[color:var(--report-accent)] font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
            >
              {label}
            </Link>
          );
        })}
      </nav>
      <nav aria-label="Report sections" className="report-thumb-bar fixed inset-x-0 bottom-0 z-20 flex h-[58px] border-t border-border bg-card min-[760px]:hidden" style={{ boxSizing: "content-box", paddingBottom: "env(safe-area-inset-bottom)" }}>
        {TABS.map(({ view: v, label, Icon }) => {
          const active = v === view;
          return (
            <Link
              key={v}
              href={href(v)}
              aria-current={active ? "page" : undefined}
              className={`an-press flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 border-t-2 text-xs ${active ? "border-[color:var(--report-accent)] font-semibold text-foreground" : "border-transparent text-muted-foreground"}`}
            >
              <Icon className="h-5 w-5" aria-hidden />
              {label}
            </Link>
          );
        })}
      </nav>
    </>
  );
}
