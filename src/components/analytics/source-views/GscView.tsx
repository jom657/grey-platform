"use client";

// Google Search Console per-source view. Layout:
//   1. Headline KPIs — 4-col grid
//   2. Daily Clicks vs Impressions dual-line chart
//   3. Top Queries + Top Pages — 2-col grid of tables

import { DualLineChart } from "../charts";
import { SourceHeader } from "../SourceHeader";
import {
  ChartCard,
  TableCard,
  SourceKpiCard,
  SectionTitle,
  DataTable,
  Th,
  Td,
  fmtNum,
  fmtPct,
} from "../source-primitives";
import type { SourceMeta } from "../source-registry";
import type { GscSection as GscData } from "@/lib/magnet/detailed-types";

export function GscView({
  data,
  meta,
  scopeLabel,
}: {
  data: GscData;
  meta: SourceMeta;
  scopeLabel?: string;
}) {
  const s = data.summary;
  const p = data.priorSummary;

  // Dual-line: clicks (left axis, primary) + impressions (right axis, amber).
  const dual = data.daily.map((d) => ({
    date: d.date,
    a: d.clicks,
    b: d.impressions,
  }));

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

      {dual.length > 0 && (
        <ChartCard
          title="Daily clicks vs impressions"
          subtitle="Organic surface — same window, dual axes"
        >
          <DualLineChart
            data={dual}
            aLabel="Clicks"
            bLabel="Impressions"
            aAccent="text-primary"
            bAccent="text-amber-400"
            height={280}
          />
        </ChartCard>
      )}

      <SectionTitle
        title="Top queries & pages"
        subtitle="What's driving the organic surface"
      />

      <div className="grid gap-3.5 grid-cols-1 lg:grid-cols-2">
        <TableCard title="Top queries">
          <DataTable>
            <thead>
              <tr>
                <Th>Query</Th>
                <Th align="right">Clicks</Th>
                <Th align="right">Impr.</Th>
                <Th align="right">CTR</Th>
                <Th align="right">Pos.</Th>
              </tr>
            </thead>
            <tbody>
              {data.topQueries.slice(0, 10).map((q, i) => (
                <tr key={i}>
                  <Td>
                    <span style={{ color: "var(--text-0, currentColor)" }}>
                      {q.query}
                    </span>
                  </Td>
                  <Td align="right" mono>
                    {fmtNum(q.clicks)}
                  </Td>
                  <Td align="right" mono>
                    {fmtNum(q.impressions)}
                  </Td>
                  <Td align="right" mono>
                    {fmtPct(q.ctr, 1)}
                  </Td>
                  <Td align="right" mono>
                    {q.position > 0 ? q.position.toFixed(1) : "—"}
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </TableCard>

        <TableCard title="Top pages">
          <DataTable>
            <thead>
              <tr>
                <Th>Page</Th>
                <Th align="right">Clicks</Th>
                <Th align="right">Impr.</Th>
                <Th align="right">CTR</Th>
                <Th align="right">Pos.</Th>
              </tr>
            </thead>
            <tbody>
              {data.topPages.slice(0, 10).map((pg, i) => (
                <tr key={i}>
                  <Td>
                    <span
                      style={{
                        color: "var(--text-0, currentColor)",
                        fontFamily: "var(--font-geist-mono, monospace)",
                        fontSize: 12,
                      }}
                    >
                      {pg.page}
                    </span>
                  </Td>
                  <Td align="right" mono>
                    {fmtNum(pg.clicks)}
                  </Td>
                  <Td align="right" mono>
                    {fmtNum(pg.impressions)}
                  </Td>
                  <Td align="right" mono>
                    {fmtPct(pg.ctr, 1)}
                  </Td>
                  <Td align="right" mono>
                    {pg.position > 0 ? pg.position.toFixed(1) : "—"}
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </TableCard>
      </div>
    </div>
  );
}
