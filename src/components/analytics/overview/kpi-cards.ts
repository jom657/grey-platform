// The six headline cards on the Overview, in the agreed order. "all" ends with Ad spend; "one"
// ends with Cost per lead (lower is better), or Ad spend when the client had no leads. With
// `links` (one client), a card whose source isn't connected reads "—", never 0.
import type { OverviewKpis, PlatformLinks } from "@/lib/analytics/types";
import { fmtMoney, fmtNum } from "../number-format";
import type { deriveKpiSparklines } from "../kpi-sparklines";

export type KpiCard = {
  key: string;
  label: string;
  value: string;
  current: number | null;
  prior: number | null;
  invert?: boolean;
  spark: number[];
  /** Why the value is "—" (shown under it). */
  context?: string;
};

type Sparks = ReturnType<typeof deriveKpiSparklines>;

const values = (s: { value: number }[]) => s.map((p) => p.value);

/** Cost per lead keeps cents under $1,000 ("$39.15"). */
function fmtCost(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (Math.abs(n) >= 1000) return fmtMoney(n);
  return `$${n.toFixed(2)}`;
}

const DASH = { value: "—", current: null, prior: null, invert: undefined, spark: [] as number[], context: "Not connected" };

/** Which connection each card needs; Ad spend and Leads need any one of theirs. */
function connected(key: string, links: PlatformLinks): boolean {
  switch (key) {
    case "gscClicks":
    case "gscImpressions":
      return links.gsc;
    case "gbpActions":
      return links.gbp;
    case "sessions":
      return links.ga;
    case "leads":
      return links.ghl || links.lsa;
    case "spend":
      return links.fb || links.googleAds;
    case "cpl":
      return (links.fb || links.googleAds) && (links.ghl || links.lsa);
    default:
      return true;
  }
}

export function kpiCards(kpis: OverviewKpis, sparks: Sparks, mode: "all" | "one", links: PlatformLinks | null = null): KpiCard[] {
  const gbp = kpis.gbpActions.hasData;
  const cards: KpiCard[] = [
    { key: "gscClicks", label: "Search clicks", value: fmtNum(kpis.gscClicks.current), current: kpis.gscClicks.current, prior: kpis.gscClicks.prior, spark: values(sparks.gscClicks) },
    { key: "gscImpressions", label: "Impressions", value: fmtNum(kpis.gscImpressions.current), current: kpis.gscImpressions.current, prior: kpis.gscImpressions.prior, spark: values(sparks.gscImpressions) },
    {
      key: "gbpActions",
      label: "Profile actions",
      value: gbp ? fmtNum(kpis.gbpActions.current) : "—",
      current: gbp ? kpis.gbpActions.current : null,
      prior: gbp ? kpis.gbpActions.prior : null,
      spark: gbp ? values(sparks.gbpActions) : [],
      context: gbp ? undefined : "No Business Profile data",
    },
    { key: "sessions", label: "Website sessions", value: fmtNum(kpis.sessions.current), current: kpis.sessions.current, prior: kpis.sessions.prior, spark: values(sparks.sessions) },
    { key: "leads", label: "Leads", value: fmtNum(kpis.leads.current), current: kpis.leads.current, prior: kpis.leads.prior, spark: values(sparks.leads) },
  ];
  const spend: KpiCard = { key: "spend", label: "Ad spend", value: fmtMoney(kpis.spend.current), current: kpis.spend.current, prior: kpis.spend.prior, spark: values(sparks.spend) };
  const leadsOk = !links || connected("leads", links);
  if (mode === "one" && leadsOk && kpis.leads.current > 0) {
    const cpl = kpis.spend.current / kpis.leads.current;
    const priorCpl = kpis.leads.prior > 0 ? kpis.spend.prior / kpis.leads.prior : null;
    cards.push({ key: "cpl", label: "Cost per lead", value: fmtCost(cpl), current: cpl, prior: priorCpl, invert: true, spark: [] });
  } else {
    cards.push(spend);
  }
  if (!links) return cards;
  return cards.map((c) => (connected(c.key, links) ? c : { ...c, ...DASH }));
}
