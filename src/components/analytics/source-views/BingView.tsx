"use client";

// Bing Webmaster Tools per-source view. Layout:
//   1. Headline KPIs — 4-col grid
//   2. Daily clicks chart
//   3. Per-site rollup table
//
// Note: our magnet schema doesn't carry top-queries for Bing the way the
// reference's mock does (we only ingest the per-site rollup from the Bing
// Webmaster Tools API). The reference's "Top queries" table is replaced
// here with the per-site table — same chrome, real data.

import { AreaSparkline } from "../charts";
import { SourceHeader } from "../SourceHeader";
import {
  ChartCard,
  TableCard,
  SourceKpiCard,
  SectionTitle,
  EmptyStateCard,
  DataTable,
  Th,
  Td,
  DeltaPill,
  fmtNum,
  fmtPct,
} from "../source-primitives";
import type { SourceMeta } from "../source-registry";
import { Search } from "lucide-react";
import type { BingSection as BingData } from "@/lib/analytics/detailed-types";

export function BingView({
  data,
  meta,
  scopeLabel,
}: {
  data: BingData;
  meta: SourceMeta;
  scopeLabel?: string;
}) {
  const s = data.summary;
  const p = data.priorSummary;

  if (!data.configured) {
    return (
      <div className="space-y-5">
        <SourceHeader meta={meta} scopeLabel={scopeLabel} />
        <EmptyStateCard
          icon={Search}
          iconColor="#b794f6"
          title="Bing Webmaster Tools not configured"
          description="Set the BING_WEBMASTER_API_KEY environment variable to enable this section."
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <SourceHeader meta={meta} scopeLabel={scopeLabel} />

      <SectionTitle
        title="Headline metrics"
        subtitle="vs equal-length prior period"
      />

      <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-4">
        <SourceKpiCard
          label="Clicks"
          value={fmtNum(s.clicks)}
          context={p ? `vs ${fmtNum(p.clicks)} prior` : undefined}
          current={s.clicks}
          prior={p?.clicks}
        />
        <SourceKpiCard
          label="Impressions"
          value={fmtNum(s.impressions)}
          context={p ? `vs ${fmtNum(p.impressions)} prior` : undefined}
          current={s.impressions}
          prior={p?.impressions}
        />
        <SourceKpiCard
          label="Avg CTR"
          value={fmtPct(s.ctr, 2)}
          context={p ? `vs ${fmtPct(p.ctr, 2)} prior` : undefined}
          current={s.ctr}
          prior={p?.ctr}
        />
        <SourceKpiCard
          label="Avg position"
          value={s.avgPosition > 0 ? s.avgPosition.toFixed(1) : "—"}
          context={
            p && p.avgPosition > 0
              ? `vs ${p.avgPosition.toFixed(1)} prior`
              : undefined
          }
          current={s.avgPosition}
          prior={p?.avgPosition}
          invertDelta
        />
      </div>

      {data.daily.length > 0 && (
        <ChartCard
          title="Daily clicks"
          subtitle="Bing organic surface"
        >
          <AreaSparkline
            buckets={data.daily.map((d) => ({ date: d.date, value: d.clicks }))}
            accent="text-violet-400"
            label="bing-daily-clicks"
            height={260}
          />
        </ChartCard>
      )}

      <TableCard title="Per-site rollup">
        <DataTable>
          <thead>
            <tr>
              <Th width="42%">Site</Th>
              <Th align="right">Clicks</Th>
              <Th align="right">Δ Clicks</Th>
              <Th align="right">Impr.</Th>
              <Th align="right">Δ Impr.</Th>
              <Th align="right">Pos.</Th>
            </tr>
          </thead>
          <tbody>
            {data.perSite.map((row, i) => (
              <tr key={i}>
                <Td>
                  <span
                    style={{
                      color: "var(--text-0, currentColor)",
                      fontFamily: "var(--font-geist-mono, monospace)",
                      fontSize: 12,
                    }}
                  >
                    {row.site}
                  </span>
                </Td>
                <Td align="right" mono>
                  {fmtNum(row.clicks)}
                </Td>
                <Td align="right">
                  <DeltaPill current={row.clicks} prior={row.clicksPrior} />
                </Td>
                <Td align="right" mono>
                  {fmtNum(row.impressions)}
                </Td>
                <Td align="right">
                  <DeltaPill
                    current={row.impressions}
                    prior={row.impressionsPrior}
                  />
                </Td>
                <Td align="right" mono>
                  {row.avgPosition > 0 ? row.avgPosition.toFixed(1) : "—"}
                </Td>
              </tr>
            ))}
            {data.perSite.length === 0 && (
              <tr>
                <Td>
                  <span
                    className="text-[12.5px]"
                    style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                  >
                    No site data in this window.
                  </span>
                </Td>
              </tr>
            )}
          </tbody>
        </DataTable>
      </TableCard>
    </div>
  );
}
