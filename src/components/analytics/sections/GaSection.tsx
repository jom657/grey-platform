import { Globe2 } from "lucide-react";
import { AnalyticsCard } from "../AnalyticsCard";
import { AreaSparkline, ShareDonut } from "../charts";
import {
  AnalyticsDataTable,
  MetricTile,
  SectionHeader,
  Subsection,
  fmtNum,
} from "../primitives";
import type { GaSection as GaSectionData } from "@/lib/magnet/detailed-types";

export function GaSection({ data }: { data: GaSectionData }) {
  return (
    <AnalyticsCard accent="primary" variant="container" className="scroll-mt-24">
      <SectionHeader
        icon={Globe2}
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
          <div className="flex flex-col gap-3 rounded-xl relative border border-border/60 dark:border-foreground/[0.08] bg-gradient-to-b from-primary/[0.03] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.07] dark:via-foreground/[0.025] dark:to-foreground/[0.012] shadow-[0_1px_2px_0_oklch(0_0_0_/_0.04),0_4px_12px_-4px_oklch(0_0_0_/_0.08)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.05)_inset,0_8px_18px_-10px_oklch(0_0_0_/_0.4)] p-3.5">
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              Sessions by channel
            </p>
            <ShareDonut
              data={data.sessionsByChannel.map((r) => ({ label: r.channel, value: r.sessions }))}
              unit="sessions"
            />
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
                { key: "u", header: "Active users", align: "right", render: (r) => fmtNum(r.active_users) },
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
            { key: "sessions", header: "Sessions", align: "right", render: (r) => fmtNum(r.sessions) },
            { key: "users", header: "Users", align: "right", render: (r) => fmtNum(r.total_users) },
            { key: "engaged", header: "Engaged sessions", align: "right", render: (r) => fmtNum(r.engaged_sessions) },
            { key: "events", header: "Events", align: "right", render: (r) => fmtNum(r.event_count) },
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
                { key: "v", header: "Views", align: "right", render: (r) => fmtNum(r.views) },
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
                { key: "c", header: "Count", align: "right", render: (r) => fmtNum(r.count) },
              ]}
            />
          </div>
        </div>
      </Subsection>
    </AnalyticsCard>
  );
}
