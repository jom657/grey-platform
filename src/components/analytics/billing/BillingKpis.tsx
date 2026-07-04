import { DollarSign, TrendingUp, CreditCard, AlertTriangle, UserX } from "lucide-react";
import { AnalyticsCard } from "@/components/analytics/AnalyticsCard";
import { fmtCents } from "./billing-ui";
import type { BillingPortfolio } from "@/lib/stripe/portfolio";

type Tile = {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  context: string;
  accent: string;
  valueColor?: string;
};

export function BillingKpis({ p }: { p: BillingPortfolio }) {
  const tiles: Tile[] = [
    {
      icon: DollarSign,
      label: "MRR",
      value: `${fmtCents(p.totalMrrCents)}`,
      context: "monthly recurring",
      accent: "var(--c-organic, #36d399)",
      valueColor: "var(--c-organic, #36d399)",
    },
    {
      icon: TrendingUp,
      label: "ARR",
      value: fmtCents(p.arrCents),
      context: "annualized run-rate",
      accent: "var(--accent, #18cfe3)",
    },
    {
      icon: CreditCard,
      label: "Paying",
      value: String(p.activeSubscriptions),
      context: "accounts on a live plan",
      accent: "var(--accent, #18cfe3)",
    },
    {
      icon: AlertTriangle,
      label: "Past due",
      value: fmtCents(p.pastDueCents),
      context: "open overdue balance",
      accent: "var(--neg, #f87171)",
      valueColor: p.pastDueCents > 0 ? "var(--neg, #f87171)" : undefined,
    },
    {
      icon: UserX,
      label: "Delinquent",
      value: String(p.delinquentCount),
      context: "accounts past due",
      accent: "var(--warn, #fbbf24)",
      valueColor: p.delinquentCount > 0 ? "var(--warn, #fbbf24)" : undefined,
    },
  ];

  return (
    <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-3 lg:grid-cols-5">
      {tiles.map((t) => (
        <AnalyticsCard key={t.label} variant="elevated" className="!p-0">
          <div style={{ padding: "18px 18px 16px" }}>
            <div className="flex items-center justify-between gap-2 mb-3">
              <span
                className="text-[10.5px] font-medium uppercase tracking-[0.14em]"
                style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
              >
                {t.label}
              </span>
              <span
                className="inline-flex h-7 w-7 items-center justify-center rounded-[9px]"
                style={{
                  background: `color-mix(in oklab, ${t.accent} 14%, transparent)`,
                  color: t.accent,
                }}
              >
                <t.icon className="h-[15px] w-[15px]" />
              </span>
            </div>
            <div
              className="text-[28px] font-semibold tabular-nums leading-[1.1]"
              style={{
                color: t.valueColor ?? "var(--text-0, currentColor)",
                letterSpacing: "-0.02em",
              }}
            >
              {t.value}
            </div>
            <p
              className="text-[11.5px] mt-1.5 truncate"
              style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
            >
              {t.context}
            </p>
          </div>
        </AnalyticsCard>
      ))}
    </div>
  );
}
