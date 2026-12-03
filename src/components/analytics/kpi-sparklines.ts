// Derive per-KPI daily series for the mini sparklines on each FeatureKpi
// tile. All series are pulled from the `detailed` payload that's already
// loaded for the Overview body, so no new server round-trip is needed.
//
// The series shapes intentionally match what `<Sparkline />` expects:
// `{ value: number }[]`. Dates are dropped — the spark renders raw
// progression, not an axis.

import type { DetailedAnalytics } from "@/lib/analytics/detailed-types";
import type { OverviewKpis } from "@/lib/analytics/types";

export type SparkPoint = { value: number };

/** Merge two same-length per-day series by summing matching indices.
 *  Falls back to whichever is non-empty when lengths differ. */
function mergeSum(
  a: { value: number }[],
  b: { value: number }[]
): SparkPoint[] {
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  const n = Math.min(a.length, b.length);
  const out: SparkPoint[] = [];
  for (let i = 0; i < n; i++) out.push({ value: a[i].value + b[i].value });
  return out;
}

export function deriveKpiSparklines(
  kpis: OverviewKpis,
  detailed: DetailedAnalytics | null
) {
  const fbSpend = (detailed?.fbAds.daily ?? []).map((d) => ({ value: d.spend }));
  const gAdsCost = (detailed?.googleAds.daily ?? []).map((d) => ({
    value: d.cost,
  }));
  const spend = mergeSum(fbSpend, gAdsCost);

  // Leads = forms + LSA per day. We have these arrays.
  const formsCount = (detailed?.ghlForms.daily ?? []).map((d) => ({
    value: d.count,
  }));
  const lsaCount = (detailed?.lsa.daily ?? []).map((d) => ({ value: d.count }));
  const leads = mergeSum(formsCount, lsaCount);
  // Final fallback — `OverviewKpis.leadsByDay` is built explicitly for the
  // leads sparkline on the page, so use it if the detailed payload is empty.
  const leadsSpark =
    leads.length > 0
      ? leads
      : kpis.leadsByDay.map((d) => ({ value: d.count }));

  const calls = (detailed?.ghlCalls.daily ?? []).map((d) => ({
    value: d.count,
  }));

  // GA "sessions" — the detailed payload exposes `total_users` per day, not
  // sessions. It's the closest proxy and tracks the same shape, so the
  // sparkline still reads correctly even though the headline number comes
  // from the dedicated ga_key_metrics.sessions query.
  const sessions = (detailed?.ga.keyMetricsDaily ?? []).map((d) => ({
    value: d.total_users,
  }));

  const gscClicks = (detailed?.gsc.daily ?? []).map((d) => ({
    value: d.clicks,
  }));
  const gscImpressions = (detailed?.gsc.daily ?? []).map((d) => ({
    value: d.impressions,
  }));

  const gbpActions = (detailed?.gbp?.daily ?? []).map((d) => ({
    value: d.actions,
  }));

  return {
    gbpActions,
    spend,
    leads: leadsSpark,
    calls,
    sessions,
    gscClicks,
    gscImpressions,
  };
}
