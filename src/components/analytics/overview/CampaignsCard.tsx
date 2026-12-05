"use client";

// Campaigns on the all-clients overview: one line per ad channel in view (spend, results, cost
// per result, each with change), then the campaigns across every client: flagged ones first,
// then by spend, top 10 with "Show all". A row opens that client on its channel's tab.
import { useState } from "react";
import type { AdChannel } from "@/lib/analytics-store/read";
import type { BoardCampaign, BoardChannel, CampaignFlag } from "@/lib/analytics/overview-board";
import { fmtMoney, fmtNum } from "../number-format";
import { DataTable, DeltaPill, TableCard, Td, Th } from "../source-primitives";

const CHANNEL_LABEL: Record<AdChannel, string> = {
  "google-ads": "Google Ads",
  "facebook-ads": "Facebook Ads",
  lsa: "Local Services Ads",
};
const CHANNEL_ORDER: AdChannel[] = ["google-ads", "facebook-ads", "lsa"];
const FLAG_LABEL: Record<CampaignFlag, string> = { "no-results": "Spending, no results", "cpr-up": "Cost per result up" };
const TOP = 10;

const flagRank = (f: CampaignFlag | null) => (f === "no-results" ? 0 : f === "cpr-up" ? 1 : 2);

function ChannelLine({ c }: { c: BoardChannel }) {
  const spendPrior = c.covered ? c.spendPrior : null;
  const resultsPrior = c.covered ? c.resultsPrior : null;
  const figures: { label: string; value: string; current: number | null; prior: number | null; invert?: boolean }[] = [
    { label: "Spend", value: fmtMoney(c.spend), current: c.spend, prior: spendPrior },
    { label: "Results", value: fmtNum(c.results), current: c.results, prior: resultsPrior },
    { label: "Cost per result", value: c.cpr != null ? fmtMoney(c.cpr) : "—", current: c.cpr, prior: c.cprPrior, invert: true },
  ];
  return (
    <div className="rounded-[14px] bg-[var(--an-sunk)] px-3.5 py-3">
      <p className="text-[13.5px] font-medium text-foreground">{CHANNEL_LABEL[c.channel]}</p>
      <dl className="mt-2 grid grid-cols-3 gap-2">
        {figures.map((f) => (
          <div key={f.label} className="min-w-0">
            <dt className="truncate text-[12.5px] text-muted-foreground">{f.label}</dt>
            <dd className="flex flex-wrap items-baseline gap-x-1.5">
              <span className="text-[15px] font-semibold tabular-nums text-foreground">{f.value}</span>
              <DeltaPill current={f.current} prior={f.prior} invertDelta={f.invert} />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function CampaignsCard({
  channels,
  campaigns,
  onOpenCampaign,
}: {
  channels: BoardChannel[];
  campaigns: BoardCampaign[];
  onOpenCampaign: (clientId: string, channel: BoardCampaign["channel"]) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const lines = CHANNEL_ORDER.map((ch) => channels.find((c) => c.channel === ch)).filter((c): c is BoardChannel => c != null);
  const sorted = [...campaigns].sort((a, b) => flagRank(a.flag) - flagRank(b.flag) || b.spend - a.spend);
  const rows = showAll ? sorted : sorted.slice(0, TOP);
  const more = sorted.length > TOP;

  return (
    <TableCard
      title="Campaigns"
      subtitle="Spend and results by channel and campaign"
      maxHeight={null}
      right={
        more ? (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="inline-flex h-8 items-center rounded-[10px] border border-border bg-card px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {showAll ? `Show top ${TOP}` : `Show all (${sorted.length})`}
          </button>
        ) : undefined
      }
    >
      {lines.length > 0 && (
        <div className="grid grid-cols-1 gap-2 px-2 pb-3 md:grid-cols-2 xl:grid-cols-3">
          {lines.map((c) => (
            <ChannelLine key={c.channel} c={c} />
          ))}
        </div>
      )}
      {campaigns.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-muted-foreground">No ad campaigns in this period.</p>
      ) : (
        <div className="overflow-x-auto">
          <DataTable>
            <thead>
              <tr>
                <Th>Campaign</Th>
                <Th>Client</Th>
                <Th>Channel</Th>
                <Th align="right">Spend</Th>
                <Th align="right">Results</Th>
                <Th align="right">Cost per result</Th>
                <Th align="right">Change</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const name = c.name ?? "Unnamed campaign";
                const open = () => onOpenCampaign(c.clientId, c.channel);
                return (
                  <tr
                    key={c.key}
                    tabIndex={0}
                    role="button"
                    aria-label={`Open ${c.businessName}, ${CHANNEL_LABEL[c.channel]}`}
                    onClick={open}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        open();
                      }
                    }}
                    className="cursor-pointer hover:bg-[var(--an-sunk)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--an-series)]"
                  >
                    <Td>
                      <span className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="max-w-[280px] truncate font-medium text-foreground" title={name}>
                          {name}
                        </span>
                        {c.flag && <span className="pill pill-neg">{FLAG_LABEL[c.flag]}</span>}
                      </span>
                    </Td>
                    <Td>
                      <span className="block max-w-[200px] truncate" title={c.businessName}>
                        {c.businessName}
                      </span>
                    </Td>
                    <Td className="whitespace-nowrap">{CHANNEL_LABEL[c.channel]}</Td>
                    <Td align="right">{fmtMoney(c.spend)}</Td>
                    <Td align="right">{fmtNum(c.results)}</Td>
                    <Td align="right">{c.cpr != null ? fmtMoney(c.cpr) : "—"}</Td>
                    <Td align="right">
                      <DeltaPill current={c.cpr} prior={c.cprPrior} invertDelta />
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
        </div>
      )}
    </TableCard>
  );
}
