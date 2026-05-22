"use client";

// Top Movers table — per-client rows sorted by composite health score
// magnitude (largest moves first). Maps the existing ClientHealth.rows to
// the reference design's 6-col table: client (avatar + name) / score / tier
// / dominant sub-score delta / score bar / chevron.

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { AnalyticsCard } from "./AnalyticsCard";
import type {
  ClientHealth,
  ClientHealthRow,
  HealthGroup,
} from "@/lib/magnet/analysis-types";
import type { ClientRow } from "@/lib/magnet/types";

const GROUP_LABEL: Record<HealthGroup, string> = {
  rank: "Rank",
  traffic: "Traffic",
  leads: "Leads",
  ads: "Ads",
};

const TIER_TONE: Record<
  ClientHealthRow["tier"],
  { label: string; bg: string; color: string }
> = {
  star: {
    label: "Star",
    bg: "rgba(212, 175, 95, 0.14)",
    color: "#d1b46f",
  },
  growing: {
    label: "Growing",
    bg: "var(--pos-soft, rgba(54,211,153,0.12))",
    color: "var(--pos, #36d399)",
  },
  stable: {
    label: "Stable",
    bg: "rgba(76, 201, 240, 0.12)",
    color: "#4cc9f0",
  },
  "at-risk": {
    label: "At risk",
    bg: "var(--warn-soft, rgba(251,191,36,0.12))",
    color: "var(--warn, #fbbf24)",
  },
  critical: {
    label: "Critical",
    bg: "var(--neg-soft, rgba(248,113,113,0.12))",
    color: "var(--neg, #f87171)",
  },
  "tracking-issue": {
    label: "Tracking",
    bg: "var(--warn-soft, rgba(251,191,36,0.12))",
    color: "var(--warn, #fbbf24)",
  },
  "no-data": {
    label: "No data",
    bg: "rgba(255,255,255,0.04)",
    color: "hsl(220 10% 50%)",
  },
};

/** Find the sub-score with the largest absolute movement — drives the
 *  delta pill column. */
function pickHeadline(row: ClientHealthRow): {
  group: HealthGroup;
  value: number;
} | null {
  const entries: { group: HealthGroup; value: number }[] = [];
  for (const g of ["rank", "traffic", "leads", "ads"] as HealthGroup[]) {
    const v = row.subScores[g];
    if (v != null) entries.push({ group: g, value: v });
  }
  if (entries.length === 0) return null;
  entries.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  return entries[0];
}

/** Initials helper — 2-char fallback for the avatar plate. */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

function fmtMoney(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 100_000) return `$${Math.round(n / 1_000)}k`;
  if (n >= 10_000) return `$${(n / 1_000).toFixed(1)}k`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(2)}k`;
  return `$${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n)}`;
}

function fmtCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return new Intl.NumberFormat("en-US").format(Math.round(n));
}

export function TopMoversTable({
  health,
  clients,
  limit = 8,
}: {
  health: ClientHealth;
  /** Per-client spend / leads / sessions / gscClicks from
   *  AnalyticsOverview.clients. Joined by magnetClientId — rows without
   *  a matching ClientRow render '—' for those columns. */
  clients?: ClientRow[];
  /** Max rows to render. Defaults to the reference's 8. */
  limit?: number;
}) {
  const clientById = new Map<number, ClientRow>();
  for (const c of clients ?? []) clientById.set(c.magnetClientId, c);

  // Sort by absolute composite-score distance from 50 (the flat midpoint).
  // Largest movers — up or down — bubble to the top.
  const rows = [...health.rows]
    .sort((a, b) => Math.abs(b.score - 50) - Math.abs(a.score - 50))
    .slice(0, limit);

  if (rows.length === 0) {
    return (
      <AnalyticsCard variant="container" className="!p-5">
        <p className="text-[12px] text-muted-foreground text-center py-6">
          No movements to surface in this window.
        </p>
      </AnalyticsCard>
    );
  }

  return (
    <AnalyticsCard variant="container" className="!p-0">
      <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-border/40">
        <h3
          className="text-[13px] font-semibold uppercase tracking-[0.06em]"
          style={{ color: "var(--text-2, hsl(220 10% 56%))" }}
        >
          Top movers
        </h3>
        <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 h-6 text-[11px] font-medium border border-border/60 text-muted-foreground">
          Sorted by impact
        </span>
      </div>
      <table className="w-full" style={{ borderCollapse: "collapse" }}>
        <thead>
          <tr>
            <Th width="26%">Client</Th>
            <Th>Tier</Th>
            <Th align="right">Spend</Th>
            <Th align="right">Leads</Th>
            <Th align="right">Driver</Th>
            <Th align="right">Δ vs prior</Th>
            <Th width="18%">Health</Th>
            <Th width="36px"></Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const headline = pickHeadline(row);
            const tier = TIER_TONE[row.tier];
            const c = clientById.get(row.magnetClientId);
            const scoreColor =
              row.score >= 70
                ? "var(--pos, #36d399)"
                : row.score >= 42
                  ? "#4cc9f0"
                  : "var(--neg, #f87171)";
            return (
              <tr
                key={row.magnetClientId}
                className="transition-colors hover:bg-white/[0.02]"
              >
                <Td>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="inline-flex h-[26px] w-[26px] items-center justify-center rounded-[7px] text-[11px] font-bold shrink-0"
                      style={{
                        background:
                          "color-mix(in oklab, var(--accent, #18cfe3) 12%, rgba(255,255,255,0.04))",
                        border: "1px solid var(--line, rgba(220,226,222,0.12))",
                        color: "var(--accent, #18cfe3)",
                      }}
                    >
                      {initials(row.businessName)}
                    </span>
                    {row.projectId ? (
                      <Link
                        href={`/projects/${row.projectId}`}
                        className="text-[13px] font-medium truncate hover:text-primary transition-colors"
                        style={{ color: "var(--text-0, currentColor)" }}
                      >
                        {row.businessName}
                      </Link>
                    ) : (
                      <span
                        className="text-[13px] font-medium truncate"
                        style={{ color: "var(--text-0, currentColor)" }}
                      >
                        {row.businessName}
                      </span>
                    )}
                  </div>
                </Td>
                <Td>
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full px-2 h-[22px] text-[10.5px] font-semibold uppercase tracking-[0.06em]"
                    style={{
                      background: tier.bg,
                      color: tier.color,
                    }}
                  >
                    {tier.label}
                  </span>
                </Td>
                <Td align="right">
                  <span className="text-[13px] tabular-nums" style={{ color: "var(--text-0, currentColor)" }}>
                    {c ? fmtMoney(c.spend) : "—"}
                  </span>
                </Td>
                <Td align="right">
                  <span className="text-[13px] tabular-nums" style={{ color: "var(--text-0, currentColor)" }}>
                    {c ? fmtCount(c.leads) : "—"}
                  </span>
                </Td>
                <Td align="right">
                  <span className="text-[12px] text-muted-foreground">
                    {headline ? GROUP_LABEL[headline.group] : "—"}
                  </span>
                </Td>
                <Td align="right">
                  {headline ? (
                    <span
                      className={
                        headline.value >= 0
                          ? "pill pill-pos tabular-nums"
                          : "pill pill-neg tabular-nums"
                      }
                    >
                      {headline.value >= 0 ? "↑" : "↓"}{" "}
                      {Math.abs(headline.value)}%
                    </span>
                  ) : (
                    <span className="pill pill-neutral">—</span>
                  )}
                </Td>
                <Td>
                  <div className="flex items-center gap-2.5">
                    <div className="flex-1 h-1 rounded-full bg-white/[0.05] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-[width] duration-500"
                        style={{
                          width: `${Math.max(0, Math.min(100, row.score))}%`,
                          background: `linear-gradient(90deg, ${scoreColor}, color-mix(in oklab, ${scoreColor} 50%, transparent))`,
                        }}
                      />
                    </div>
                    <span
                      className="text-[13px] font-semibold tabular-nums w-7 text-right shrink-0"
                      style={{ color: "var(--text-0, currentColor)" }}
                    >
                      {row.score}
                    </span>
                  </div>
                </Td>
                <Td align="right">
                  {row.projectId && (
                    <Link
                      href={`/projects/${row.projectId}`}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-white/[0.04] transition-colors"
                      aria-label="Open project"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </Link>
                  )}
                </Td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </AnalyticsCard>
  );
}

function Th({
  children,
  width,
  align = "left",
}: {
  children?: React.ReactNode;
  width?: string;
  align?: "left" | "right";
}) {
  return (
    <th
      style={{
        width,
        textAlign: align,
        padding: "12px 16px",
        borderBottom: "1px solid var(--line, rgba(220, 226, 222, 0.08))",
        fontSize: 10.5,
        fontWeight: 500,
        letterSpacing: "0.12em",
        textTransform: "uppercase",
        color: "var(--text-3, hsl(220 10% 40%))",
      }}
    >
      {children}
    </th>
  );
}

function Td({
  children,
  align = "left",
}: {
  children?: React.ReactNode;
  align?: "left" | "right";
}) {
  return (
    <td
      style={{
        textAlign: align,
        padding: "14px 16px",
        borderBottom: "1px solid var(--line-faint, rgba(220, 226, 222, 0.04))",
        color: "var(--text-1, hsl(220 14% 78%))",
        verticalAlign: "middle",
      }}
    >
      {children}
    </td>
  );
}
