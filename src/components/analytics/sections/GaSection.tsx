import { AnalyticsCard } from "../AnalyticsCard";
import { AreaSparkline, ShareDonut } from "../charts";
import {
  AnalyticsDataTable,
  MetricCell,
  MetricTile,
  SectionHeader,
  Subsection,
  fmtNum,
} from "../primitives";
import { PLATFORM_LOGOS } from "@/lib/analytics/platform-logos";
import type { GaSection as GaSectionData } from "@/lib/magnet/detailed-types";

export function GaSection({ data }: { data: GaSectionData }) {
  return (
    <AnalyticsCard accent="primary" variant="container" className="scroll-mt-24">
      <SectionHeader
        iconImage={PLATFORM_LOGOS.ga.url}
        title="Google Analytics"
        subtitle="Users, sessions, channels, geography, top pages"
      />

      <Subsection label="Headline metrics" hint="vs equal-length prior period">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <MetricTile
            label="Active users"
            accent="primary"
            value={fmtNum(data.summary.activeUsers)}
            prior={data.priorSummary ? fmtNum(data.priorSummary.activeUsers) : undefined}
            currentRaw={data.summary.activeUsers}
            priorRaw={data.priorSummary?.activeUsers}
          />
          <MetricTile
            label="New users"
            accent="primary"
            value={fmtNum(data.summary.newUsers)}
            prior={data.priorSummary ? fmtNum(data.priorSummary.newUsers) : undefined}
            currentRaw={data.summary.newUsers}
            priorRaw={data.priorSummary?.newUsers}
          />
          <MetricTile
            label="Total users"
            accent="primary"
            value={fmtNum(data.summary.totalUsers)}
            prior={data.priorSummary ? fmtNum(data.priorSummary.totalUsers) : undefined}
            currentRaw={data.summary.totalUsers}
            priorRaw={data.priorSummary?.totalUsers}
          />
          <MetricTile
            label="Events"
            accent="amber"
            value={fmtNum(data.summary.eventCount)}
            prior={data.priorSummary ? fmtNum(data.priorSummary.eventCount) : undefined}
            currentRaw={data.summary.eventCount}
            priorRaw={data.priorSummary?.eventCount}
          />
        </div>
      </Subsection>

      {data.keyMetricsDaily.length > 0 && (
        <Subsection
          wrap
          label="Daily active users"
          hint={<>Total: <span className="font-semibold text-foreground/80 tabular-nums">{fmtNum(data.summary.activeUsers)}</span></>}
        >
          <AreaSparkline
            buckets={data.keyMetricsDaily.map((d) => ({ date: d.date, value: d.active_users }))}
            comparison={data.dailyPriorActiveUsers}
            accent="text-primary"
            label="ga-active"
          />
        </Subsection>
      )}

      <Subsection label="Channels & geography">
        <div className="grid gap-4 lg:grid-cols-2 items-start">
          <div className="flex flex-col gap-2">
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              Sessions by channel
            </p>
            <div className="analytics-subcard rounded-xl relative border border-border/60 dark:border-foreground/[0.08] bg-gradient-to-b from-primary/[0.03] via-card to-card shadow-[0_1px_2px_0_oklch(0_0_0_/_0.04),0_4px_12px_-4px_oklch(0_0_0_/_0.08)] p-3.5">
              <ShareDonut
                data={data.sessionsByChannel.map((r) => ({ label: r.channel, value: r.sessions }))}
                unit="sessions"
              />
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              Top countries
            </p>
            <AnalyticsDataTable
              rows={data.usersByCountry}
              emptyMessage="No geography data."
              columns={[
                { key: "c", header: "Country", render: (r) => r.country },
                { key: "u", header: "Active users", align: "right", render: (r) => <MetricCell value={r.active_users} prior={r.activeUsersPrior} format="number" /> },
              ]}
            />
          </div>
        </div>
      </Subsection>

      <Subsection label="Top source / medium">
        <AnalyticsDataTable
          rows={data.sourceMedium}
          emptyMessage="No source / medium data."
          columns={[
            {
              key: "sm",
              header: "Source / medium",
              render: (r) => (
                <span className="truncate inline-block max-w-[240px]" title={r.source_medium}>
                  {r.source_medium}
                </span>
              ),
            },
            { key: "sessions", header: "Sessions", align: "right", render: (r) => <MetricCell value={r.sessions} prior={r.sessionsPrior} format="number" /> },
            { key: "users", header: "Users", align: "right", render: (r) => <MetricCell value={r.total_users} prior={r.totalUsersPrior} format="number" /> },
            { key: "engaged", header: "Engaged sessions", align: "right", render: (r) => <MetricCell value={r.engaged_sessions} prior={r.engagedSessionsPrior} format="number" /> },
            { key: "events", header: "Events", align: "right", render: (r) => <MetricCell value={r.event_count} prior={r.eventCountPrior} format="number" /> },
          ]}
        />
      </Subsection>

      <Subsection label="Top pages & events">
        <div className="grid gap-4 lg:grid-cols-2 items-start">
          <div className="flex flex-col gap-2">
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              Top pages
            </p>
            <AnalyticsDataTable
              rows={data.topPages}
              emptyMessage="No page data."
              columns={[
                {
                  key: "p",
                  header: "Page title",
                  render: (r) => (
                    <span className="truncate inline-block max-w-[280px]" title={r.page_title}>
                      {r.page_title}
                    </span>
                  ),
                },
                { key: "v", header: "Views", align: "right", render: (r) => <MetricCell value={r.views} prior={r.viewsPrior} format="number" /> },
              ]}
            />
          </div>
          <div className="flex flex-col gap-2">
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              Top events
            </p>
            <AnalyticsDataTable
              rows={data.topEvents}
              emptyMessage="No event data."
              columns={[
                { key: "e", header: "Event name", render: (r) => r.event_name },
                { key: "c", header: "Count", align: "right", render: (r) => <MetricCell value={r.count} prior={r.countPrior} format="number" /> },
              ]}
            />
          </div>
        </div>
      </Subsection>
    </AnalyticsCard>
  );
}
