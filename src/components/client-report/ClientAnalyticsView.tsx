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
    return <p className="report-card py-12 text-center text-sm text-muted-foreground">No data yet</p>;
  }
  const active = data.sources.includes(source) ? source : "overview";
  return (
    <div className="analytics-stage grid grid-cols-1 gap-4 [&>*]:min-w-0">
      {print ? (
        <div className="px-2 pt-2">
          <h2 className="text-lg font-semibold text-foreground">Analytics</h2>
          <p className="text-sm text-muted-foreground">{data.windowLabel}</p>
        </div>
      ) : (
        <div className="report-tool flex flex-col gap-2 min-[900px]:flex-row min-[900px]:items-center min-[900px]:gap-4">
          {data.sources.length > 1 && (
            <nav aria-label="Analytics sources" className="report-scroll-x min-w-0 gap-1 pr-6 min-[900px]:flex-1">
              {data.sources.map((s) => (
                <Link
                  key={s}
                  href={linkFor({ view: "analytics", source: s, window })}
                  aria-current={s === active ? "page" : undefined}
                  className={`report-tab an-press flex min-h-[44px] shrink-0 items-center whitespace-nowrap px-3.5 text-sm font-medium${s === active ? " text-foreground" : ""}`}
                >
                  {CLIENT_SOURCE_LABELS[s]}
                </Link>
              ))}
            </nav>
          )}
          {/* Map scans aren't a date range: no period on Map Tracker. */}
          {active !== "map" && (
            <nav aria-label="Period" className="report-segment flex items-center min-[900px]:ml-auto">
              {CLIENT_WINDOWS.map((w) => (
                <Link
                  key={w.window}
                  href={linkFor({ view: "analytics", source: active, window: w.window })}
                  aria-current={w.window === window ? "page" : undefined}
                  className={`an-press flex min-h-[44px] flex-1 items-center justify-center whitespace-nowrap px-4 text-sm min-[900px]:flex-none${w.window === window ? " text-foreground" : ""}`}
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
