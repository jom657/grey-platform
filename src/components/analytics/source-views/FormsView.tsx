"use client";

// GHL Forms per-source view. Layout:
//   1. Headline KPIs — 4-col grid
//   2. Daily submissions chart
//   3. Top forms table (subs / sources / mediums breakdown)
//
// The magnet schema gives us aggregated counts by form_type, source, medium
// rather than a per-form "name + conv rate + completion" row. We surface
// what we have and approximate the reference's "Top forms" by using the
// `byFormType` rollup.

import { AreaSparkline } from "../charts";
import { SourceHeader } from "../SourceHeader";
import {
  ChartCard,
  TableCard,
  BreakdownCard,
  SourceKpiCard,
  SectionTitle,
  DataTable,
  Th,
  Td,
  ProgressBar,
  fmtNum,
} from "../source-primitives";
import type { SourceMeta } from "../source-registry";
import type { GhlFormsSection as FormsData } from "@/lib/analytics/detailed-types";

export function FormsView({
  data,
  meta,
  scopeLabel,
  hideHeader = false,
  clientFacing = false,
}: {
  data: FormsData;
  meta: SourceMeta;
  scopeLabel?: string;
  /** Skip the SourceHeader chrome when this view is composed inside
   *  another (e.g. the combined GhlView). */
  hideHeader?: boolean;
  /** The client's report link: no explanations, CTAs or re-run buttons. */
  clientFacing?: boolean;
}) {
  const sub = (text: string) => (clientFacing ? undefined : text);
  const s = data.summary;
  const p = data.priorSummary;
  const accent = "#c084fc";

  const uniqueSources = data.bySource.length;
  // null = the store doesn't keep mediums: shown as not available, never 0.
  const uniqueMediums = data.byMedium?.length ?? null;

  return (
    <div className="space-y-5">
      {!hideHeader && <SourceHeader clientFacing={clientFacing} meta={meta} scopeLabel={scopeLabel} />}

      {!hideHeader && (
        <SectionTitle
          title="Headline metrics"
          subtitle={sub("vs equal-length prior period")}
        />
      )}

      <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-4">
        <SourceKpiCard
          label="Submissions"
          value={fmtNum(s.total)}
          context={p ? `vs ${fmtNum(p.total)} prior` : undefined}
          current={s.total}
          prior={p?.total}
        />
        <SourceKpiCard
          label="Form types"
          value={fmtNum(data.byFormType.length)}
          context="Unique forms"
        />
        <SourceKpiCard
          label="Sources"
          value={fmtNum(uniqueSources)}
          context="Unique traffic sources"
        />
        <SourceKpiCard
          label="Mediums"
          value={uniqueMediums == null ? "—" : fmtNum(uniqueMediums)}
          context={uniqueMediums == null ? "Not available" : "Unique attribution mediums"}
        />
      </div>

      {data.daily.length > 0 && (
        <ChartCard
          title="Daily submissions"
          subtitle={sub("GHL form submissions across all sites")}
          right={
            <span
              className="text-[13px] font-semibold tabular-nums"
              style={{ color: "var(--text-0, currentColor)" }}
            >
              Total {fmtNum(s.total)}
            </span>
          }
        >
          <AreaSparkline
            buckets={data.daily.map((d) => ({ date: d.date, value: d.count }))}
            label="forms-daily"
            height={240}
          />
        </ChartCard>
      )}

      <TableCard title="Top forms">
        <DataTable>
          <thead>
            <tr>
              <Th width="50%">Form</Th>
              <Th align="right">Submissions</Th>
              <Th align="right">Share</Th>
              <Th width="22%">Volume</Th>
            </tr>
          </thead>
          <tbody>
            {data.byFormType.slice(0, 10).map((r, i) => {
              const max = data.byFormType[0]?.count ?? 1;
              const share = s.total > 0 ? (r.count / s.total) * 100 : 0;
              return (
                <tr key={i}>
                  <Td>
                    <span
                      style={{
                        color: "var(--text-0, currentColor)",
                        fontWeight: 500,
                      }}
                    >
                      {r.form_type}
                    </span>
                  </Td>
                  <Td align="right" mono>
                    {fmtNum(r.count)}
                  </Td>
                  <Td align="right" mono>
                    {share.toFixed(1)}%
                  </Td>
                  <Td>
                    <ProgressBar
                      value={r.count}
                      max={max}
                      color={accent}
                    />
                  </Td>
                </tr>
              );
            })}
            {data.byFormType.length === 0 && (
              <tr>
                <Td>
                  <span
                    className="text-[12.5px]"
                    style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                  >
                    No form submissions in this window.
                  </span>
                </Td>
              </tr>
            )}
          </tbody>
        </DataTable>
      </TableCard>

      <div className="grid gap-3.5 grid-cols-1 sm:grid-cols-2">
        <BreakdownCard
          title="By source"
          data={data.bySource.slice(0, 6).map((r) => ({
            label: r.source,
            value: r.count,
          }))}
          color="var(--accent, #64748B)"
        />
        {data.byMedium && (
          <BreakdownCard
            title="By medium"
            data={data.byMedium.slice(0, 6).map((r) => ({
              label: r.medium,
              value: r.count,
            }))}
            color="var(--c-spend, #d1b46f)"
          />
        )}
      </div>
    </div>
  );
}
