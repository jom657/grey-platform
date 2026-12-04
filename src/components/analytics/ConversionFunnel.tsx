// 4-stage horizontal-bar conversion funnel.
//
// Stages: Impressions → Clicks/Visits → Leads → Calls + Books.
// "Won" deferred until we have a definition for it in the magnet schema.
//
// Each row shows the stage label, value, a width-scaled bar, and the
// drop-percentage to the next stage as a muted-foreground annotation
// (e.g. "↓ 97%"). Bars use a left→fade gradient at the stage's brand color.

import { AnalyticsCard } from "./AnalyticsCard";
import type { OverviewKpis } from "@/lib/analytics/types";
import type { DetailedAnalytics } from "@/lib/analytics/detailed-types";

export type FunnelStage = {
  stage: string;
  value: number;
  color: string;
};

/** Derive the 4-stage funnel from existing KPI + detailed payload — no new
 *  server query needed. */
export function deriveFunnel(
  kpis: OverviewKpis,
  detailed: DetailedAnalytics | null
): FunnelStage[] {
  const fbImpr = detailed?.fbAds.summary?.impressions ?? 0;
  const gAdsImpr = detailed?.googleAds.summary?.impressions ?? 0;
  const impressions = kpis.gscImpressions.current + fbImpr + gAdsImpr;

  // Clicks/visits = organic clicks (GSC) + all-channel sessions (GA).
  const clicks = kpis.gscClicks.current + kpis.sessions.current;
  const leads = kpis.leads.current;
  const calls = kpis.calls.current;
  return [
    { stage: "Impressions", value: impressions, color: "var(--c-organic, #36d399)" },
    { stage: "Clicks / Visits", value: clicks, color: "var(--accent, #F40300)" },
    { stage: "Leads", value: leads, color: "var(--c-leads, #F40300)" },
    // HighLevel calls aren't available until they're fetched: no stage, never a 0.
    ...(kpis.calls.available ? [{ stage: "Calls + Books", value: calls, color: "var(--c-calls, #b794f6)" }] : []),
  ];
}

function fmtCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}k`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return new Intl.NumberFormat("en-US").format(Math.round(n));
}

export function ConversionFunnel({
  stages,
  windowLabel,
}: {
  stages: FunnelStage[];
  windowLabel: string;
}) {
  const max = Math.max(...stages.map((s) => s.value), 1);

  return (
    <AnalyticsCard variant="container" className="!p-5 h-full flex flex-col">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3
            className="text-[13px] font-semibold uppercase tracking-[0.06em]"
            style={{ color: "var(--text-2, hsl(220 10% 56%))" }}
          >
            Conversion funnel
          </h3>
          <p className="text-[11.5px] text-muted-foreground mt-1">
            Aggregate roll-up of every linked client
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 h-6 text-[11px] font-medium border border-border/60 text-muted-foreground tabular-nums">
          {windowLabel}
        </span>
      </div>

      <div className="flex flex-col gap-3 flex-1">
        {stages.map((s, i) => {
          const next = stages[i + 1];
          const drop =
            next && s.value > 0
              ? Math.max(
                  0,
                  Math.round(((s.value - next.value) / s.value) * 100)
                )
              : null;
          const w = (s.value / max) * 100;
          return (
            <div key={s.stage}>
              <div className="flex items-baseline justify-between mb-1.5">
                <span className="text-[12px] text-muted-foreground">
                  {s.stage}
                </span>
                <span className="text-[13px] font-semibold tabular-nums text-foreground">
                  {fmtCompact(s.value)}
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <div className="flex-1 h-[26px] rounded-md overflow-hidden bg-white/[0.03]">
                  <div
                    className="h-full rounded-md transition-[width] duration-500"
                    style={{
                      width: `${Math.max(w, 4)}%`,
                      background: `linear-gradient(90deg, ${s.color} 0%, color-mix(in oklab, ${s.color} 40%, transparent) 100%)`,
                    }}
                  />
                </div>
                {drop !== null && (
                  <span
                    className="text-[10.5px] tabular-nums whitespace-nowrap"
                    style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
                  >
                    ↓ {drop}%
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </AnalyticsCard>
  );
}
