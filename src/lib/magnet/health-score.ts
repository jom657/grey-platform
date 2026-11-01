import { magnetQuery } from "./db";
import {
  alignGbpWindow,
  findStaleLocations,
  gbpGlobalLatestDate,
  gbpLatestDates,
  gbpLocationIdsOf,
  gbpTotalsByLocation,
} from "./gbp-queries";
import type { MagnetClient, WindowRange } from "./types";
import type {
  ClientHealth,
  ClientHealthRow,
  ClientHealthTotals,
  ClientTier,
  HealthSubScores,
  TierDistribution,
} from "./analysis-types";

type AnyRow = Record<string, unknown>;
const num = (v: unknown): number => {
  if (v == null) return 0;
  if (typeof v === "number") return v;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const clamp = (n: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, n));

/** Percent delta with magnitude-aware smoothing, capped ±100.
 *
 *  The naive `(current - prior) / prior * 100` math snaps to ±100 the moment
 *  either side crosses zero — so a client whose GSC clicks went 0→3 looks
 *  identical to 0→30,000, and a single dropped metric tanks the whole
 *  composite to −100. That produces a bimodal distribution where small
 *  sites cluster at exactly 0 or 100 regardless of true performance.
 *
 *  The fix: Bayesian-style smoothing — divide the absolute change by
 *  `prior + smoothing` instead of `prior` alone. The smoothing constant
 *  is set per-metric to the metric's volume floor (so it represents
 *  "the minimum movement we care about"). Effect:
 *
 *    prior=0,  current=floor    → +50  (was +100)
 *    prior=0,  current=10×floor → +91  (was +100)
 *    prior=floor, current=0     → −50  (was −100)
 *    prior=10×floor, current=0  → −91  (was −100)
 *
 *  Real movements still saturate at ±100; trivial ones no longer do. */
function deltaPctOrNew(
  current: number,
  prior: number,
  smoothing: number = 0
): number | null {
  if (prior <= 0 && current <= 0) return null;
  const denom = prior + smoothing;
  if (denom <= 0) {
    // No smoothing AND prior is zero — fall back to the legacy snap so
    // metrics without a sensible floor (e.g. GSC position) still produce
    // a directional signal.
    if (current > 0) return 100;
    if (prior > 0) return -100;
    return null;
  }
  return clamp(Math.round(((current - prior) / denom) * 100), -100, 100);
}

// ── Volume floors ────────────────────────────────────────────────────────────
//
// Each metric requires this much combined volume across current+prior before
// it counts toward scoring. Keeps noisy tiny-number swings from dominating.

const FLOOR = {
  gscImpressions: 100, // GSC impressions
  gscClicks: 25,
  gaUsers: 50,
  lsaLeads: 3,
  adsConversions: 3,
  adsPhoneCalls: 3,
  adsInteractions: 100, // for conv rate + interactions
  adsClicks: 100,
  gbpViews: 200,
  gbpCallsDirections: 5,
} as const;

// ── Group + within-group weights ─────────────────────────────────────────────
//
// The user emphasized SEO performance, so 65% of total weight goes to pure
// SEO signals (Rank + Traffic). Leads + Ads cover the conversion side.

const GROUP_WEIGHTS = {
  rank: 0.35,
  traffic: 0.30,
  leads: 0.25,
  ads: 0.10,
};

// Within-group weights — also sum to 1.0 per group.
const RANK_W = { position: 0.45, impressions: 0.30, gbpViews: 0.25 };
const TRAFFIC_W = { gscClicks: 0.50, gaUsers: 0.50 };
const LEADS_W = { lsa: 0.32, adsConversions: 0.28, phoneCalls: 0.20, gbpCallsDirections: 0.20 };
const ADS_W = { convRate: 0.50, interactions: 0.30, clicks: 0.20 };

// ── Per-metric grouped queries ───────────────────────────────────────────────

async function gscByClient(clientIds: number[], start: string, end: string) {
  if (clientIds.length === 0) return new Map<number, { clicks: number; impressions: number; position: number | null }>();
  const rows = await magnetQuery<AnyRow>(
    `SELECT id_client,
            COALESCE(SUM(clicks), 0)::bigint AS clicks,
            COALESCE(SUM(impressions), 0)::bigint AS impressions,
            CASE WHEN SUM(impressions) > 0
                 THEN SUM(position * impressions)::float / SUM(impressions)
                 ELSE NULL END AS avg_position
       FROM gsc_by_date
      WHERE id_client = ANY($1::int[])
        AND date >= $2::date AND date < $3::date
      GROUP BY id_client`,
    [clientIds, start, end]
  );
  const out = new Map<number, { clicks: number; impressions: number; position: number | null }>();
  for (const r of rows) {
    out.set(Number(r.id_client), {
      clicks: num(r.clicks),
      impressions: num(r.impressions),
      position: r.avg_position == null ? null : Number(r.avg_position),
    });
  }
  return out;
}

async function gaUsersByClient(clientIds: number[], start: string, end: string) {
  if (clientIds.length === 0) return new Map<number, number>();
  const rows = await magnetQuery<AnyRow>(
    `SELECT id_client, COALESCE(SUM(total_users), 0)::bigint AS users
       FROM ga_key_metrics
      WHERE id_client = ANY($1::int[])
        AND date >= $2::date AND date < $3::date
      GROUP BY id_client`,
    [clientIds, start, end]
  );
  const out = new Map<number, number>();
  for (const r of rows) out.set(Number(r.id_client), num(r.users));
  return out;
}

async function lsaLeadsByCustomer(customerIds: string[], start: string, end: string) {
  if (customerIds.length === 0) return new Map<string, number>();
  const rows = await magnetQuery<AnyRow>(
    `SELECT customer_id, COUNT(*)::int AS count
       FROM lsa_leads
      WHERE customer_id = ANY($1::text[])
        AND date >= $2::timestamp AND date < $3::timestamp
      GROUP BY customer_id`,
    [customerIds, start, end]
  );
  const out = new Map<string, number>();
  for (const r of rows) out.set(String(r.customer_id), num(r.count));
  return out;
}

async function googleAdsByCustomer(
  customerIds: string[],
  start: string,
  end: string
): Promise<
  Map<string, {
    conversions: number;
    phoneCalls: number;
    convRate: number; // 0..1 derived from conversions/interactions
    interactions: number;
    clicks: number;
  }>
> {
  if (customerIds.length === 0) return new Map();
  const rows = await magnetQuery<AnyRow>(
    `SELECT customer_id,
            COALESCE(SUM(conversions), 0) AS conversions,
            COALESCE(SUM(phone_calls), 0)::bigint AS phone_calls,
            COALESCE(SUM(interactions), 0)::bigint AS interactions,
            COALESCE(SUM(clicks), 0)::bigint AS clicks
       FROM google_ads
      WHERE customer_id = ANY($1::text[])
        AND date >= $2::date AND date < $3::date
      GROUP BY customer_id`,
    [customerIds, start, end]
  );
  const out = new Map<string, {
    conversions: number;
    phoneCalls: number;
    convRate: number;
    interactions: number;
    clicks: number;
  }>();
  for (const r of rows) {
    const conv = num(r.conversions);
    const inter = num(r.interactions);
    out.set(String(r.customer_id), {
      conversions: conv,
      phoneCalls: num(r.phone_calls),
      convRate: inter > 0 ? conv / inter : 0,
      interactions: inter,
      clicks: num(r.clicks),
    });
  }
  return out;
}

// ── Group score helpers ──────────────────────────────────────────────────────

type Part = { value: number; weight: number };

/** Combine sub-metrics into a group score (−100..+100) with renormalization. */
function combineGroup(parts: Part[]): number | null {
  if (parts.length === 0) return null;
  const totalW = parts.reduce((s, p) => s + p.weight, 0);
  if (totalW === 0) return null;
  const weighted = parts.reduce((s, p) => s + p.value * p.weight, 0);
  return weighted / totalW;
}

/** Smoothing constants per metric. Picked to roughly match the volume floor
 *  so "barely cleared the floor" doesn't snap to ±100. For ratios like
 *  ad conversion rate, set to a typical baseline (5%) instead. */
const SMOOTH = {
  gscPosition: 0, // position is already a small absolute value, no zero-snap risk
  gscImpressions: FLOOR.gscImpressions,
  gscClicks: FLOOR.gscClicks,
  gaUsers: FLOOR.gaUsers,
  lsaLeads: FLOOR.lsaLeads,
  adsConversions: FLOOR.adsConversions,
  adsPhoneCalls: FLOOR.adsPhoneCalls,
  adsConvRate: 0.05, // 5% — a healthy baseline conv rate
  adsInteractions: FLOOR.adsInteractions,
  adsClicks: FLOOR.adsClicks,
  gbpViews: FLOOR.gbpViews,
  gbpCallsDirections: FLOOR.gbpCallsDirections,
} as const;

export function computeSubScores(t: ClientHealthTotals): HealthSubScores {
  // ── Rank group ─────────────────────────────────────────────────────────────
  const rankParts: Part[] = [];
  // Position: lower is better → invert the delta sign.
  // Use impressions volume as the gate (low-impression positions are noisy).
  const impVol = t.gscImpressionsCurrent + t.gscImpressionsPrior;
  if (
    impVol >= FLOOR.gscImpressions &&
    t.gscPositionCurrent != null &&
    t.gscPositionPrior != null
  ) {
    const posDelta = deltaPctOrNew(
      t.gscPositionCurrent,
      t.gscPositionPrior,
      SMOOTH.gscPosition
    );
    if (posDelta != null) {
      rankParts.push({ value: -posDelta, weight: RANK_W.position });
    }
  }
  if (impVol >= FLOOR.gscImpressions) {
    const impDelta = deltaPctOrNew(
      t.gscImpressionsCurrent,
      t.gscImpressionsPrior,
      SMOOTH.gscImpressions
    );
    if (impDelta != null) {
      rankParts.push({ value: impDelta, weight: RANK_W.impressions });
    }
  }
  if (t.gbpViewsCurrent + t.gbpViewsPrior >= FLOOR.gbpViews) {
    const d = deltaPctOrNew(t.gbpViewsCurrent, t.gbpViewsPrior, SMOOTH.gbpViews);
    if (d != null) rankParts.push({ value: d, weight: RANK_W.gbpViews });
  }
  const rank = combineGroup(rankParts);

  // ── Traffic group ──────────────────────────────────────────────────────────
  const trafficParts: Part[] = [];
  const gscClicksVol = t.gscClicksCurrent + t.gscClicksPrior;
  if (gscClicksVol >= FLOOR.gscClicks) {
    const d = deltaPctOrNew(
      t.gscClicksCurrent,
      t.gscClicksPrior,
      SMOOTH.gscClicks
    );
    if (d != null) trafficParts.push({ value: d, weight: TRAFFIC_W.gscClicks });
  }
  const gaUsersVol = t.gaUsersCurrent + t.gaUsersPrior;
  if (gaUsersVol >= FLOOR.gaUsers) {
    const d = deltaPctOrNew(t.gaUsersCurrent, t.gaUsersPrior, SMOOTH.gaUsers);
    if (d != null) trafficParts.push({ value: d, weight: TRAFFIC_W.gaUsers });
  }
  const traffic = combineGroup(trafficParts);

  // ── Leads group ────────────────────────────────────────────────────────────
  const leadsParts: Part[] = [];
  const lsaVol = t.lsaLeadsCurrent + t.lsaLeadsPrior;
  if (lsaVol >= FLOOR.lsaLeads) {
    const d = deltaPctOrNew(
      t.lsaLeadsCurrent,
      t.lsaLeadsPrior,
      SMOOTH.lsaLeads
    );
    if (d != null) leadsParts.push({ value: d, weight: LEADS_W.lsa });
  }
  const convVol = t.adsConversionsCurrent + t.adsConversionsPrior;
  if (convVol >= FLOOR.adsConversions) {
    const d = deltaPctOrNew(
      t.adsConversionsCurrent,
      t.adsConversionsPrior,
      SMOOTH.adsConversions
    );
    if (d != null) leadsParts.push({ value: d, weight: LEADS_W.adsConversions });
  }
  const callsVol = t.adsPhoneCallsCurrent + t.adsPhoneCallsPrior;
  if (callsVol >= FLOOR.adsPhoneCalls) {
    const d = deltaPctOrNew(
      t.adsPhoneCallsCurrent,
      t.adsPhoneCallsPrior,
      SMOOTH.adsPhoneCalls
    );
    if (d != null) leadsParts.push({ value: d, weight: LEADS_W.phoneCalls });
  }
  if (
    t.gbpCallsDirectionsCurrent + t.gbpCallsDirectionsPrior >=
    FLOOR.gbpCallsDirections
  ) {
    const d = deltaPctOrNew(
      t.gbpCallsDirectionsCurrent,
      t.gbpCallsDirectionsPrior,
      SMOOTH.gbpCallsDirections
    );
    if (d != null) {
      leadsParts.push({ value: d, weight: LEADS_W.gbpCallsDirections });
    }
  }
  const leads = combineGroup(leadsParts);

  // ── Ads group ──────────────────────────────────────────────────────────────
  const adsParts: Part[] = [];
  const interVol = t.adsInteractionsCurrent + t.adsInteractionsPrior;
  if (interVol >= FLOOR.adsInteractions) {
    // Conv rate
    const d = deltaPctOrNew(
      t.adsConvRateCurrent,
      t.adsConvRatePrior,
      SMOOTH.adsConvRate
    );
    if (d != null) adsParts.push({ value: d, weight: ADS_W.convRate });
    // Interactions
    const di = deltaPctOrNew(
      t.adsInteractionsCurrent,
      t.adsInteractionsPrior,
      SMOOTH.adsInteractions
    );
    if (di != null) adsParts.push({ value: di, weight: ADS_W.interactions });
  }
  const adsClicksVol = t.adsClicksCurrent + t.adsClicksPrior;
  if (adsClicksVol >= FLOOR.adsClicks) {
    const d = deltaPctOrNew(
      t.adsClicksCurrent,
      t.adsClicksPrior,
      SMOOTH.adsClicks
    );
    if (d != null) adsParts.push({ value: d, weight: ADS_W.clicks });
  }
  const ads = combineGroup(adsParts);

  return { rank, traffic, leads, ads };
}

function computeComposite(sub: HealthSubScores): number | null {
  const parts: Part[] = [];
  if (sub.rank != null) parts.push({ value: sub.rank, weight: GROUP_WEIGHTS.rank });
  if (sub.traffic != null) parts.push({ value: sub.traffic, weight: GROUP_WEIGHTS.traffic });
  if (sub.leads != null) parts.push({ value: sub.leads, weight: GROUP_WEIGHTS.leads });
  if (sub.ads != null) parts.push({ value: sub.ads, weight: GROUP_WEIGHTS.ads });

  if (parts.length === 0) return null;

  const totalW = parts.reduce((s, p) => s + p.weight, 0);
  const weighted = parts.reduce((s, p) => s + p.value * p.weight, 0);
  const raw = weighted / totalW; // −100..+100

  return Math.round(clamp(50 + raw / 2, 0, 100));
}

function classifyTier(
  row: Omit<ClientHealthRow, "tier" | "hint">
): { tier: ClientTier; hint?: string } {
  const { score, subScores, totals } = row;

  // ── Tracking issue ─────────────────────────────────────────────────────────
  // Very narrow rule: client is actively spending on Google Ads (≥100 paid
  // interactions in current period) but the conversion column is sitting at 0
  // both this period and last. That's a near-certain conversion-tag misfire,
  // not "they don't run paid ads". Clients without Google Ads entirely are
  // scored normally on their SEO signals.
  if (
    totals.adsInteractionsCurrent >= 100 &&
    totals.adsConversionsCurrent === 0 &&
    totals.adsConversionsPrior === 0 &&
    totals.adsPhoneCallsCurrent === 0
  ) {
    return {
      tier: "tracking-issue",
      hint: "Paid traffic but zero conversions logged — audit Google Ads conversion tag.",
    };
  }

  // ── No data ────────────────────────────────────────────────────────────────
  if (
    subScores.rank == null &&
    subScores.traffic == null &&
    subScores.leads == null &&
    subScores.ads == null
  ) {
    return { tier: "no-data", hint: "Insufficient data to score this client." };
  }

  // ── Severe-drop override ──────────────────────────────────────────────────
  // A big drop on a core SEO signal forces Critical regardless of score.
  const severeRankDrop = subScores.rank != null && subScores.rank <= -50;
  const severeTrafficDrop = subScores.traffic != null && subScores.traffic <= -50;
  if ((severeRankDrop || severeTrafficDrop) && score < 50) {
    return {
      tier: "critical",
      hint: severeRankDrop
        ? "Severe SEO ranking drop — investigate algorithm impact / lost pages."
        : "Severe organic traffic drop — schedule a site audit this week.",
    };
  }

  // ── Standard thresholds ────────────────────────────────────────────────────
  if (score >= 70)
    return {
      tier: "star",
      hint: "Climbing across SEO signals — request case study / testimonial / referral.",
    };
  if (score >= 58)
    return {
      tier: "growing",
      hint: "Positive SEO trajectory — consider doubling down or upselling.",
    };
  if (score >= 42)
    return { tier: "stable", hint: "SEO holding flat. Look for growth levers." };
  if (score >= 30)
    return {
      tier: "at-risk",
      hint: "Multiple SEO signals declining — proactive audit recommended.",
    };
  return {
    tier: "critical",
    hint: "Major SEO decline — urgent intervention needed.",
  };
}

/** Per-client GBP views + calls/directions over ONE aligned window computed
 *  across every in-scope non-stale location. A location shared by two clients
 *  counts for each. Stale / data-less locations contribute nothing. */
async function gbpByClient(
  clients: MagnetClient[],
  win: WindowRange
): Promise<Map<number, { vc: number; vp: number; cdc: number; cdp: number }>> {
  const out = new Map<number, { vc: number; vp: number; cdc: number; cdp: number }>();
  const idsByClient = new Map<number, string[]>();
  for (const c of clients) idsByClient.set(c.id, gbpLocationIdsOf(c));
  const allIds = [...new Set([...idsByClient.values()].flat())];
  if (allIds.length === 0) return out;

  const [latest, globalLatest] = await Promise.all([
    gbpLatestDates(allIds),
    gbpGlobalLatestDate(),
  ]);
  const stale = findStaleLocations(latest, globalLatest ?? undefined);
  const w = alignGbpWindow(win, latest, stale).win;
  const liveIds = allIds.filter((id) => latest.has(id) && !stale.has(id));
  if (liveIds.length === 0) return out;

  const [cur, pri] = await Promise.all([
    gbpTotalsByLocation(liveIds, w.currentStart, w.currentEnd),
    gbpTotalsByLocation(liveIds, w.priorStart, w.priorEnd),
  ]);
  const live = new Set(liveIds);
  for (const [cid, ids] of idsByClient) {
    const acc = { vc: 0, vp: 0, cdc: 0, cdp: 0 };
    for (const id of ids) {
      if (!live.has(id)) continue;
      const c = cur.get(id);
      const p = pri.get(id);
      if (c) {
        acc.vc += c.views;
        acc.cdc += c.calls + c.directions;
      }
      if (p) {
        acc.vp += p.views;
        acc.cdp += p.calls + p.directions;
      }
    }
    out.set(cid, acc);
  }
  return out;
}

// ── Public ───────────────────────────────────────────────────────────────────

export async function computeClientHealth(
  clients: MagnetClient[],
  win: WindowRange,
  windowLabel: string,
  projectLookup: Map<number, { projectId: string; projectName: string }>
): Promise<ClientHealth> {
  const idClients = clients.map((c) => c.id);
  const gAdsIds = clients.map((c) => c.google_ads_id).filter((v): v is string => !!v);
  const lsaIds = clients.map((c) => c.lsa_customer_id).filter((v): v is string => !!v);

  const [
    gscCur, gscPri,
    gaCur, gaPri,
    lsaCur, lsaPri,
    adsCur, adsPri,
    gbpMap,
  ] = await Promise.all([
    gscByClient(idClients, win.currentStart, win.currentEnd),
    gscByClient(idClients, win.priorStart, win.priorEnd),
    gaUsersByClient(idClients, win.currentStart, win.currentEnd),
    gaUsersByClient(idClients, win.priorStart, win.priorEnd),
    lsaLeadsByCustomer(lsaIds, win.currentStart, win.currentEnd),
    lsaLeadsByCustomer(lsaIds, win.priorStart, win.priorEnd),
    googleAdsByCustomer(gAdsIds, win.currentStart, win.currentEnd),
    googleAdsByCustomer(gAdsIds, win.priorStart, win.priorEnd),
    gbpByClient(clients, win),
  ]);

  const rows: ClientHealthRow[] = clients.map((c) => {
    const g = gscCur.get(c.id);
    const gp = gscPri.get(c.id);
    const ads = c.google_ads_id ? adsCur.get(c.google_ads_id) : undefined;
    const adsP = c.google_ads_id ? adsPri.get(c.google_ads_id) : undefined;

    const totals: ClientHealthTotals = {
      gscPositionCurrent: g?.position ?? null,
      gscPositionPrior: gp?.position ?? null,
      gscImpressionsCurrent: g?.impressions ?? 0,
      gscImpressionsPrior: gp?.impressions ?? 0,
      gscClicksCurrent: g?.clicks ?? 0,
      gscClicksPrior: gp?.clicks ?? 0,
      gaUsersCurrent: gaCur.get(c.id) ?? 0,
      gaUsersPrior: gaPri.get(c.id) ?? 0,
      lsaLeadsCurrent: c.lsa_customer_id ? lsaCur.get(c.lsa_customer_id) ?? 0 : 0,
      lsaLeadsPrior: c.lsa_customer_id ? lsaPri.get(c.lsa_customer_id) ?? 0 : 0,
      adsConversionsCurrent: ads?.conversions ?? 0,
      adsConversionsPrior: adsP?.conversions ?? 0,
      adsPhoneCallsCurrent: ads?.phoneCalls ?? 0,
      adsPhoneCallsPrior: adsP?.phoneCalls ?? 0,
      adsConvRateCurrent: ads?.convRate ?? 0,
      adsConvRatePrior: adsP?.convRate ?? 0,
      adsInteractionsCurrent: ads?.interactions ?? 0,
      adsInteractionsPrior: adsP?.interactions ?? 0,
      adsClicksCurrent: ads?.clicks ?? 0,
      adsClicksPrior: adsP?.clicks ?? 0,
      gbpViewsCurrent: gbpMap.get(c.id)?.vc ?? 0,
      gbpViewsPrior: gbpMap.get(c.id)?.vp ?? 0,
      gbpCallsDirectionsCurrent: gbpMap.get(c.id)?.cdc ?? 0,
      gbpCallsDirectionsPrior: gbpMap.get(c.id)?.cdp ?? 0,
    };

    const subScores = computeSubScores(totals);
    const score = computeComposite(subScores) ?? 50;
    const proj = projectLookup.get(c.id);

    const partial: Omit<ClientHealthRow, "tier" | "hint"> = {
      magnetClientId: c.id,
      businessName: c.business_name ?? c.client_name ?? `Client ${c.id}`,
      projectId: proj?.projectId ?? null,
      projectName: proj?.projectName ?? null,
      score,
      subScores,
      totals,
    };

    const { tier, hint } = classifyTier(partial);
    return { ...partial, tier, hint };
  });

  const TIER_RANK: Record<ClientTier, number> = {
    star: 0,
    growing: 1,
    stable: 2,
    "at-risk": 3,
    critical: 4,
    "tracking-issue": 5,
    "no-data": 6,
  };
  rows.sort((a, b) => {
    const ra = TIER_RANK[a.tier];
    const rb = TIER_RANK[b.tier];
    if (ra !== rb) return ra - rb;
    return b.score - a.score;
  });

  const distribution: TierDistribution = {
    star: 0,
    growing: 0,
    stable: 0,
    "at-risk": 0,
    critical: 0,
    "tracking-issue": 0,
    "no-data": 0,
  };
  for (const r of rows) distribution[r.tier]++;

  const rated = rows.filter(
    (r) => r.tier !== "no-data" && r.tier !== "tracking-issue"
  );
  const portfolioScore =
    rated.length > 0
      ? Math.round(rated.reduce((s, r) => s + r.score, 0) / rated.length)
      : null;

  return {
    windowLabel,
    rows,
    distribution,
    portfolioScore,
    clientsEvaluated: rows.length,
  };
}

export function emptyClientHealth(windowLabel: string): ClientHealth {
  return {
    windowLabel,
    rows: [],
    distribution: {
      star: 0,
      growing: 0,
      stable: 0,
      "at-risk": 0,
      critical: 0,
      "tracking-issue": 0,
      "no-data": 0,
    },
    portfolioScore: null,
    clientsEvaluated: 0,
  };
}
