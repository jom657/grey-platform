// Client-sized analytics for the dashboard's Analytics view: pure mappers from the store sections
// (Search Console, GA4, Business Profile) to plain-language figures. A part with nothing is null.
import type { GaSection, GbpSection, GscSection } from "@/lib/analytics/detailed-types";
import { shiftMonth } from "@/lib/reports/months";
import type { ChannelName, Fig, ReportAnalytics } from "@/lib/reports/report-core";

const HISTORY_MONTHS = 6;

export function channelName(gaChannel: string): ChannelName {
  const c = gaChannel.trim().toLowerCase();
  if (c === "organic search") return "Google search";
  if (c === "direct") return "Typed it in";
  if (c === "organic maps") return "Google Maps";
  if (/^paid|display|cross-network/.test(c)) return "Ads";
  if (/social/.test(c)) return "Social media";
  if (c === "email") return "Email";
  return "Other websites";
}

export function toChannels(ga: GaSection | null): ReportAnalytics["channels"] {
  const merged = new Map<ChannelName, number>();
  for (const r of ga?.sessionsByChannel ?? []) {
    if (!(r.sessions > 0)) continue;
    const name = channelName(r.channel);
    merged.set(name, (merged.get(name) ?? 0) + r.sessions);
  }
  const total = [...merged.values()].reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  return [...merged.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, sessions]) => ({ name, sessions, share: Math.round((sessions / total) * 100) }));
}

export function toSearch(gsc: GscSection | null, priorCovered: boolean): ReportAnalytics["search"] {
  const cur = gsc?.summary;
  if (!gsc || !cur || (cur.clicks === 0 && cur.impressions === 0)) return null;
  const prior = priorCovered ? gsc.priorSummary : undefined;
  const fig = (value: number, prev: number | undefined): Fig => ({ value, prev: prev !== undefined && prev > 0 ? prev : null });
  return {
    clicks: fig(cur.clicks, prior?.clicks),
    impressions: fig(cur.impressions, prior?.impressions),
    position: fig(cur.avgPosition, prior?.avgPosition),
    daily: (gsc.daily ?? []).map((d, i) => ({ day: d.date, n: d.clicks, prev: priorCovered ? gsc.dailyPriorClicks?.[i]?.value ?? null : null })),
  };
}

export function toProfile(gbp: GbpSection | null): ReportAnalytics["profile"] {
  if (!gbp || !gbp.hasData) return null;
  const c = gbp.summary.current;
  return {
    directions: c.directions,
    calls: c.calls,
    website: c.websiteClicks,
    views: { search: c.viewsSearch, maps: c.viewsMaps, phone: c.viewsMobile, computer: c.viewsDesktop },
  };
}

/** The last 6 calendar months ending `lastMonth`; months before the first stored day are dropped, a month with no rows is n: null (never 0), null under 2 months. */
export function toHistory(
  gscDaily: { date: string; clicks: number }[],
  gbpDaily: { date: string; actions: number }[],
  lastMonth: string,
): ReportAnalytics["history"] {
  const useGsc = gscDaily.length > 0;
  const rows = useGsc ? gscDaily.map((d) => ({ date: d.date, n: d.clicks })) : gbpDaily.map((d) => ({ date: d.date, n: d.actions }));
  if (!rows.length) return null;
  const first = rows.reduce((m, d) => (d.date < m ? d.date : m), rows[0].date).slice(0, 7);
  const totals = new Map<string, number>();
  for (const r of rows) totals.set(r.date.slice(0, 7), (totals.get(r.date.slice(0, 7)) ?? 0) + r.n);
  const months: { month: string; n: number | null }[] = [];
  for (let i = HISTORY_MONTHS - 1; i >= 0; i--) {
    const month = shiftMonth(lastMonth, -i);
    if (month >= first) months.push({ month, n: totals.get(month) ?? null });
  }
  return months.length >= 2 ? { metric: useGsc ? "clicks" : "actions", months } : null;
}
