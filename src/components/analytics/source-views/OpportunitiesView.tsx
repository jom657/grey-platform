"use client";

// GHL Opportunities (revenue / ROI) view. Single-client, live via the wired CRM
// OAuth. Layout: KPI row (won revenue / open pipeline / win rate / ROAS) +
// secondary tiles + recent won deals. Renders a "not connected" note when the
// client has no linked GHL location.

import { format } from "date-fns";
import { SourceHeader } from "../SourceHeader";
import {
  TableCard,
  SourceKpiCard,
  DataTable,
  Th,
  Td,
  fmtNum,
  fmtMoney,
  fmtPct,
} from "../source-primitives";
import type { SourceMeta } from "../source-registry";
import type { GhlOpportunitiesSection as OppData } from "@/lib/analytics/detailed-types";

function fmtRoas(roas: number | null): string {
  if (roas == null || !Number.isFinite(roas)) return "—";
  return `${roas.toFixed(1)}×`;
}

function dealDate(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "—";
  return format(new Date(iso), "MMM d");
}

export function OpportunitiesView({
  data,
  meta,
  scopeLabel,
  hideHeader = false,
  clientFacing = false,
}: {
  data: OppData;
  meta: SourceMeta;
  scopeLabel?: string;
  /** Skip the SourceHeader chrome when composed inside GhlView. */
  hideHeader?: boolean;
  /** The client's report link: no explanations, CTAs or re-run buttons. */
  clientFacing?: boolean;
}) {
  if (!data.connected) {
    return (
      <div className="space-y-5">
        {!hideHeader && <SourceHeader clientFacing={clientFacing} meta={meta} scopeLabel={scopeLabel} />}
        <div className="px-1 py-8 text-center text-sm text-muted-foreground">
          {data.notAvailable
            ? "Revenue is not available yet."
            : <>Revenue not connected — link this client&rsquo;s HighLevel sub-account to see opportunity revenue and ROAS.</>}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {!hideHeader && <SourceHeader clientFacing={clientFacing} meta={meta} scopeLabel={scopeLabel} />}

      <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-4">
        <SourceKpiCard
          label="Won revenue"
          value={fmtMoney(data.wonRevenue)}
          context={`${fmtNum(data.counts.won)} deals won`}
        />
        <SourceKpiCard
          label="Open pipeline"
          value={fmtMoney(data.openValue)}
          context={`${fmtNum(data.counts.open)} open deals`}
        />
        <SourceKpiCard
          label="Win rate"
          value={fmtPct(data.winRate, 0)}
          context={`${fmtNum(data.counts.won)} won · ${fmtNum(data.counts.lost)} lost`}
        />
        <SourceKpiCard
          label="ROAS"
          value={fmtRoas(data.roas)}
          context={
            data.paidSpend > 0
              ? `${fmtMoney(data.wonRevenue)} won ÷ ${fmtMoney(data.paidSpend)} spend`
              : "No ad spend in window"
          }
        />
      </div>

      <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-4">
        <SourceKpiCard label="Avg deal size" value={fmtMoney(data.avgDeal)} />
        <SourceKpiCard label="Total deals" value={fmtNum(data.counts.total)} />
        <SourceKpiCard label="Lost" value={fmtNum(data.counts.lost)} />
        <SourceKpiCard label="Abandoned" value={fmtNum(data.counts.abandoned)} />
      </div>

      <TableCard
        title="Recent won deals"
        subtitle="Won by created date this window"
      >
        {data.recentWon.length === 0 ? (
          <div className="px-1 py-8 text-center text-sm text-muted-foreground">
            No deals won in this window.
          </div>
        ) : (
          <DataTable>
            <thead>
              <tr>
                <Th>Deal</Th>
                <Th align="right">Value</Th>
                <Th align="right">Date</Th>
              </tr>
            </thead>
            <tbody>
              {data.recentWon.map((d, i) => (
                <tr key={i}>
                  <Td>
                    <span style={{ color: "var(--text-0, currentColor)" }}>
                      {d.name}
                    </span>
                  </Td>
                  <Td align="right" mono>
                    {fmtMoney(d.value)}
                  </Td>
                  <Td align="right" mono>
                    {dealDate(d.createdAt)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
      </TableCard>
    </div>
  );
}
