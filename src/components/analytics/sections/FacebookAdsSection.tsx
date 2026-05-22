import { AnalyticsCard } from "../AnalyticsCard";
import { AreaSparkline } from "../charts";
import {
  AnalyticsDataTable,
  MetricCell,
  MetricTile,
  SectionHeader,
  Subsection,
  fmtDecimal,
  fmtMoney,
  fmtNum,
  fmtPct,
} from "../primitives";
import { PLATFORM_LOGOS } from "@/lib/analytics/platform-logos";
import type { FbAdsSection } from "@/lib/magnet/detailed-types";

export function FacebookAdsSection({ data }: { data: FbAdsSection }) {
  const s = data.summary;
  const p = data.priorSummary;
  return (
    <AnalyticsCard accent="sky" variant="container" className="scroll-mt-24">
      <SectionHeader
        iconImage={PLATFORM_LOGOS.facebookAds.url}
        title="Facebook Ads"
        subtitle={`${data.perAccount.length} account${data.perAccount.length === 1 ? "" : "s"} active in window`}
      />

      <Subsection label="Headline metrics" hint="vs equal-length prior period">
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
          <MetricTile label="Spend" accent="sky" value={fmtMoney(s.spend)} prior={p ? fmtMoney(p.spend) : undefined} currentRaw={s.spend} priorRaw={p?.spend} />
          <MetricTile label="Impressions" accent="sky" value={fmtNum(s.impressions)} prior={p ? fmtNum(p.impressions) : undefined} currentRaw={s.impressions} priorRaw={p?.impressions} />
          <MetricTile label="Clicks" accent="sky" value={fmtNum(s.clicks)} prior={p ? fmtNum(p.clicks) : undefined} currentRaw={s.clicks} priorRaw={p?.clicks} />
          <MetricTile label="CTR" accent="sky" value={fmtPct(s.ctr, 2)} prior={p ? fmtPct(p.ctr, 2) : undefined} currentRaw={s.ctr} priorRaw={p?.ctr} />
          <MetricTile label="CPC" accent="sky" value={fmtMoney(s.cpc)} prior={p ? fmtMoney(p.cpc) : undefined} currentRaw={s.cpc} priorRaw={p?.cpc} positiveIsGood={false} />
          <MetricTile label="CPM" accent="sky" value={fmtMoney(s.cpm)} prior={p ? fmtMoney(p.cpm) : undefined} currentRaw={s.cpm} priorRaw={p?.cpm} positiveIsGood={false} />
          <MetricTile label="Reach" accent="sky" value={fmtNum(s.reach)} prior={p ? fmtNum(p.reach) : undefined} currentRaw={s.reach} priorRaw={p?.reach} />
          <MetricTile label="Frequency" accent="sky" value={fmtDecimal(s.frequency, 2)} prior={p ? fmtDecimal(p.frequency, 2) : undefined} currentRaw={s.frequency} priorRaw={p?.frequency} positiveIsGood={false} />
          <MetricTile label="Leads" accent="emerald" value={fmtNum(s.leads)} prior={p ? fmtNum(p.leads) : undefined} currentRaw={s.leads} priorRaw={p?.leads} />
          <MetricTile label="Cost / lead" accent="emerald" value={fmtMoney(s.cost_per_lead)} prior={p ? fmtMoney(p.cost_per_lead) : undefined} currentRaw={s.cost_per_lead} priorRaw={p?.cost_per_lead} positiveIsGood={false} />
          <MetricTile label="Actions" accent="emerald" value={fmtNum(s.actions)} prior={p ? fmtNum(p.actions) : undefined} currentRaw={s.actions} priorRaw={p?.actions} />
        </div>
      </Subsection>

      {data.daily.length > 0 && (
        <Subsection
          wrap
          label="Daily spend"
          hint={<>Total: <span className="font-semibold text-foreground/80 tabular-nums">{fmtMoney(s.spend)}</span></>}
        >
          <AreaSparkline
            buckets={data.daily.map((d) => ({ date: d.date, value: d.spend }))}
            comparison={data.dailyPriorSpend}
            format="money"
            accent="text-sky-500"
            label="fb-spend"
          />
        </Subsection>
      )}

      <Subsection label="Per ad account">
        <AnalyticsDataTable
          rows={data.perAccount}
          emptyMessage="No Facebook ad activity in this window."
          columns={[
            {
              key: "account",
              header: "Account",
              render: (r) => (
                <div className="min-w-0">
                  <p className="font-medium truncate">
                    {r.account_name ?? r.account_id}
                  </p>
                  {r.business_manager && (
                    <p className="text-[10.5px] text-muted-foreground truncate">
                      BM: {r.business_manager}
                    </p>
                  )}
                </div>
              ),
            },
            { key: "spend", header: "Spend", align: "right", render: (r) => <MetricCell value={r.spend} prior={r.spendPrior} format="money" /> },
            { key: "impressions", header: "Impr.", align: "right", render: (r) => <MetricCell value={r.impressions} prior={r.impressionsPrior} format="number" /> },
            { key: "clicks", header: "Clicks", align: "right", render: (r) => <MetricCell value={r.clicks} prior={r.clicksPrior} format="number" /> },
            { key: "ctr", header: "CTR", align: "right", render: (r) => <MetricCell value={r.ctr} prior={r.ctrPrior} format="pct" digits={2} /> },
            { key: "cpc", header: "CPC", align: "right", render: (r) => <MetricCell value={r.cpc} prior={r.cpcPrior} format="money" positiveIsGood={false} /> },
            { key: "cpm", header: "CPM", align: "right", render: (r) => <MetricCell value={r.cpm} prior={r.cpmPrior} format="money" positiveIsGood={false} /> },
            { key: "reach", header: "Reach", align: "right", render: (r) => <MetricCell value={r.reach} prior={r.reachPrior} format="number" /> },
            { key: "frequency", header: "Freq.", align: "right", render: (r) => <MetricCell value={r.frequency} prior={r.frequencyPrior} format="decimal" digits={2} positiveIsGood={false} /> },
            { key: "leads", header: "Leads", align: "right", render: (r) => <MetricCell value={r.leads} prior={r.leadsPrior} format="number" /> },
            { key: "cpl", header: "CPL", align: "right", render: (r) => <MetricCell value={r.cost_per_lead} prior={r.costPerLeadPrior} format="money" positiveIsGood={false} /> },
            { key: "actions", header: "Actions", align: "right", render: (r) => <MetricCell value={r.actions} prior={r.actionsPrior} format="number" /> },
          ]}
        />
      </Subsection>
    </AnalyticsCard>
  );
}
