import { AnalyticsCard } from "../AnalyticsCard";
import { AreaSparkline, ShareDonut } from "../charts";
import {
  AnalyticsDataTable,
  BarRow,
  MetricTile,
  SectionHeader,
  Subsection,
  fmtDuration,
  fmtNum,
} from "../primitives";
import { PLATFORM_LOGOS } from "@/lib/analytics/platform-logos";
import type { GhlCallsSection as GhlCallsSectionData } from "@/lib/magnet/detailed-types";

export function GhlCallsSection({ data }: { data: GhlCallsSectionData }) {
  const max = (rows: { count: number }[]) => Math.max(...rows.map((r) => r.count), 1);
  const statusMax = max(data.byStatus);

  return (
    <AnalyticsCard accent="rose" variant="container" className="scroll-mt-24">
      <SectionHeader
        iconImage={PLATFORM_LOGOS.ghl.url}
        title="GHL Calls"
        subtitle={`${fmtNum(data.summary.total)} call${data.summary.total === 1 ? "" : "s"} logged`}
      />

      <Subsection label="Headline metrics" hint="vs equal-length prior period">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <MetricTile
            label="Total calls"
            accent="rose"
            value={fmtNum(data.summary.total)}
            prior={data.priorSummary ? fmtNum(data.priorSummary.total) : undefined}
            currentRaw={data.summary.total}
            priorRaw={data.priorSummary?.total}
          />
          <MetricTile
            label="Total talk time"
            accent="rose"
            value={fmtDuration(data.summary.totalDurationSeconds)}
            prior={data.priorSummary ? fmtDuration(data.priorSummary.totalDurationSeconds) : undefined}
            currentRaw={data.summary.totalDurationSeconds}
            priorRaw={data.priorSummary?.totalDurationSeconds}
          />
          <MetricTile
            label="Avg duration"
            accent="rose"
            value={fmtDuration(data.summary.avgDurationSeconds)}
            prior={data.priorSummary ? fmtDuration(data.priorSummary.avgDurationSeconds) : undefined}
            currentRaw={data.summary.avgDurationSeconds}
            priorRaw={data.priorSummary?.avgDurationSeconds}
          />
          <MetricTile label="Statuses" accent="neutral" value={fmtNum(data.byStatus.length)} />
        </div>
      </Subsection>

      {data.daily.length > 0 && (
        <Subsection
          wrap
          label="Daily call volume"
          hint={<>Total: <span className="font-semibold text-foreground/80 tabular-nums">{fmtNum(data.summary.total)}</span></>}
        >
          <AreaSparkline
            buckets={data.daily.map((d) => ({ date: d.date, value: d.count }))}
            comparison={data.dailyPrior}
            accent="text-rose-500"
            label="ghl-calls-daily"
          />
        </Subsection>
      )}

      <Subsection label="Breakdowns">
        <div className="grid gap-4 lg:grid-cols-2 items-start">
          <div className="flex flex-col gap-3 analytics-subcard rounded-xl relative border border-border/60 dark:border-foreground/[0.08] bg-gradient-to-b from-primary/[0.03] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.07] dark:via-foreground/[0.025] dark:to-foreground/[0.012] shadow-[0_1px_2px_0_oklch(0_0_0_/_0.04),0_4px_12px_-4px_oklch(0_0_0_/_0.08)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.05)_inset,0_8px_18px_-10px_oklch(0_0_0_/_0.4)] p-3.5">
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              Direction split
            </p>
            <ShareDonut
              data={data.byDirection.map((r) => ({ label: r.direction, value: r.count }))}
              unit="calls"
              accent="rose"
            />
          </div>
          <div className="flex flex-col gap-3 analytics-subcard rounded-xl relative border border-border/60 dark:border-foreground/[0.08] bg-gradient-to-b from-primary/[0.03] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.07] dark:via-foreground/[0.025] dark:to-foreground/[0.012] shadow-[0_1px_2px_0_oklch(0_0_0_/_0.04),0_4px_12px_-4px_oklch(0_0_0_/_0.08)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.05)_inset,0_8px_18px_-10px_oklch(0_0_0_/_0.4)] p-3.5">
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              By call status
            </p>
            <div className="space-y-2">
              {data.byStatus.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">No data.</p>
              ) : (
                data.byStatus.map((r) => (
                  <BarRow
                    key={r.call_status}
                    label={r.call_status}
                    value={r.count}
                    pct={r.count / statusMax}
                    barClass="bg-gradient-to-r from-rose-500/40 to-rose-500"
                  />
                ))
              )}
            </div>
          </div>
        </div>
      </Subsection>

      <Subsection label="Recent calls">
        <AnalyticsDataTable
          rows={data.recent}
          emptyMessage="No calls in this window."
          columns={[
            {
              key: "time",
              header: "Time",
              render: (r) => (
                <span className="text-muted-foreground tabular-nums">
                  {r.event_time.replace("T", " ").slice(0, 16)}
                </span>
              ),
            },
            { key: "contact", header: "Contact", render: (r) => <span className="font-medium">{r.contact_name ?? r.contact_phone ?? "—"}</span> },
            { key: "phone", header: "Phone", render: (r) => <span className="tabular-nums text-foreground/80">{r.contact_phone ?? "—"}</span> },
            { key: "direction", header: "Direction", render: (r) => r.direction ?? "—" },
            { key: "status", header: "Status", render: (r) => r.call_status ?? "—" },
            {
              key: "duration",
              header: "Duration",
              align: "right",
              render: (r) => fmtDuration(r.duration_seconds),
            },
            {
              key: "from",
              header: "From",
              render: (r) => <span className="tabular-nums text-foreground/75">{r.from_number ?? "—"}</span>,
            },
            {
              key: "to",
              header: "To",
              render: (r) => <span className="tabular-nums text-foreground/75">{r.to_number ?? "—"}</span>,
            },
            {
              key: "number",
              header: "Number / line",
              render: (r) => r.number_name ?? "—",
            },
          ]}
        />
      </Subsection>
    </AnalyticsCard>
  );
}
