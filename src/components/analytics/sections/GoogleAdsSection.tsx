import { AnalyticsCard } from "../AnalyticsCard";
import { AreaSparkline } from "../charts";
import {
  AnalyticsDataTable,
  MetricCell,
  MetricTile,
  SectionHeader,
  Subsection,
  fmtMoney,
  fmtNum,
  fmtPct,
} from "../primitives";
import { PLATFORM_LOGOS } from "@/lib/analytics/platform-logos";
import type { GoogleAdsSection as GoogleAdsSectionData } from "@/lib/magnet/detailed-types";

export function GoogleAdsSection({ data }: { data: GoogleAdsSectionData }) {
  const s = data.summary;
  const p = data.priorSummary;
  const fmtImprShare = (v: number) =>
    v > 1 ? `${v.toFixed(1)}%` : fmtPct(v, 1);
  return (
    <AnalyticsCard accent="amber" variant="container" className="scroll-mt-24">
      <SectionHeader
        iconImage={PLATFORM_LOGOS.googleAds.url}
        title="Google Ads"
        subtitle={`${data.perCampaign.length} campaign${data.perCampaign.length === 1 ? "" : "s"} with spend`}
      />

      <Subsection label="Headline metrics" hint="vs equal-length prior period">
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2.5">
          <MetricTile label="Cost" accent="amber" value={fmtMoney(s.cost)} prior={p ? fmtMoney(p.cost) : undefined} currentRaw={s.cost} priorRaw={p?.cost} positiveIsGood={false} />
          <MetricTile label="Impressions" accent="amber" value={fmtNum(s.impressions)} prior={p ? fmtNum(p.impressions) : undefined} currentRaw={s.impressions} priorRaw={p?.impressions} />
          <MetricTile label="Clicks" accent="amber" value={fmtNum(s.clicks)} prior={p ? fmtNum(p.clicks) : undefined} currentRaw={s.clicks} priorRaw={p?.clicks} />
          <MetricTile label="Interactions" accent="amber" value={fmtNum(s.interactions)} prior={p ? fmtNum(p.interactions) : undefined} currentRaw={s.interactions} priorRaw={p?.interactions} />
          <MetricTile label="CTR" accent="amber" value={fmtPct(s.ctr, 2)} prior={p ? fmtPct(p.ctr, 2) : undefined} currentRaw={s.ctr} priorRaw={p?.ctr} />
          <MetricTile label="Avg CPC" accent="amber" value={fmtMoney(s.avg_cpc)} prior={p ? fmtMoney(p.avg_cpc) : undefined} currentRaw={s.avg_cpc} priorRaw={p?.avg_cpc} positiveIsGood={false} />
          <MetricTile label="Conversions" accent="emerald" value={fmtNum(s.conversions)} prior={p ? fmtNum(p.conversions) : undefined} currentRaw={s.conversions} priorRaw={p?.conversions} />
          <MetricTile label="Conv. rate" accent="emerald" value={fmtPct(s.conv_rate, 2)} prior={p ? fmtPct(p.conv_rate, 2) : undefined} currentRaw={s.conv_rate} priorRaw={p?.conv_rate} />
          <MetricTile label="Phone calls" accent="rose" value={fmtNum(s.phone_calls)} prior={p ? fmtNum(p.phone_calls) : undefined} currentRaw={s.phone_calls} priorRaw={p?.phone_calls} />
          <MetricTile label="Impr. share (avg)" accent="amber" value={fmtImprShare(s.search_impression_share)} prior={p ? fmtImprShare(p.search_impression_share) : undefined} currentRaw={s.search_impression_share} priorRaw={p?.search_impression_share} />
        </div>
      </Subsection>

      {data.daily.length > 0 && (
        <Subsection
          wrap
          label="Daily cost"
          hint={<>Total: <span className="font-semibold text-foreground/80 tabular-nums">{fmtMoney(s.cost)}</span></>}
        >
          <AreaSparkline
            buckets={data.daily.map((d) => ({ date: d.date, value: d.cost }))}
            comparison={data.dailyPriorCost}
            format="money"
            accent="text-amber-500"
            label="g-ads-cost"
          />
        </Subsection>
      )}

      <Subsection label="Top campaigns by cost">
        <AnalyticsDataTable
          rows={data.perCampaign}
          emptyMessage="No Google Ads campaigns with activity in this window."
          columns={[
            {
              key: "campaign",
              header: "Campaign",
              render: (r) => (
                <div className="min-w-0 max-w-[260px]">
                  <p className="font-medium truncate" title={r.campaign_name ?? r.campaign_id ?? ""}>
                    {r.campaign_name ?? r.campaign_id ?? "—"}
                  </p>
                  <p className="text-[10.5px] text-muted-foreground truncate">
                    {r.account_name ?? r.customer_id}
                  </p>
                </div>
              ),
            },
            { key: "cost", header: "Cost", align: "right", render: (r) => <MetricCell value={r.cost} prior={r.costPrior} format="money" positiveIsGood={false} /> },
            { key: "impressions", header: "Impr.", align: "right", render: (r) => <MetricCell value={r.impressions} prior={r.impressionsPrior} format="number" /> },
            { key: "clicks", header: "Clicks", align: "right", render: (r) => <MetricCell value={r.clicks} prior={r.clicksPrior} format="number" /> },
            { key: "interactions", header: "Interactions", align: "right", render: (r) => <MetricCell value={r.interactions} prior={r.interactionsPrior} format="number" /> },
            { key: "ctr", header: "CTR", align: "right", render: (r) => <MetricCell value={r.ctr} prior={r.ctrPrior} format="pct" digits={2} /> },
            { key: "cpc", header: "Avg CPC", align: "right", render: (r) => <MetricCell value={r.avg_cpc} prior={r.avgCpcPrior} format="money" positiveIsGood={false} /> },
            { key: "conversions", header: "Conv.", align: "right", render: (r) => <MetricCell value={r.conversions} prior={r.conversionsPrior} format="number" /> },
            { key: "conv_rate", header: "Conv. rate", align: "right", render: (r) => <MetricCell value={r.conv_rate} prior={r.convRatePrior} format="pct" digits={2} /> },
            { key: "phone_calls", header: "Phone calls", align: "right", render: (r) => <MetricCell value={r.phone_calls} prior={r.phoneCallsPrior} format="number" /> },
            {
              key: "sis",
              header: "Impr. share",
              align: "right",
              // search_impression_share comes through as either 0..1 fraction
              // or 0..100 percent depending on the source row; pick the right
              // formatter, then route to MetricCell so the delta chip lands.
              render: (r) => {
                if (r.search_impression_share === 0 && (r.searchImpressionSharePrior ?? 0) === 0) {
                  return "—";
                }
                const isRaw = r.search_impression_share > 1;
                return (
                  <MetricCell
                    value={r.search_impression_share}
                    prior={r.searchImpressionSharePrior}
                    format={isRaw ? "pctRaw" : "pct"}
                    digits={1}
                  />
                );
              },
            },
          ]}
        />
      </Subsection>
    </AnalyticsCard>
  );
}
