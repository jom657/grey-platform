"use client";

// Improving / Needs attention on the all-clients overview: up to five clients each, one button
// per line that opens the client. A line shows the initials tile, the name, the score (or the
// tracking label) and the biggest mover as "Traffic +34".
import type { HealthGroup } from "@/lib/analytics/analysis-types";
import type { BoardListItem } from "@/lib/analytics/overview-board";
import { initialsOf } from "../AnalyticsBand";
import { ChartCard } from "../source-primitives";

const GROUP_LABEL: Record<HealthGroup, string> = { rank: "Rank", traffic: "Traffic", leads: "Leads", ads: "Ads" };

export function driverText(d: BoardListItem["driver"]): string | null {
  if (!d) return null;
  const v = Math.round(d.value);
  // A true minus sign (U+2212) for falls, as in "Traffic −34".
  return `${GROUP_LABEL[d.group]} ${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}`;
}

function ClientList({ items, empty, onOpenClient }: { items: BoardListItem[]; empty: string; onOpenClient: (id: string) => void }) {
  if (items.length === 0) return <p className="py-3 text-center text-[13px] text-muted-foreground">{empty}</p>;
  return (
    <ul className="grid gap-1">
      {items.map((it) => {
        const driver = driverText(it.driver);
        return (
          <li key={it.clientId}>
            <button
              type="button"
              onClick={() => onOpenClient(it.clientId)}
              className="flex w-full items-center gap-3 rounded-[10px] px-2 py-1.5 text-left transition-colors hover:bg-[var(--an-sunk)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[var(--an-sunk)] text-[12px] font-semibold text-muted-foreground">
                {initialsOf(it.businessName)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-medium text-foreground" title={it.businessName}>
                  {it.businessName}
                </span>
                {driver && <span className="block text-[12.5px] text-muted-foreground">{driver}</span>}
              </span>
              <span className="shrink-0 text-right text-[13.5px] font-semibold tabular-nums text-foreground">
                {it.score != null ? Math.round(it.score) : it.label}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function ImprovingCard({ items, onOpenClient }: { items: BoardListItem[]; onOpenClient: (id: string) => void }) {
  return (
    <ChartCard title="Improving" subtitle="Clients doing clearly better than the previous period">
      <ClientList items={items} empty="No client is clearly improving this period." onOpenClient={onOpenClient} />
    </ChartCard>
  );
}

export function NeedsAttentionCard({ items, onOpenClient }: { items: BoardListItem[]; onOpenClient: (id: string) => void }) {
  return (
    <ChartCard title="Needs attention" subtitle="Clients slipping or with tracking problems">
      <ClientList items={items} empty="Nothing needs attention." onOpenClient={onOpenClient} />
    </ChartCard>
  );
}
