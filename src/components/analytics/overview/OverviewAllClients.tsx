"use client";

// Overview with no client picked: the KPI row, then Improving | Needs attention | AI search
// traffic, Campaigns, and the clients table (trend and results). Everything under the KPI row
// comes from the board (getOverviewBoard); while it loads, those cards show a loading block.
// KpiRow and AdSpendDonut are shared with the one-client overview.
import type { DetailedAnalytics } from "@/lib/analytics/detailed-types";
import type { BoardCampaign, OverviewBoard } from "@/lib/analytics/overview-board";
import type { OverviewKpis } from "@/lib/analytics/types";
import { ShareDonut } from "../charts";
import { deriveKpiSparklines } from "../kpi-sparklines";
import { fmtMoney } from "../number-format";
import { ChartCard, SourceKpiCard, TableCard } from "../source-primitives";
import { AiTrafficCard } from "./AiTrafficCard";
import { CampaignsCard } from "./CampaignsCard";
import { ClientsBoardTable } from "./ClientsBoardTable";
import { ImprovingCard, NeedsAttentionCard } from "./ClientListsCards";
import { kpiCards } from "./kpi-cards";
import { LoadingBlock } from "./LoadingBlock";

export function KpiRow({ cards }: { cards: ReturnType<typeof kpiCards> }) {
  return (
    <div className="an-stagger grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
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

function BoardSkeleton() {
  return (
    <>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {["Improving", "Needs attention", "AI search traffic"].map((t) => (
          <ChartCard key={t} title={t}>
            <LoadingBlock height={160} />
          </ChartCard>
        ))}
      </div>
      <TableCard title="Campaigns" maxHeight={null}>
        <LoadingBlock height={200} />
      </TableCard>
      <TableCard title="Clients" maxHeight={null}>
        <LoadingBlock height={240} />
      </TableCard>
    </>
  );
}

export function OverviewAllClients({
  kpis,
  detailed,
  board,
  boardError = null,
  windowLabel,
  onOpenClient,
  onOpenCampaign,
}: {
  kpis: OverviewKpis;
  detailed: DetailedAnalytics | null;
  /** null while the board is loading (or when it failed: see boardError). */
  board: OverviewBoard | null;
  /** Set when the board read failed, so the page says so instead of loading forever. */
  boardError?: string | null;
  windowLabel: string;
  onOpenClient: (id: string) => void;
  onOpenCampaign: (clientId: string, channel: BoardCampaign["channel"]) => void;
}) {
  const cards = kpiCards(
    kpis,
    deriveKpiSparklines(kpis, detailed),
    "all",
    null,
    board ? { aiVisits: { current: board.aiTraffic.current, prior: board.aiTraffic.prior }, kpiCovered: board.kpiCovered } : null
  );

  return (
    <div className="an-stagger space-y-4">
      <KpiRow cards={cards} />

      {board ? (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <ImprovingCard items={board.improving} onOpenClient={onOpenClient} />
            <NeedsAttentionCard items={board.attention} onOpenClient={onOpenClient} />
            <AiTrafficCard ai={board.aiTraffic} windowLabel={windowLabel} onOpenClient={onOpenClient} />
          </div>
          <CampaignsCard channels={board.channels} campaigns={board.campaigns} onOpenCampaign={onOpenCampaign} />
          <ClientsBoardTable clients={board.clients} windowLabel={windowLabel} onOpenClient={onOpenClient} />
        </>
      ) : boardError ? (
        <p className="an-card text-[14px] text-muted-foreground">Couldn&rsquo;t load clients and campaigns. Try again in a minute.</p>
      ) : (
        <BoardSkeleton />
      )}
    </div>
  );
}
