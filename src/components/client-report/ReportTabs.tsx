import Link from "next/link";
import { BarChart3, Home, ListChecks } from "lucide-react";
import type { LinkFor, ReportView } from "./views";

const TABS = [
  { view: "overview", label: "Overview", Icon: Home },
  { view: "analytics", label: "Analytics", Icon: BarChart3 },
  { view: "work", label: "Work and goals", Icon: ListChecks },
] as const;

/**
 * Desktop: pill tabs at the top of the panel (the active one on the sunk fill, its icon in the accent).
 * Phones (<760px): a frosted bar fixed to the bottom, the active section marked by a short accent pill. Hidden in print.
 * Overview and Work keep the month between them; Analytics ignores it, so links to and from it carry none
 * (back from Analytics opens the default report).
 */
export function ReportTabs({ view, month, linkFor }: { view: ReportView; month?: string; linkFor: LinkFor }) {
  const href = (v: ReportView) => linkFor({ month: v === "analytics" || view === "analytics" ? undefined : month, view: v });
  return (
    <>
      <nav aria-label="Report sections" className="report-tabs hidden gap-1 px-1 pb-3 pt-1 min-[760px]:flex">
        {TABS.map(({ view: v, label, Icon }) => (
          <Link
            key={v}
            href={href(v)}
            aria-current={v === view ? "page" : undefined}
            className={`report-tab an-press flex min-h-[44px] items-center gap-2 px-4 text-[15px] font-medium${v === view ? " text-foreground" : ""}`}
          >
            <Icon className="h-4 w-4" aria-hidden />
            {label}
          </Link>
        ))}
      </nav>
      <nav
        aria-label="Report sections"
        className="report-thumb-bar fixed inset-x-0 bottom-0 z-20 flex h-[58px] min-[760px]:hidden"
        style={{ boxSizing: "content-box", paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        {TABS.map(({ view: v, label, Icon }) => (
          <Link
            key={v}
            href={href(v)}
            aria-current={v === view ? "page" : undefined}
            className={`an-press flex min-h-[44px] flex-1 flex-col items-center justify-center gap-1 text-xs${v === view ? " text-foreground" : ""}`}
          >
            <Icon className="h-5 w-5" aria-hidden />
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}
