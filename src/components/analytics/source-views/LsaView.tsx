"use client";

// Local Service Ads per-source view. Layout (sources.jsx LocalServiceView):
//   1. Headline KPIs — 6-col grid
//   2. Daily leads chart
//   3. Breakdowns — 4-col grid: By Lead Type / By Status / Credit / Top Services

import { AreaSparkline } from "../charts";
import { SourceHeader } from "../SourceHeader";
import { LsaKpiPanel } from "../LsaKpiPanel";
import {
  ChartCard,
  BreakdownCard,
  SourceKpiCard,
  SectionTitle,
  fmtNum,
  fmtPct,
} from "../source-primitives";
import type { SourceMeta } from "../source-registry";
import type { LsaSection as LsaData } from "@/lib/analytics/detailed-types";

export function LsaView({
  data,
  meta,
  scopeLabel,
  clientFacing = false,
}: {
  data: LsaData;
  meta: SourceMeta;
  scopeLabel?: string;
  /** The client's report link: no explanations, CTAs or re-run buttons. */
  clientFacing?: boolean;
}) {
  const sub = (text: string) => (clientFacing ? undefined : text);
  const s = data.summary;
  const p = data.priorSummary;

  // Derive: charged-rate, avg CPL not exposed in summary today. We surface
  // what's there + leave hooks for the future.
  const chargedRate = s.total > 0 ? s.charged / s.total : 0;
  const priorChargedRate =
    p && p.total > 0 ? p.charged / p.total : undefined;

  return (
    <div className="space-y-5">
      <SourceHeader clientFacing={clientFacing} meta={meta} scopeLabel={scopeLabel} />

      {/* Live Google Local Services API panel — single-client view only.
          Gated on `customerIds.length > 0` (the magnet-DB row carries the
          comma-split LSA IDs; empty array on the all-clients view, so the
          panel hides itself). */}
      {data.customerIds.length > 0 && (
        <LsaKpiPanel customerIds={data.customerIds} />
      )}

      <SectionTitle
        title="Headline metrics"
        subtitle={sub("vs equal-length prior period")}
      />

      <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-3 xl:grid-cols-6">
        <SourceKpiCard
          label="Leads"
          value={fmtNum(s.total)}
          context={p ? `vs ${fmtNum(p.total)} prior` : undefined}
          current={s.total}
          prior={p?.total}
        />
        <SourceKpiCard
          label="Charged"
          value={fmtNum(s.charged)}
          context={p ? `vs ${fmtNum(p.charged)} prior` : undefined}
          current={s.charged}
          prior={p?.charged}
        />
        <SourceKpiCard
          label="Not charged"
          value={fmtNum(s.notCharged)}
          context={p ? `vs ${fmtNum(p.notCharged)} prior` : undefined}
          current={s.notCharged}
          prior={p?.notCharged}
        />
        <SourceKpiCard
          label="Charge rate"
          value={fmtPct(chargedRate, 1)}
          context={
            priorChargedRate != null
              ? `vs ${fmtPct(priorChargedRate, 1)} prior`
              : undefined
          }
          current={chargedRate}
          prior={priorChargedRate}
        />
        {!clientFacing && (
          <SourceKpiCard
            label="Customers"
            value={fmtNum(data.customerIds.length)}
            context={
              data.customerIds.length === 0
                ? "No customers reporting"
                : `${data.customerIds.length} LSA customer ID${data.customerIds.length === 1 ? "" : "s"}`
            }
          />
        )}
        <SourceKpiCard
          label="Messages"
          value={fmtNum(data.recentMessages.length)}
          context={
            data.recentMessages.length === 0
              ? "—"
              : "Recent customer messages"
          }
        />
      </div>

      {data.daily.length > 0 && (
        <ChartCard
          title="Daily leads"
          subtitle="All lead types"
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
            label="lsa-daily"
            height={260}
          />
        </ChartCard>
      )}

      <SectionTitle
        title="Breakdowns"
        subtitle={sub("How leads convert through the funnel")}
      />

      <div className="grid gap-3.5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        <BreakdownCard
          title="By lead type"
          data={data.byType.map((r) => ({ label: r.lead_type, value: r.count }))}
          color="var(--c-organic, #36d399)"
        />
        <BreakdownCard
          title="By status"
          data={data.byStatus.map((r) => ({ label: r.lead_status, value: r.count }))}
          color="var(--accent, #64748B)"
        />
        {data.byCreditState && (
          <BreakdownCard
            title="Credit decision"
            data={data.byCreditState.map((r) => ({
              label: r.credit_state,
              value: r.count,
            }))}
            color="var(--c-spend, #d1b46f)"
          />
        )}
        <BreakdownCard
          title="Top services"
          data={data.byService.slice(0, 6).map((r) => ({
            label: r.service_id,
            value: r.count,
          }))}
          color="var(--c-calls, #b794f6)"
        />
      </div>

    </div>
  );
}
