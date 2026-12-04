import {
  Activity,
  Calendar,
  DollarSign,
  Eye,
  MousePointerClick,
  PhoneCall,
  Store,
  Users,
} from "lucide-react";
import { AnalyticsCard } from "./AnalyticsCard";
import { AreaSparkline } from "./charts";
import { FeatureKpi } from "./FeatureKpi";
import { deriveKpiSparklines } from "./kpi-sparklines";
import type { OverviewKpis } from "@/lib/analytics/types";
import type { DetailedAnalytics } from "@/lib/analytics/detailed-types";

// Reference formatting (Dashboard-embed.html `fmtK` + `fmtMoney`):
//   < 1k        → raw with commas       (162)
//   < 10k       → 2 decimals + "k"      (5.36k, 2.83k)
//   < 100k      → 1 decimal + "k"       (18.0k, 14.2k)
//   < 1M        → 0 decimals + "k"      (760k)
//   ≥ 1M        → 1–2 decimals + "M"    (1.2M)
function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 100_000) return `${Math.round(n / 1_000)}k`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(2)}k`;
  return new Intl.NumberFormat("en-US").format(Math.round(n));
}

function formatMoney(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 100_000) return `$${Math.round(n / 1_000)}k`;
  if (n >= 10_000) return `$${(n / 1_000).toFixed(1)}k`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(2)}k`;
  return `$${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n)}`;
}

export function AnalyticsKpiGrid({
  kpis,
  detailed,
}: {
  kpis: OverviewKpis;
  /** Detailed payload used to derive per-tile sparkline series. Pass null
   *  while detailed is still loading — tiles render without sparklines. */
  detailed?: DetailedAnalytics | null;
  /** Retained for API compat; the leads-daily card moved to LeadsDailyCard. */
  windowLabel?: string;
}) {
  const sparks = deriveKpiSparklines(kpis, detailed ?? null);
  return (
    <div className="grid gap-3.5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
      <FeatureKpi
        icon={DollarSign}
        label="Paid spend"
        value={formatMoney(kpis.spend.current)}
        context={`FB ${formatMoney(kpis.spend.fb)} · Google ${formatMoney(kpis.spend.google)}`}
        deltaPct={kpis.spend.deltaPct}
        spark={sparks.spend}
        color="var(--c-spend, #d1b46f)"
      />
      <FeatureKpi
        icon={Users}
        label="Leads"
        value={formatNumber(kpis.leads.current)}
        context={`Forms ${formatNumber(kpis.leads.ghlForms)} · LSA ${formatNumber(kpis.leads.lsa)}`}
        deltaPct={kpis.leads.deltaPct}
        spark={sparks.leads}
        color="var(--c-leads, #F40300)"
      />
      <FeatureKpi
        icon={PhoneCall}
        label="Calls"
        value={kpis.calls.available ? formatNumber(kpis.calls.current) : "—"}
        context={kpis.calls.available ? "GHL call log" : "Not available yet"}
        deltaPct={kpis.calls.available ? kpis.calls.deltaPct : null}
        spark={sparks.calls}
        color="var(--c-calls, #b794f6)"
      />
      <FeatureKpi
        icon={Activity}
        label="GA sessions"
        value={formatNumber(kpis.sessions.current)}
        context="All channels"
        deltaPct={kpis.sessions.deltaPct}
        spark={sparks.sessions}
        color="var(--c-organic, #36d399)"
      />
      <FeatureKpi
        icon={MousePointerClick}
        label="GSC clicks"
        value={formatNumber(kpis.gscClicks.current)}
        context={`${formatNumber(kpis.gscImpressions.current)} impressions`}
        deltaPct={kpis.gscClicks.deltaPct}
        spark={sparks.gscClicks}
        color="var(--accent, #F40300)"
      />
      <FeatureKpi
        icon={Eye}
        label="GSC impressions"
        value={formatNumber(kpis.gscImpressions.current)}
        context="Organic surface"
        deltaPct={kpis.gscImpressions.deltaPct}
        spark={sparks.gscImpressions}
        color="var(--c-llm, #f59e0b)"
      />
      {/* 7th tile: spans the full row so the 3-col grid has no orphan. */}
      <FeatureKpi
        className="sm:col-span-2 lg:col-span-3"
        icon={Store}
        label="Profile actions"
        value={kpis.gbpActions.hasData ? formatNumber(kpis.gbpActions.current) : "—"}
        context={
          kpis.gbpActions.hasData
            ? "GBP calls, website clicks, directions"
            : "No GBP data yet"
        }
        deltaPct={kpis.gbpActions.deltaPct}
        hideDelta={!kpis.gbpActions.hasData}
        spark={kpis.gbpActions.hasData ? sparks.gbpActions : undefined}
        color="var(--c-organic, #36d399)"
      />
    </div>
  );
}

/** Standalone Leads-daily card. The Overview pairs this with ConversionFunnel
 *  in a 1.6fr/1fr split.
 *
 *  Reference (design_handoff_magnetos_dashboard/sources.jsx OverviewView):
 *    • No icon chip on the header — just uppercase text + subtitle.
 *    • Chart shows Y-axis ticks (0, 12, 24, 35, 47) + X-axis dates.
 *    • Smooth Catmull-Rom curve with luminous accent line + gradient fill.
 *
 *  We render via `AreaSparkline` (charts.tsx) which already implements the
 *  full chart chrome — gridlines, axes, hover, glow filter. */
export function LeadsDailyCard({
  kpis,
  windowLabel,
}: {
  kpis: OverviewKpis;
  windowLabel: string;
}) {
  const buckets = kpis.leadsByDay.map((b) => ({
    date: b.date,
    value: b.count,
  }));
  return (
    <AnalyticsCard variant="container" className="!p-0">
      <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-border/30">
        <div>
          <h3
            className="text-[13px] font-semibold uppercase tracking-[0.06em]"
            style={{ color: "var(--text-2, hsl(220 10% 56%))" }}
          >
            Leads — daily
          </h3>
          <p
            className="text-[11.5px] mt-1"
            style={{ color: "var(--text-3, hsl(220 10% 40%))" }}
          >
            Forms + LSA combined · {windowLabel.toLowerCase()}
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 h-6 text-[11px] font-medium border border-border/60 text-muted-foreground tabular-nums whitespace-nowrap">
          <Calendar className="h-3 w-3" />
          {windowLabel}
        </span>
      </div>
      <div className="px-4 py-3">
        <AreaSparkline
          buckets={buckets}
          accent="text-primary"
          label="leads-daily"
          height={280}
        />
      </div>
    </AnalyticsCard>
  );
}
