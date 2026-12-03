import { SourceKpiCard } from "@/components/analytics/source-primitives";
import { fmtMoney, fmtNum } from "@/components/analytics/number-format";
import type { PortalCell, PortalKpis } from "@/lib/portal/analytics";

// Headline KPIs for the agency portal (home and a client's Overview tab).
// A missing number shows "—" with the reason, never 0.

type Tile = { key: keyof PortalKpis; label: string; money?: boolean };

export const PORTAL_KPI_TILES: Tile[] = [
  { key: "leads", label: "Leads" },
  { key: "calls", label: "Calls" },
  { key: "spend", label: "Ad spend", money: true },
  { key: "gscClicks", label: "Search clicks" },
  { key: "sessions", label: "Website sessions" },
  { key: "gbpActions", label: "Profile actions" },
];

const REASON: Record<Exclude<PortalCell, object>, string> = {
  not_connected: "Not connected",
  not_available: "Not available yet",
  no_recent_data: "No recent data",
};

export function kpiTileProps(t: Tile, m: PortalCell) {
  if (typeof m === "string") return { label: t.label, value: "—", context: REASON[m] };
  const fmt = t.money ? fmtMoney : fmtNum;
  return { label: t.label, value: fmt(m.current), context: `vs ${fmt(m.prior)} prior`, current: m.current, prior: m.prior };
}

export function PortalKpiStrip({ kpis }: { kpis: PortalKpis }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {PORTAL_KPI_TILES.map((t) => (
        <SourceKpiCard key={t.key} {...kpiTileProps(t, kpis[t.key])} />
      ))}
    </div>
  );
}

/** Shown in place of analytics when the store can't be read right now. */
export function PortalAnalyticsUnavailable() {
  return (
    <p className="rounded-2xl border border-border/60 bg-card px-5 py-6 text-center text-sm text-muted-foreground">
      Analytics is unavailable right now. Please try again in a few minutes.
    </p>
  );
}
