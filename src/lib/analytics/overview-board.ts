// The "All clients" overview board: Improving / Needs attention lists, campaign
// flags, "New" handling and coverage. Pure: built from the store reads, so it
// has no runtime dependency on the store (types only).
import type { AiTraffic, AdChannel, CampaignRow, ChannelTotals, ClientCoverage, CoverageKind } from "../analytics-store/read";
import type { ClientHealth, ClientHealthRow, ClientTier, HealthGroup } from "./analysis-types";
import { pickDriver } from "./analysis";
import type { ClientRow } from "./types";

export type TrendCell =
  | { kind: "rated"; score: number; tier: Exclude<ClientTier, "no-data" | "tracking-issue">; driver: { group: HealthGroup; value: number } | null }
  | { kind: "new" }
  | { kind: "tracking" };
export type BoardClient = {
  clientId: string;
  businessName: string;
  trend: TrendCell;
  leads: number;
  leadsPrior: number | null; // null = uncovered
  spend: number;
  cpl: number | null; // null without leads and spend
  gscClicks: number;
  gscClicksPrior: number | null;
};
export type BoardListItem = {
  clientId: string;
  businessName: string;
  score: number | null;
  label: string | null;
  driver: { group: HealthGroup; value: number } | null;
};
export type CampaignFlag = "no-results" | "cpr-up";
export type BoardCampaign = CampaignRow & { cpr: number | null; cprPrior: number | null; flag: CampaignFlag | null };
export type BoardChannel = ChannelTotals & { covered: boolean; cpr: number | null; cprPrior: number | null };
export type KpiCoverage = { leads: boolean; spend: boolean; gscClicks: boolean; sessions: boolean; aiVisits: boolean };
export type OverviewBoard = {
  clients: BoardClient[];
  improving: BoardListItem[];
  attention: BoardListItem[];
  campaigns: BoardCampaign[];
  channels: BoardChannel[];
  aiTraffic: AiTraffic & { covered: boolean };
  kpiCovered: KpiCoverage;
};

export const ATTENTION_TRACKING_LABEL = "Ads spending, no conversions tracked";

const IMPROVING_MIN = 58;
const ATTENTION_MAX = 42;
const LIST_MAX = 5;
const NO_RESULTS_SPEND = 100;
const CPR_UP_MIN_PRIOR_RESULTS = 3;
const CPR_UP_FACTOR = 1.5;

const FEEDS: Record<keyof KpiCoverage, CoverageKind[]> = {
  leads: ["forms", "lsa"],
  spend: ["ads", "fb", "lsa"],
  gscClicks: ["gsc"],
  sessions: ["ga"],
  aiVisits: ["ga"],
};

// For client figures, a kind absent from coverage means the client has no such source,
// so there is no prior data to show; only an explicit false marks a gap.
/** Covered when every feeding kind the client has is true (no kinds present: nothing to be uncovered). */
function coveredFor(cov: ClientCoverage | undefined, kinds: CoverageKind[]): boolean {
  return kinds.every((k) => cov?.[k] !== false);
}
function hasAny(cov: ClientCoverage | undefined, kinds: CoverageKind[]): boolean {
  return kinds.some((k) => cov?.[k] !== undefined);
}
/** Portfolio: covered for every client that has any of the kinds. */
function portfolioCovered(coverage: Map<string, ClientCoverage>, kinds: CoverageKind[]): boolean {
  for (const cov of coverage.values()) if (hasAny(cov, kinds) && !coveredFor(cov, kinds)) return false;
  return true;
}

function cprOf(spend: number | null, results: number | null): number | null {
  if (spend == null || results == null || results <= 0) return null;
  return spend / results;
}

const CHANNEL_KIND: Record<AdChannel, CoverageKind> = { "google-ads": "ads", "facebook-ads": "fb", lsa: "lsa" };

function buildCampaigns(campaigns: CampaignRow[], coverage: Map<string, ClientCoverage>): BoardCampaign[] {
  const out = campaigns.map((c): BoardCampaign => {
    const kind = CHANNEL_KIND[c.channel];
    const priorCounts = coverage.get(c.clientId)?.[kind] === true;
    const spendPrior = priorCounts ? c.spendPrior : null;
    const resultsPrior = priorCounts ? c.resultsPrior : null;
    const cpr = cprOf(c.spend, c.results);
    const cprPrior = cprOf(spendPrior, resultsPrior);
    let flag: CampaignFlag | null = null;
    if (c.spend >= NO_RESULTS_SPEND && c.results === 0) flag = "no-results";
    else if (
      resultsPrior != null &&
      resultsPrior >= CPR_UP_MIN_PRIOR_RESULTS &&
      cpr != null &&
      cprPrior != null &&
      cpr >= cprPrior * CPR_UP_FACTOR
    )
      flag = "cpr-up";
    return { ...c, spendPrior, resultsPrior, cpr, cprPrior, flag };
  });
  const rank = (f: CampaignFlag | null) => (f === "no-results" ? 0 : f === "cpr-up" ? 1 : 2);
  return out.sort((a, b) => rank(a.flag) - rank(b.flag) || b.spend - a.spend);
}

function trendOf(h: ClientHealthRow | undefined): TrendCell {
  if (!h || h.tier === "no-data") return { kind: "new" };
  if (h.tier === "tracking-issue") return { kind: "tracking" };
  return { kind: "rated", score: h.score, tier: h.tier, driver: pickDriver(h) };
}

export function buildOverviewBoard(input: {
  health: ClientHealth;
  rows: ClientRow[];
  coverage: Map<string, ClientCoverage>;
  campaigns: CampaignRow[];
  channels: ChannelTotals[];
  aiTraffic: AiTraffic;
}): OverviewBoard {
  const { health, rows, coverage } = input;
  const healthById = new Map(health.rows.map((h) => [h.clientId, h]));

  const clients = rows
    .map((r): BoardClient => {
      const cov = coverage.get(r.clientId);
      const leadsCovered = coveredFor(cov, FEEDS.leads);
      const clicksCovered = coveredFor(cov, FEEDS.gscClicks);
      return {
        clientId: r.clientId,
        businessName: r.businessName,
        trend: trendOf(healthById.get(r.clientId)),
        leads: r.leads,
        leadsPrior: leadsCovered && r.prior ? r.prior.leads : null,
        spend: r.spend,
        cpl: r.leads > 0 && r.spend > 0 ? r.spend / r.leads : null,
        gscClicks: r.gscClicks,
        gscClicksPrior: clicksCovered && r.prior ? r.prior.gscClicks : null,
      };
    })
    .sort((a, b) => b.leads - a.leads);

  const rated = health.rows.filter((h) => h.tier !== "no-data" && h.tier !== "tracking-issue");
  const item = (h: ClientHealthRow, label: string | null, score: number | null): BoardListItem => ({
    clientId: h.clientId,
    businessName: h.businessName,
    score,
    label,
    driver: score == null ? null : pickDriver(h),
  });
  const improving = rated
    .filter((h) => h.score >= IMPROVING_MIN)
    .sort((a, b) => b.score - a.score)
    .slice(0, LIST_MAX)
    .map((h) => item(h, null, h.score));
  const attention = [
    ...health.rows.filter((h) => h.tier === "tracking-issue").map((h) => item(h, ATTENTION_TRACKING_LABEL, null)),
    ...rated
      .filter((h) => h.score < ATTENTION_MAX)
      .sort((a, b) => a.score - b.score)
      .map((h) => item(h, null, h.score)),
  ].slice(0, LIST_MAX);

  const channels = input.channels.map(
    (c): BoardChannel => {
      const covered = portfolioCovered(coverage, [CHANNEL_KIND[c.channel]]);
      return {
        ...c,
        covered,
        cpr: cprOf(c.spend, c.results),
        cprPrior: covered ? cprOf(c.spendPrior, c.resultsPrior) : null,
      };
    }
  );

  const kpiCovered: KpiCoverage = {
    leads: portfolioCovered(coverage, FEEDS.leads),
    spend: portfolioCovered(coverage, FEEDS.spend),
    gscClicks: portfolioCovered(coverage, FEEDS.gscClicks),
    sessions: portfolioCovered(coverage, FEEDS.sessions),
    aiVisits: portfolioCovered(coverage, FEEDS.aiVisits),
  };

  return {
    clients,
    improving,
    attention,
    campaigns: buildCampaigns(input.campaigns, coverage),
    channels,
    aiTraffic: { ...input.aiTraffic, covered: kpiCovered.aiVisits },
    kpiCovered,
  };
}
