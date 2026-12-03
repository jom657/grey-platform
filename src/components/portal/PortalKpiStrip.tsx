import { SourceKpiCard, fmtMoney, fmtNum } from "@/components/analytics/source-primitives";
import type { PortalKpis, PortalMetric } from "@/lib/portal/analytics";

// Headline KPIs for the agency portal (home and a client's Overview tab).
// A source nobody in view has connected shows "—" with "Not connected";
// HighLevel calls show "Not available yet" until they're fetched.

type Tile = { key: keyof PortalKpis; label: string; money?: boolean };

const TILES: Tile[] = [
  { key: "leads", label: "Leads" },
  { key: "calls", label: "Calls" },
  { key: "spend", label: "Ad spend", money: true },
  { key: "gscClicks", label: "Search clicks" },
  { key: "sessions", label: "Website sessions" },
  { key: "gbpActions", label: "Profile actions" },
];

function tileProps(t: Tile, m: PortalMetric | "not_available") {
  if (m === "not_available") return { label: t.label, value: "—", context: "Not available yet" };
  if (m == null) return { label: t.label, value: "—", context: "Not connected" };
  const fmt = t.money ? fmtMoney : fmtNum;
  return { label: t.label, value: fmt(m.current), context: `vs ${fmt(m.prior)} prior`, current: m.current, prior: m.prior };
}

export function PortalKpiStrip({ kpis }: { kpis: PortalKpis }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {TILES.map((t) => (
        <SourceKpiCard key={t.key} {...tileProps(t, kpis[t.key])} />
      ))}
    </div>
  );
}
