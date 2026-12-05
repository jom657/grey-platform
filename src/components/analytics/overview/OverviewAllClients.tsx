"use client";

// Overview with no client picked: six KPI cards, the search-clicks trend, top clients, the ad
// spend split, and every client in one table. A row opens that client.
import type { DetailedAnalytics } from "@/lib/analytics/detailed-types";
import type { ClientRow, OverviewKpis } from "@/lib/analytics/types";
import { AreaSparkline, ShareDonut } from "../charts";
import { deriveKpiSparklines } from "../kpi-sparklines";
import { fmtMoney, fmtNum } from "../number-format";
import { BarList, ChartCard, DataTable, SourceKpiCard, TableCard, Td, Th } from "../source-primitives";
import { initialsOf } from "../AnalyticsBand";
import { kpiCards } from "./kpi-cards";
import { LoadingBlock } from "./LoadingBlock";

export function KpiRow({ cards }: { cards: ReturnType<typeof kpiCards> }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
      {cards.map((c) => (
        <SourceKpiCard key={c.key} label={c.label} value={c.value} current={c.current} prior={c.prior} invertDelta={c.invert} spark={c.spark} context={c.context} />
      ))}
    </div>
  );
}

export function AdSpendDonut({ kpis }: { kpis: OverviewKpis }) {
  const data = [
    { label: "Google Ads", value: kpis.spend.google },
    { label: "Facebook Ads", value: kpis.spend.fb },
    { label: "Local Services Ads", value: kpis.spend.lsa },
  ].filter((d) => d.value > 0);
  return (
    <ChartCard title="Ad spend" subtitle={fmtMoney(kpis.spend.current)}>
      {data.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-muted-foreground">No ad spend in this period</p>
      ) : (
        <ShareDonut data={data} unit="spend" format="money" />
      )}
    </ChartCard>
  );
}

const dash = (n: number, fmt: (v: number) => string) => (n > 0 ? fmt(n) : "—");

export function OverviewAllClients({
  kpis,
  clients,
  detailed,
  loading = false,
  windowLabel,
  onOpenClient,
}: {
  kpis: OverviewKpis;
  clients: ClientRow[];
  detailed: DetailedAnalytics | null;
  /** The detailed read for this period is still on the way. */
  loading?: boolean;
  windowLabel: string;
  onOpenClient: (id: string) => void;
}) {
  const cards = kpiCards(kpis, deriveKpiSparklines(kpis, detailed), "all");
  const sorted = [...clients].sort((a, b) => b.gscClicks - a.gscClicks);
  const top = sorted.filter((c) => c.gscClicks > 0).slice(0, 5).map((c) => ({ label: c.businessName, value: c.gscClicks }));
  const daily = detailed?.gsc.daily ?? [];

  return (
    <div className="space-y-4">
      <KpiRow cards={cards} />

      <div className="grid grid-cols-1 gap-4 min-[1100px]:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <ChartCard title="Search clicks, all clients" subtitle={`${windowLabel}, previous period dashed`}>
          {loading ? (
            <LoadingBlock height={240} />
          ) : (
            <AreaSparkline
              buckets={daily.map((d) => ({ date: d.date, value: d.clicks }))}
              comparison={detailed?.gsc.dailyPriorClicks}
              label="clicks"
              height={240}
            />
          )}
        </ChartCard>
        <ChartCard title="Top clients" subtitle="By search clicks">
          <BarList data={top} formatValue={fmtNum} />
        </ChartCard>
        <AdSpendDonut kpis={kpis} />
      </div>

      <TableCard title="Clients" subtitle={`${clients.length} client${clients.length === 1 ? "" : "s"}, ${windowLabel.toLowerCase()}`} maxHeight={null}>
        <div className="overflow-x-auto">
        <DataTable>
          <thead>
            <tr>
              <Th>Client</Th>
              <Th align="right">Search clicks</Th>
              <Th align="right">Sessions</Th>
              <Th align="right">Leads</Th>
              <Th align="right">Ad spend</Th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((c) => (
              <tr
                key={c.clientId}
                tabIndex={0}
                role="button"
                aria-label={`Open ${c.businessName}`}
                onClick={() => onOpenClient(c.clientId)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onOpenClient(c.clientId);
                  }
                }}
                className="cursor-pointer hover:bg-[var(--an-sunk)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--an-series)]"
              >
                <Td>
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[var(--an-sunk)] text-[12px] font-semibold text-foreground">
                      {initialsOf(c.businessName)}
                    </span>
                    <span className="max-w-[260px] truncate font-medium text-foreground" title={c.businessName}>
                      {c.businessName}
                    </span>
                  </span>
                </Td>
                <Td align="right">{dash(c.gscClicks, fmtNum)}</Td>
                <Td align="right">{dash(c.sessions, fmtNum)}</Td>
                <Td align="right">{dash(c.leads, fmtNum)}</Td>
                <Td align="right">{dash(c.spend, fmtMoney)}</Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
        </div>
      </TableCard>
    </div>
  );
}
