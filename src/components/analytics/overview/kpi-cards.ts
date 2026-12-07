// The six headline cards on the Overview, in the agreed order. "all" ends with Ad spend; "one"
// ends with Cost per lead (lower is better), or Ad spend when the client had no leads. With
// `links` (one client), a card whose source isn't connected reads "—", never 0.
import type { OverviewKpis, PlatformLinks } from "@/lib/analytics/types";
import type { KpiCoverage } from "@/lib/analytics/overview-board";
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

/** The reason under a card whose source isn't connected. */
export const NOT_CONNECTED = "Not connected";

const DASH = { value: "—", current: null, prior: null, invert: undefined, spark: [] as number[], context: NOT_CONNECTED };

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

export type KpiBoard = { aiVisits: { current: number; prior: number }; kpiCovered: KpiCoverage };

/** All clients: Leads, Cost per lead, Ad spend, Search clicks, Website sessions, AI visits. A change
 *  shows only when the board says the earlier period is covered (none before the board loads). */
function allClientCards(kpis: OverviewKpis, sparks: Sparks, board: KpiBoard | null): KpiCard[] {
  const cov = board?.kpiCovered;
  const prior = (key: keyof KpiCoverage, v: number | null) => (cov?.[key] === true ? v : null);
  const { leads, spend } = kpis;
  const hasCpl = leads.current > 0 && spend.current > 0;
  const cpl = hasCpl ? spend.current / leads.current : null;
  const priorCpl = leads.prior > 0 && spend.prior > 0 ? spend.prior / leads.prior : null;
  const cplCovered = cov?.leads === true && cov?.spend === true;
  const ai = board?.aiVisits ?? null;
  return [
    { key: "leads", label: "Leads", value: fmtNum(leads.current), current: leads.current, prior: prior("leads", leads.prior), spark: values(sparks.leads) },
    {
      key: "cpl",
      label: "Cost per lead",
      value: cpl == null ? "—" : fmtCost(cpl),
      current: cpl,
      prior: cplCovered ? priorCpl : null,
      invert: true,
      spark: [],
    },
    { key: "spend", label: "Ad spend", value: fmtMoney(spend.current), current: spend.current, prior: prior("spend", spend.prior), spark: values(sparks.spend) },
    { key: "gscClicks", label: "Search clicks", value: fmtNum(kpis.gscClicks.current), current: kpis.gscClicks.current, prior: prior("gscClicks", kpis.gscClicks.prior), spark: values(sparks.gscClicks) },
    { key: "sessions", label: "Website sessions", value: fmtNum(kpis.sessions.current), current: kpis.sessions.current, prior: prior("sessions", kpis.sessions.prior), spark: values(sparks.sessions) },
    {
      key: "aiVisits",
      label: "AI visits",
      value: ai ? fmtNum(ai.current) : "—",
      current: ai ? ai.current : null,
      prior: ai ? prior("aiVisits", ai.prior) : null,
      spark: [],
    },
  ];
}

export function kpiCards(
  kpis: OverviewKpis,
  sparks: Sparks,
  mode: "all" | "one",
  links: PlatformLinks | null = null,
  board: KpiBoard | null = null
): KpiCard[] {
  if (mode === "all") return allClientCards(kpis, sparks, board);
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
