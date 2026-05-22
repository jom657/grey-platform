import { AnalyticsCard } from "../AnalyticsCard";
import { DualLineChart, ShareDonut } from "../charts";
import {
  AnalyticsDataTable,
  MetricCell,
  MetricTile,
  SectionHeader,
  Subsection,
  fmtDecimal,
  fmtNum,
  fmtPct,
} from "../primitives";
import { PLATFORM_LOGOS } from "@/lib/analytics/platform-logos";
import type { GscSection as GscSectionData } from "@/lib/magnet/detailed-types";

export function GscSection({ data }: { data: GscSectionData }) {
  const s = data.summary;
  const p = data.priorSummary;
  return (
    <AnalyticsCard accent="accent" variant="container" className="scroll-mt-24">
      <SectionHeader
        iconImage={PLATFORM_LOGOS.gsc.url}
        title="Google Search Console"
        subtitle="Organic surface — queries, pages, devices"
      />

      <Subsection label="Headline metrics" hint="vs equal-length prior period">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <MetricTile label="Clicks" accent="primary" value={fmtNum(s.clicks)} prior={p ? fmtNum(p.clicks) : undefined} currentRaw={s.clicks} priorRaw={p?.clicks} />
          <MetricTile label="Impressions" accent="sky" value={fmtNum(s.impressions)} prior={p ? fmtNum(p.impressions) : undefined} currentRaw={s.impressions} priorRaw={p?.impressions} />
          <MetricTile label="Avg CTR" accent="emerald" value={fmtPct(s.ctr, 2)} prior={p ? fmtPct(p.ctr, 2) : undefined} currentRaw={s.ctr} priorRaw={p?.ctr} />
          <MetricTile label="Avg position" accent="accent" value={fmtDecimal(s.avgPosition, 1)} prior={p ? fmtDecimal(p.avgPosition, 1) : undefined} currentRaw={s.avgPosition} priorRaw={p?.avgPosition} positiveIsGood={false} />
        </div>
      </Subsection>

      {data.daily.length > 0 && (
        <Subsection wrap label="Daily clicks vs impressions">
          <DualLineChart
            data={data.daily.map((d) => ({ date: d.date, a: d.clicks, b: d.impressions }))}
            aLabel="Clicks"
            bLabel="Impressions"
            aAccent="text-primary"
            bAccent="text-amber-500"
          />
        </Subsection>
      )}

      <Subsection label="Top queries & pages">
        <div className="grid gap-4 lg:grid-cols-2 items-start">
          <div className="flex flex-col gap-2">
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              Top queries
            </p>
            <AnalyticsDataTable
              rows={data.topQueries}
              emptyMessage="No query-level data."
              columns={[
                {
                  key: "q",
                  header: "Query",
                  render: (r) => (
                    <span className="truncate inline-block max-w-[240px]" title={r.query}>
                      {r.query}
                    </span>
                  ),
                },
                { key: "clicks", header: "Clicks", align: "right", render: (r) => <MetricCell value={r.clicks} prior={r.clicksPrior} format="number" /> },
                { key: "impr", header: "Impr.", align: "right", render: (r) => <MetricCell value={r.impressions} prior={r.impressionsPrior} format="number" /> },
                { key: "ctr", header: "CTR", align: "right", render: (r) => <MetricCell value={r.ctr} prior={r.ctrPrior} format="pct" digits={1} /> },
                // Position: lower rank = better, so positiveIsGood=false.
                { key: "pos", header: "Pos.", align: "right", render: (r) => <MetricCell value={r.position} prior={r.positionPrior} format="decimal" digits={1} positiveIsGood={false} /> },
              ]}
            />
          </div>
          <div className="flex flex-col gap-2">
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              Top pages
            </p>
            <AnalyticsDataTable
              rows={data.topPages}
              emptyMessage="No page-level data."
              columns={[
                {
                  key: "p",
                  header: "Page",
                  render: (r) => (
                    <span className="truncate inline-block max-w-[240px]" title={r.page}>
                      {r.page.replace(/^https?:\/\/[^/]+/, "") || "/"}
                    </span>
                  ),
                },
                { key: "clicks", header: "Clicks", align: "right", render: (r) => <MetricCell value={r.clicks} prior={r.clicksPrior} format="number" /> },
                { key: "impr", header: "Impr.", align: "right", render: (r) => <MetricCell value={r.impressions} prior={r.impressionsPrior} format="number" /> },
                { key: "ctr", header: "CTR", align: "right", render: (r) => <MetricCell value={r.ctr} prior={r.ctrPrior} format="pct" digits={1} /> },
                { key: "pos", header: "Pos.", align: "right", render: (r) => <MetricCell value={r.position} prior={r.positionPrior} format="decimal" digits={1} positiveIsGood={false} /> },
              ]}
            />
          </div>
        </div>
      </Subsection>

      <Subsection label="Device & country split">
        <div className="grid gap-4 lg:grid-cols-2 items-start">
          <div className="flex flex-col gap-2">
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              Device split
            </p>
            <div className="analytics-subcard rounded-xl relative border border-border/60 dark:border-foreground/[0.08] bg-gradient-to-b from-primary/[0.03] via-card to-card shadow-[0_1px_2px_0_oklch(0_0_0_/_0.04),0_4px_12px_-4px_oklch(0_0_0_/_0.08)] p-3.5">
              <ShareDonut
                data={data.byDevice.map((r) => ({ label: r.device, value: r.clicks }))}
                unit="clicks"
              />
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <p className="text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground font-medium">
              Top countries
            </p>
            <AnalyticsDataTable
              rows={data.byCountry}
              emptyMessage="No country data."
              columns={[
                { key: "c", header: "Country", render: (r) => r.country },
                { key: "clicks", header: "Clicks", align: "right", render: (r) => <MetricCell value={r.clicks} prior={r.clicksPrior} format="number" /> },
                { key: "impr", header: "Impr.", align: "right", render: (r) => <MetricCell value={r.impressions} prior={r.impressionsPrior} format="number" /> },
              ]}
            />
          </div>
        </div>
      </Subsection>
    </AnalyticsCard>
  );
}
