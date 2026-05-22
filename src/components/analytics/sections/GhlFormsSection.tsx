import { AnalyticsCard } from "../AnalyticsCard";
import { AreaSparkline } from "../charts";
import {
  AnalyticsDataTable,
  BarRow,
  MetricTile,
  SectionHeader,
  Subsection,
  fmtNum,
} from "../primitives";
import { PLATFORM_LOGOS } from "@/lib/analytics/platform-logos";
import type { GhlFormsSection as GhlFormsSectionData } from "@/lib/magnet/detailed-types";

export function GhlFormsSection({ data }: { data: GhlFormsSectionData }) {
  const max = (rows: { count: number }[]) => Math.max(...rows.map((r) => r.count), 1);
  const ftMax = max(data.byFormType);
  const smMax = max(data.bySourceMedium);
  const pvMax = max(data.byPageVisitType);

  return (
    <AnalyticsCard accent="primary" variant="container" className="scroll-mt-24">
      <SectionHeader
        iconImage={PLATFORM_LOGOS.ghl.url}
        title="GHL Form Submissions"
        subtitle={`${fmtNum(data.summary.total)} submission${data.summary.total === 1 ? "" : "s"} in window`}
      />

      <Subsection label="Headline metrics" hint="vs equal-length prior period">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <MetricTile
            label="Total submissions"
            accent="primary"
            value={fmtNum(data.summary.total)}
            prior={data.priorSummary ? fmtNum(data.priorSummary.total) : undefined}
            currentRaw={data.summary.total}
            priorRaw={data.priorSummary?.total}
          />
          <MetricTile label="Form types" accent="neutral" value={fmtNum(data.byFormType.length)} />
          <MetricTile label="Source/medium combos" accent="neutral" value={fmtNum(data.bySourceMedium.length)} />
          <MetricTile label="Mediums" accent="neutral" value={fmtNum(data.byMedium.length)} />
        </div>
      </Subsection>

      {data.daily.length > 0 && (
        <Subsection
          wrap
          label="Daily submissions"
          hint={<>Total: <span className="font-semibold text-foreground/80 tabular-nums">{fmtNum(data.summary.total)}</span></>}
        >
          <AreaSparkline
            buckets={data.daily.map((d) => ({ date: d.date, value: d.count }))}
            comparison={data.dailyPrior}
            accent="text-primary"
            label="ghl-forms-daily"
          />
        </Subsection>
      )}

      <Subsection label="Breakdowns">
        <div className="grid gap-4 lg:grid-cols-3 items-start">
          <div className="flex flex-col gap-3 analytics-subcard rounded-xl relative border border-border/60 dark:border-foreground/[0.08] bg-gradient-to-b from-primary/[0.03] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.07] dark:via-foreground/[0.025] dark:to-foreground/[0.012] shadow-[0_1px_2px_0_oklch(0_0_0_/_0.04),0_4px_12px_-4px_oklch(0_0_0_/_0.08)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.05)_inset,0_8px_18px_-10px_oklch(0_0_0_/_0.4)] p-3.5">
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              By form type
            </p>
            <div className="space-y-2">
              {data.byFormType.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">No data.</p>
              ) : (
                data.byFormType.map((r) => (
                  <BarRow
                    key={r.form_type}
                    label={r.form_type}
                    value={r.count}
                    pct={r.count / ftMax}
                    barClass="bg-gradient-to-r from-primary/40 to-primary"
                  />
                ))
              )}
            </div>
          </div>
          <div className="flex flex-col gap-3 analytics-subcard rounded-xl relative border border-border/60 dark:border-foreground/[0.08] bg-gradient-to-b from-primary/[0.03] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.07] dark:via-foreground/[0.025] dark:to-foreground/[0.012] shadow-[0_1px_2px_0_oklch(0_0_0_/_0.04),0_4px_12px_-4px_oklch(0_0_0_/_0.08)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.05)_inset,0_8px_18px_-10px_oklch(0_0_0_/_0.4)] p-3.5">
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              By source / medium
            </p>
            <div className="space-y-2">
              {data.bySourceMedium.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">No data.</p>
              ) : (
                data.bySourceMedium.map((r) => (
                  <BarRow
                    key={r.label}
                    label={r.label}
                    value={r.count}
                    pct={r.count / smMax}
                    barClass="bg-gradient-to-r from-primary/30 to-primary/80"
                  />
                ))
              )}
            </div>
          </div>
          <div className="flex flex-col gap-3 analytics-subcard rounded-xl relative border border-border/60 dark:border-foreground/[0.08] bg-gradient-to-b from-primary/[0.03] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.07] dark:via-foreground/[0.025] dark:to-foreground/[0.012] shadow-[0_1px_2px_0_oklch(0_0_0_/_0.04),0_4px_12px_-4px_oklch(0_0_0_/_0.08)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.05)_inset,0_8px_18px_-10px_oklch(0_0_0_/_0.4)] p-3.5">
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              Page visit type
            </p>
            <div className="space-y-2">
              {data.byPageVisitType.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">No data.</p>
              ) : (
                data.byPageVisitType.map((r) => (
                  <BarRow
                    key={r.page_visit_type}
                    label={r.page_visit_type}
                    value={r.count}
                    pct={r.count / pvMax}
                    barClass="bg-gradient-to-r from-primary/25 to-primary/65"
                  />
                ))
              )}
            </div>
          </div>
        </div>
      </Subsection>

      <Subsection label="Recent submissions">
        <AnalyticsDataTable
          rows={data.recent}
          emptyMessage="No form submissions in this window."
          columns={[
            { key: "date", header: "Date", render: (r) => <span className="text-muted-foreground tabular-nums">{r.created_date}</span> },
            { key: "name", header: "Name", render: (r) => <span className="font-medium">{r.full_name ?? "—"}</span> },
            { key: "form_type", header: "Form", render: (r) => r.form_type ?? "—" },
            { key: "source", header: "Source", render: (r) => r.source ?? "—" },
            { key: "medium", header: "Medium", render: (r) => r.medium ?? "—" },
            {
              key: "page_url",
              header: "Page",
              render: (r) =>
                r.page_url ? (
                  <span className="text-foreground/75 truncate inline-block max-w-[280px]" title={r.page_url}>
                    {r.page_url.replace(/^https?:\/\/[^/]+/, "")}
                  </span>
                ) : (
                  "—"
                ),
            },
            { key: "page_visit_type", header: "Visit type", render: (r) => r.page_visit_type ?? "—" },
          ]}
        />
      </Subsection>
    </AnalyticsCard>
  );
}
