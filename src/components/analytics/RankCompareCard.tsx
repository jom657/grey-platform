"use client";

// Per-keyword rank + change vs the prior window, split desktop/mobile.
// Single-client only — the Overview gates the mount. Sourced from Search
// Console, so `position` is an impression-weighted AVERAGE, not a live
// pinned rank. The subtitle says so; do not drop that caveat.

import { TableCard, DataTable, Th, Td, fmtNum } from "./source-primitives";
import type { RankCompareCell, RankCompareRow } from "@/lib/analytics/detailed-types";

function posColor(pos: number | null): string {
  if (pos == null) return "var(--text-3, #64748b)";
  if (pos <= 3) return "var(--pos, #36d399)";
  if (pos <= 10) return "var(--warn, #fbbf24)";
  return "var(--neg, #f87171)";
}

/** Rank cell — average position to 1dp, colored by band. */
function RankValue({ cell }: { cell: RankCompareCell }) {
  if (cell.position == null) {
    return <span className="text-[12px] text-muted-foreground">—</span>;
  }
  return (
    <span
      className="inline-flex items-center rounded-full px-2 py-0.5 text-[11.5px] font-bold tabular-nums"
      style={{
        color: posColor(cell.position),
        background: `color-mix(in oklab, ${posColor(cell.position)} 16%, transparent)`,
      }}
    >
      {cell.position.toFixed(1)}
    </span>
  );
}

/** Change cell. delta > 0 means the keyword moved UP the rankings. */
function ChangeValue({ cell }: { cell: RankCompareCell }) {
  if (cell.position != null && cell.positionPrior == null) {
    return (
      <span className="text-[10px] font-bold tracking-wide text-emerald-400">
        NEW
      </span>
    );
  }
  if (cell.position == null && cell.positionPrior != null) {
    return (
      <span className="text-[10px] font-bold tracking-wide text-rose-400">
        LOST
      </span>
    );
  }
  if (cell.delta == null || Math.abs(cell.delta) < 0.05) {
    return <span className="text-[12px] text-muted-foreground">—</span>;
  }
  const up = cell.delta > 0;
  return (
    <span
      className="inline-flex items-center gap-0.5 text-[11.5px] font-semibold tabular-nums"
      style={{ color: up ? "var(--pos, #36d399)" : "var(--neg, #f87171)" }}
    >
      {Math.abs(cell.delta).toFixed(1)}
      <span aria-hidden="true">{up ? "▲" : "▼"}</span>
      <span className="sr-only">{up ? "positions up" : "positions down"}</span>
    </span>
  );
}

export function RankCompareCard({
  rows,
  windowLabel,
}: {
  rows: RankCompareRow[];
  windowLabel: string;
}) {
  return (
    <TableCard
      title="Keyword rankings"
      subtitle={`${windowLabel} vs prior period · average position from Search Console (impression-weighted), not a live pinned rank. GSC data lags ~2–3 days.`}
    >
      {rows.length === 0 ? (
        <div className="px-1 py-8 text-center text-sm text-muted-foreground">
          No Search Console keywords with enough impressions in this window.
        </div>
      ) : (
        <DataTable>
          <thead>
            <tr>
              <Th>Keyword</Th>
              <Th align="right">Desktop</Th>
              <Th align="right">Δ</Th>
              <Th align="right">Mobile</Th>
              <Th align="right">Δ</Th>
              <Th align="right">Impressions</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.keyword}>
                <Td>
                  <span style={{ color: "var(--text-0, currentColor)" }}>
                    {r.keyword}
                  </span>
                </Td>
                <Td align="right">
                  <RankValue cell={r.desktop} />
                </Td>
                <Td align="right">
                  <ChangeValue cell={r.desktop} />
                </Td>
                <Td align="right">
                  <RankValue cell={r.mobile} />
                </Td>
                <Td align="right">
                  <ChangeValue cell={r.mobile} />
                </Td>
                <Td align="right" mono>
                  {fmtNum(r.impressions)}
                </Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </TableCard>
  );
}
