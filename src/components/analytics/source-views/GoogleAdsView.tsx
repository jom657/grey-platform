"use client";

// Google Ads per-source view. Layout (from sources.jsx GoogleAdsView):
//   1. Headline metrics — section title row + KPI grid (5 cols × 2 rows)
//   2. Daily Cost chart card
//   3. Top Campaigns table card (sortable, status pill + spend bar)

import { useState } from "react";
import { Filter, Download } from "lucide-react";
import { AreaSparkline } from "../charts";
import { SourceHeader } from "../SourceHeader";
import {
  ChartCard,
  TableCard,
  Chip,
  SourceKpiCard,
  SectionTitle,
  DataTable,
  Th,
  Td,
  StatusPill,
  ProgressBar,
  fmtMoney,
  fmtNum,
  fmtPct,
} from "../source-primitives";
import type { SourceMeta } from "../source-registry";
import type { GoogleAdsSection as GoogleAdsData } from "@/lib/analytics/detailed-types";

type SortKey = "cost" | "clicks" | "conv" | "cpa";

export function GoogleAdsView({
  data,
  meta,
  scopeLabel,
  clientFacing = false,
}: {
  data: GoogleAdsData;
  meta: SourceMeta;
  scopeLabel?: string;
  /** The client's report link: no explanations, CTAs or re-run buttons. */
  clientFacing?: boolean;
}) {
  const sub = (text: string) => (clientFacing ? undefined : text);
  const [sortBy, setSortBy] = useState<SortKey>("cost");

  const s = data.summary;
  const p = data.priorSummary;
  const accent = "var(--c-spend, #d1b46f)";

  // CPA — Cost per acquisition. The reference table renders this column;
  // we derive it from cost / conversions per campaign.
  const campaignsWithCpa = data.perCampaign.map((c) => ({
    ...c,
    cpa: c.conversions > 0 ? c.cost / c.conversions : null,
  }));

  const sortValue = (
    row: (typeof campaignsWithCpa)[number],
    key: SortKey
  ): number => {
    switch (key) {
      case "cost":
        return row.cost;
      case "clicks":
        return row.clicks;
      case "conv":
        return row.conversions;
      case "cpa":
        return row.cpa ?? Infinity;
    }
  };
  const sorted = [...campaignsWithCpa].sort(
    (a, b) => sortValue(b, sortBy) - sortValue(a, sortBy)
  );

  const maxSpend = Math.max(...campaignsWithCpa.map((c) => c.cost), 1);

  return (
    <div className="space-y-5">
      <SourceHeader clientFacing={clientFacing} meta={meta} scopeLabel={scopeLabel} />

      <SectionTitle
        title="Headline metrics"
        subtitle={sub("vs equal-length prior period")}
      />

      <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-3 xl:grid-cols-5">
        <SourceKpiCard
          label="Cost"
          value={fmtMoney(s.cost)}
          context={p ? `vs ${fmtMoney(p.cost)} prior` : undefined}
          current={s.cost}
          prior={p?.cost}
        />
        <SourceKpiCard
          label="Impressions"
          value={fmtNum(s.impressions)}
          context={p ? `vs ${fmtNum(p.impressions)} prior` : undefined}
          current={s.impressions}
          prior={p?.impressions}
        />
        <SourceKpiCard
          label="Clicks"
          value={fmtNum(s.clicks)}
          context={p ? `vs ${fmtNum(p.clicks)} prior` : undefined}
          current={s.clicks}
          prior={p?.clicks}
        />
        <SourceKpiCard
          label="Interactions"
          value={fmtNum(s.interactions)}
          context={p ? `vs ${fmtNum(p.interactions)} prior` : undefined}
          current={s.interactions}
          prior={p?.interactions}
        />
        <SourceKpiCard
          label="CTR"
          value={fmtPct(s.ctr, 2)}
          context={p ? `vs ${fmtPct(p.ctr, 2)} prior` : undefined}
          current={s.ctr}
          prior={p?.ctr}
        />
        <SourceKpiCard
          label="Avg CPC"
          value={fmtMoney(s.avg_cpc)}
          context={p ? `vs ${fmtMoney(p.avg_cpc)} prior` : undefined}
          current={s.avg_cpc}
          prior={p?.avg_cpc}
          invertDelta
        />
        <SourceKpiCard
          label="Conversions"
          value={fmtNum(s.conversions)}
          context={p ? `vs ${fmtNum(p.conversions)} prior` : undefined}
          current={s.conversions}
          prior={p?.conversions}
        />
        <SourceKpiCard
          label="Conv. rate"
          value={fmtPct(s.conv_rate, 2)}
          context={p ? `vs ${fmtPct(p.conv_rate, 2)} prior` : undefined}
          current={s.conv_rate}
          prior={p?.conv_rate}
        />
        <SourceKpiCard
          label="Phone calls"
          value={fmtNum(s.phone_calls)}
          context={p ? `vs ${fmtNum(p.phone_calls)} prior` : undefined}
          current={s.phone_calls}
          prior={p?.phone_calls}
        />
        <SourceKpiCard
          label="Impr. share"
          value={s.search_impression_share == null ? "—" : fmtPct(s.search_impression_share, 1)}
          context={
            s.search_impression_share == null
              ? "Not available"
              : p && p.search_impression_share != null
                ? `vs ${fmtPct(p.search_impression_share, 1)} prior`
                : undefined
          }
          current={s.search_impression_share}
          prior={p?.search_impression_share}
        />
      </div>

      {data.daily.length > 0 && (
        <ChartCard
          title="Daily cost"
          subtitle="Spend by day · all campaigns"
          right={
            <span
              className="text-[13px] font-semibold tabular-nums"
              style={{ color: "var(--text-0, currentColor)" }}
            >
              Total {fmtMoney(s.cost)}
            </span>
          }
        >
          <AreaSparkline
            buckets={data.daily.map((d) => ({ date: d.date, value: d.cost }))}
            format="money"
            label="ga-daily-cost"
            height={280}
          />
        </ChartCard>
      )}

      <TableCard
        title="Top campaigns"
        subtitle={`Sorted by ${sortBy.toUpperCase()}`}
        right={
          clientFacing ? undefined : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 h-7 text-[11.5px] font-medium text-muted-foreground hover:text-foreground hover:bg-white/[0.04] transition-colors"
              >
                <Filter className="h-3 w-3" />
                Filter
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 h-7 text-[11.5px] font-medium text-muted-foreground hover:text-foreground hover:bg-white/[0.04] transition-colors"
              >
                <Download className="h-3 w-3" />
                Export
              </button>
            </div>
          )
        }
      >
        <DataTable>
          <thead>
            <tr>
              <Th width="34%">Campaign</Th>
              <Th>Status</Th>
              <Th
                align="right"
                onClick={() => setSortBy("cost")}
                active={sortBy === "cost"}
              >
                Spend
              </Th>
              <Th
                align="right"
                onClick={() => setSortBy("clicks")}
                active={sortBy === "clicks"}
              >
                Clicks
              </Th>
              <Th
                align="right"
                onClick={() => setSortBy("conv")}
                active={sortBy === "conv"}
              >
                Conv.
              </Th>
              <Th
                align="right"
                onClick={() => setSortBy("cpa")}
                active={sortBy === "cpa"}
              >
                CPA
              </Th>
              <Th width="14%">Share</Th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((c, i) => (
              <tr key={`${c.customer_id}-${c.campaign_id ?? i}`}>
                <Td>
                  <span style={{ color: "var(--text-0, currentColor)", fontWeight: 500 }}>
                    {c.campaign_name ?? "—"}
                  </span>
                </Td>
                <Td>
                  <StatusPill status="active" />
                </Td>
                <Td align="right" mono>
                  {fmtMoney(c.cost)}
                </Td>
                <Td align="right" mono>
                  {fmtNum(c.clicks)}
                </Td>
                <Td align="right" mono>
                  {fmtNum(c.conversions)}
                </Td>
                <Td align="right" mono>
                  {c.cpa != null ? fmtMoney(c.cpa) : "—"}
                </Td>
                <Td>
                  <ProgressBar value={c.cost} max={maxSpend} color={accent} />
                </Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </TableCard>

      {data.perCampaign.length === 0 && (
        <p
          className="text-center py-8 text-[12.5px]"
          style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
        >
          No campaigns with spend in this window.
        </p>
      )}

      {/* Window total summary chip (mobile-friendly) */}
      <div className="flex items-center justify-end">
        <Chip>{data.perCampaign.length} campaign{data.perCampaign.length === 1 ? "" : "s"}</Chip>
      </div>
    </div>
  );
}
