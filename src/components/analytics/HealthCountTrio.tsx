"use client";

// 3-card row showing healthy / watch / at-risk counts. Rolls up the 7-tier
// distribution into the 3 buckets the design handoff shows. Each card has a
// glowing colored dot + label + count + descriptor.

import { AnalyticsCard } from "./AnalyticsCard";
import type { TierDistribution } from "@/lib/analytics/analysis-types";

export function HealthCountTrio({ distribution }: { distribution: TierDistribution }) {
  const healthy = distribution.star + distribution.growing;
  const watch = distribution.stable;
  const atRisk = distribution["at-risk"] + distribution.critical;

  const counts: { label: string; value: number; color: string; detail: string }[] = [
    {
      label: "Healthy",
      value: healthy,
      color: "var(--pos, #36d399)",
      detail: "On track or improving",
    },
    {
      label: "Watch",
      value: watch,
      color: "var(--warn, #fbbf24)",
      detail: "Mild decline · check next week",
    },
    {
      label: "At risk",
      value: atRisk,
      color: "var(--neg, #f87171)",
      detail: "Performance dropped",
    },
  ];

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
      {counts.map((c) => (
        <AnalyticsCard
          key={c.label}
          variant="elevated"
          className="!p-[18px_18px_16px]"
        >
          <div className="flex items-center gap-2.5 mb-3.5">
            <span
              className="h-2 w-2 rounded-full"
              style={{
                background: c.color,
                boxShadow: `0 0 12px ${c.color}`,
              }}
            />
            <span
              className="text-[10.5px] font-medium uppercase tracking-[0.14em]"
              style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
            >
              {c.label}
            </span>
          </div>
          <div className="flex items-baseline gap-2.5">
            <span
              className="text-[34px] font-semibold tabular-nums leading-none"
              style={{
                color: "var(--text-0, currentColor)",
                letterSpacing: "-0.02em",
              }}
            >
              {c.value}
            </span>
            <span className="text-[12px] text-muted-foreground">clients</span>
          </div>
          <p
            className="text-[12px] mt-1.5"
            style={{ color: "var(--text-2, hsl(220 10% 56%))" }}
          >
            {c.detail}
          </p>
        </AnalyticsCard>
      ))}
    </div>
  );
}
