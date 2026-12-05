"use client";

// The clients table on the all-clients overview: every client in view with its trend (Health
// Score and tier, "New" or "Check tracking"), biggest mover, and results. Headers sort; the
// default is Leads, most first. A row opens the client.
import { useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { BoardClient, TrendCell } from "@/lib/analytics/overview-board";
import { initialsOf } from "../AnalyticsBand";
import { fmtMoney, fmtNum } from "../number-format";
import { DataTable, DeltaPill, TableCard, Td, Th } from "../source-primitives";
import { driverText } from "./ClientListsCards";

export type ClientSortKey = "client" | "trend" | "leads" | "cpl" | "spend" | "gscClicks";
type Dir = "asc" | "desc";

const TIER: Record<Extract<TrendCell, { kind: "rated" }>["tier"], { label: string; cls: string }> = {
  star: { label: "Star", cls: "pill-pos" },
  growing: { label: "Growing", cls: "pill-pos" },
  stable: { label: "Stable", cls: "pill-neutral" },
  "at-risk": { label: "At-risk", cls: "pill-neg" },
  critical: { label: "Critical", cls: "pill-neg" },
};

/** Unrated rows (tracking, then new) always sort last, whatever the direction. */
function trendRank(t: TrendCell): number {
  return t.kind === "rated" ? 0 : t.kind === "tracking" ? 1 : 2;
}

function value(c: BoardClient, key: Exclude<ClientSortKey, "client" | "trend">): number | null {
  if (key === "cpl") return c.cpl;
  return c[key];
}

export function sortBoardClients(clients: BoardClient[], key: ClientSortKey, dir: Dir): BoardClient[] {
  const sign = dir === "asc" ? 1 : -1;
  return [...clients].sort((a, b) => {
    if (key === "client") return sign * a.businessName.localeCompare(b.businessName);
    if (key === "trend") {
      const r = trendRank(a.trend) - trendRank(b.trend);
      if (r !== 0) return r;
      if (a.trend.kind === "rated" && b.trend.kind === "rated") return sign * (a.trend.score - b.trend.score);
      return a.businessName.localeCompare(b.businessName);
    }
    const va = value(a, key);
    const vb = value(b, key);
    if (va == null || vb == null) return va == null && vb == null ? 0 : va == null ? 1 : -1;
    return sign * (va - vb) || a.businessName.localeCompare(b.businessName);
  });
}

function TrendCellView({ trend }: { trend: TrendCell }) {
  if (trend.kind === "new")
    return (
      <span className="pill pill-neutral" title="Not enough history yet">
        New
      </span>
    );
  if (trend.kind === "tracking") return <span className="pill pill-warn">Check tracking</span>;
  const tier = TIER[trend.tier];
  return (
    <span className="inline-flex items-center gap-2">
      <span className="font-semibold tabular-nums text-foreground">{Math.round(trend.score)}</span>
      <span className={`pill ${tier.cls}`}>{tier.label}</span>
    </span>
  );
}

const dash = (n: number, fmt: (v: number) => string) => (n > 0 ? fmt(n) : "—");

/** A figure with its change under it ("—" when there's no earlier data). */
function WithChange({ current, prior, fmt }: { current: number; prior: number | null; fmt: (v: number) => string }) {
  return (
    <span className="inline-flex flex-col items-end leading-tight">
      <span>{dash(current, fmt)}</span>
      <DeltaPill current={current} prior={prior} />
    </span>
  );
}

const COLUMNS: { key: ClientSortKey | null; label: string; align: "left" | "right" }[] = [
  { key: "client", label: "Client", align: "left" },
  { key: "trend", label: "Trend", align: "left" },
  { key: null, label: "Driver", align: "left" },
  { key: "leads", label: "Leads", align: "right" },
  { key: "cpl", label: "Cost per lead", align: "right" },
  { key: "spend", label: "Ad spend", align: "right" },
  { key: "gscClicks", label: "Search clicks", align: "right" },
];

export function ClientsBoardTable({
  clients,
  windowLabel,
  onOpenClient,
}: {
  clients: BoardClient[];
  windowLabel: string;
  onOpenClient: (id: string) => void;
}) {
  const [sort, setSort] = useState<{ key: ClientSortKey; dir: Dir }>({ key: "leads", dir: "desc" });
  const rows = sortBoardClients(clients, sort.key, sort.dir);
  const onSort = (key: ClientSortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "client" ? "asc" : "desc" }));

  return (
    <TableCard
      title="Clients"
      subtitle={`${clients.length} client${clients.length === 1 ? "" : "s"}, ${windowLabel.toLowerCase()}`}
      maxHeight={null}
    >
      {clients.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-muted-foreground">No clients to show.</p>
      ) : (
        <div className="overflow-x-auto">
          <DataTable>
            <thead>
              <tr>
                {COLUMNS.map((col) => {
                  const key = col.key;
                  if (key == null)
                    return (
                      <Th key={col.label} align={col.align}>
                        {col.label}
                      </Th>
                    );
                  const active = sort.key === key;
                  const Arrow = sort.dir === "asc" ? ArrowUp : ArrowDown;
                  return (
                    <Th key={col.label} align={col.align} active={active}>
                      <button
                        type="button"
                        onClick={() => onSort(key)}
                        aria-label={`Sort by ${col.label.toLowerCase()}`}
                        className="inline-flex items-center gap-1 rounded-[6px] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {col.label}
                        {active && <Arrow className="h-3 w-3" aria-hidden />}
                      </button>
                    </Th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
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
                  <Td>
                    <TrendCellView trend={c.trend} />
                  </Td>
                  <Td className="whitespace-nowrap text-muted-foreground">
                    {(c.trend.kind === "rated" && driverText(c.trend.driver)) || "—"}
                  </Td>
                  <Td align="right">
                    <WithChange current={c.leads} prior={c.leadsPrior} fmt={fmtNum} />
                  </Td>
                  <Td align="right">{c.cpl != null ? fmtMoney(c.cpl) : "—"}</Td>
                  <Td align="right">{dash(c.spend, fmtMoney)}</Td>
                  <Td align="right">
                    <WithChange current={c.gscClicks} prior={c.gscClicksPrior} fmt={fmtNum} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </div>
      )}
    </TableCard>
  );
}
