"use client";

// Featured KPI tile used on the Overview hero. Layout (matches the design
// handoff `FeatureKpi`):
//
//   ┌──────────────────────────────────────────────┐
//   │ [icon] LABEL                  [delta pill]   │
//   │                                              │
//   │ 184.0k                          ╱╲___        │
//   │ context line                ╱──╯              │
//   └──────────────────────────────────────────────┘
//
// • icon chip is tinted with `color-mix(color, 14%)`
// • value is 32px / 600 / -0.02em tracking
// • mini sparkline sits bottom-right and inherits the source color
// • delta pill colors based on direction unless `invertDelta` is true

import { type LucideIcon } from "lucide-react";
import { MiniSparkline } from "./MiniSparkline";
import { AnalyticsCard } from "./AnalyticsCard";

export function FeatureKpi({
  icon: Icon,
  label,
  value,
  context,
  deltaPct,
  spark,
  color,
  invertDelta = false,
  className,
  hideDelta = false,
}: {
  /** Hide the delta pill (empty state). */
  hideDelta?: boolean;
  /** Extra classes on the card (e.g. grid column span). */
  className?: string;
  icon: LucideIcon;
  label: string;
  value: string;
  context?: string;
  deltaPct: number | null;
  spark?: { value: number }[];
  /** Source-identity hue (CSS color value — token or hex). */
  color: string;
  /** Set true for KPIs where down is good (CPC, CPL, bounce rate). */
  invertDelta?: boolean;
}) {
  return (
    <AnalyticsCard
      variant="elevated"
      className={className ? `!p-0 ${className}` : "!p-0"}
    >
      <div style={{ padding: "20px 20px 18px" }}>
        <div className="flex items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[9px] border"
              style={{
                background: `color-mix(in oklab, ${color} 14%, transparent)`,
                borderColor: `color-mix(in oklab, ${color} 24%, rgba(220,226,222,0.18))`,
                color,
              }}
            >
              <Icon className="h-[15px] w-[15px]" />
            </span>
            <span
              className="text-[10.5px] font-medium uppercase tracking-[0.12em]"
              style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
            >
              {label}
            </span>
          </div>
          {!hideDelta && <DeltaPill pct={deltaPct} invert={invertDelta} />}
        </div>

        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p
              className="text-[32px] font-semibold tabular-nums leading-[1.1]"
              style={{
                color: "var(--text-0, currentColor)",
                letterSpacing: "-0.02em",
              }}
            >
              {value}
            </p>
            {context && (
              <p
                className="text-[11.5px] mt-1.5 truncate"
                style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
              >
                {context}
              </p>
            )}
          </div>
          {spark && spark.length > 1 && (
            <div className="shrink-0" style={{ color }}>
              <MiniSparkline data={spark} width={92} height={36} />
            </div>
          )}
        </div>
      </div>
    </AnalyticsCard>
  );
}

function DeltaPill({
  pct,
  invert = false,
}: {
  pct: number | null;
  invert?: boolean;
}) {
  if (pct == null) {
    return <span className="pill pill-neutral">New</span>;
  }
  if (pct === 0) return <span className="pill pill-neutral">— 0%</span>;
  const positive = pct > 0;
  const isGood = (positive && !invert) || (!positive && invert);
  const cls = isGood ? "pill pill-pos" : "pill pill-neg";
  const arrow = positive ? "↑" : "↓";
  const val = Math.abs(pct);
  const display = val >= 1000 ? `${Math.round(val / 100)}x` : `${val}%`;
  return (
    <span className={cls}>
      {arrow} {display}
    </span>
  );
}
