import Link from "next/link";
import { ClientAnalyticsBody } from "./ClientAnalyticsBody";
import { CLIENT_SOURCE_LABELS, CLIENT_WINDOWS } from "./client-sources";
import type { ClientSource, ClientWindow, LinkFor } from "./views";
import type { ClientLiveAnalytics } from "@/lib/reports/live-analytics";

/**
 * The client's Analytics view: the agency's own one-client analytics (live from the store, not the
 * month's report), with source tabs and the period as plain links. No verdict, no explanations,
 * nothing that links into the agency's pages. `print` (the all-views PDF) drops the tabs and chips.
 */
export function ClientAnalyticsView({
  data,
  source,
  window,
  linkFor,
  print = false,
}: {
  data: ClientLiveAnalytics | null;
  source: ClientSource;
  window: ClientWindow;
  linkFor: LinkFor;
  print?: boolean;
}) {
  if (!data) {
    return <p className="rounded-2xl border border-border bg-card px-5 py-10 text-center text-sm text-muted-foreground">No data yet</p>;
  }
  const active = data.sources.includes(source) ? source : "overview";
  return (
    <div className="analytics-stage grid gap-5">
      {print ? (
        <div>
          <h2 className="text-lg font-semibold text-foreground">Analytics</h2>
          <p className="text-sm text-muted-foreground">{data.windowLabel}</p>
        </div>
      ) : (
        <div className="report-tool flex flex-wrap items-end gap-x-4 gap-y-2 border-b border-border">
          {data.sources.length > 1 && (
            <nav aria-label="Analytics sources" className="-mb-px flex min-w-0 flex-1 overflow-x-auto">
              {data.sources.map((s) => (
                <Link
                  key={s}
                  href={linkFor({ view: "analytics", source: s, window })}
                  aria-current={s === active ? "page" : undefined}
                  className={`an-press flex min-h-[44px] shrink-0 items-center whitespace-nowrap border-b-2 px-3 text-sm ${s === active ? "border-[color:var(--report-accent)] font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
                >
                  {CLIENT_SOURCE_LABELS[s]}
                </Link>
              ))}
            </nav>
          )}
          {/* Map scans aren't a date range: no period on Map Tracker. */}
          {active !== "map" && (
          <nav aria-label="Period" className="ml-auto flex items-center gap-1 pb-1.5">
            {CLIENT_WINDOWS.map((w) => (
              <Link
                key={w.window}
                href={linkFor({ view: "analytics", source: active, window: w.window })}
                aria-current={w.window === window ? "page" : undefined}
                className={`an-press flex min-h-[44px] items-center rounded-full px-3 text-sm ${w.window === window ? "bg-muted font-semibold text-foreground" : "text-muted-foreground hover:text-foreground"}`}
              >
                {w.label}
              </Link>
            ))}
          </nav>
          )}
        </div>
      )}
      <ClientAnalyticsBody data={data} source={active} mapHref={print ? undefined : linkFor({ view: "analytics", source: "map", window })} />
    </div>
  );
}
