import { computeClientHealth } from "./health-score";
import type { MagnetClient, WindowRange } from "./types";
import type {
  ClientHealthRow,
  ClientMovementRow,
  HealthGroup,
  NarrativeBullet,
  NarrativeTone,
  OverallAnalysis,
} from "./analysis-types";

// ── Picking a headline sub-score per client ──────────────────────────────────
//
// The "headline" answers: which SEO pillar moved most for this client?
// Driven entirely off the SEO-weighted sub-scores so winners/losers reflect
// the same trajectory as the Client Health Score table.

function pickHeadline(row: ClientHealthRow): ClientMovementRow["headline"] {
  const candidates: { group: HealthGroup; value: number }[] = [];
  if (row.subScores.rank != null) candidates.push({ group: "rank", value: row.subScores.rank });
  if (row.subScores.traffic != null) candidates.push({ group: "traffic", value: row.subScores.traffic });
  if (row.subScores.leads != null) candidates.push({ group: "leads", value: row.subScores.leads });
  if (row.subScores.ads != null) candidates.push({ group: "ads", value: row.subScores.ads });
  if (candidates.length === 0) return null;

  // Pick the sub-score with the biggest absolute movement. That answers
  // "what's driving this client's direction this period?" Rounded for display.
  let best = candidates[0];
  for (const c of candidates) if (Math.abs(c.value) > Math.abs(best.value)) best = c;
  return { group: best.group, value: Math.round(best.value) };
}

function rowToMovement(row: ClientHealthRow): ClientMovementRow {
  return {
    magnetClientId: row.magnetClientId,
    businessName: row.businessName,
    projectId: row.projectId,
    projectName: row.projectName,
    score: row.score,
    headline: pickHeadline(row),
  };
}

// ── Narrative bullets (SEO-themed) ───────────────────────────────────────────

function deltaPct(current: number, prior: number): number | null {
  if (prior <= 0) return null;
  return Math.round(((current - prior) / prior) * 100);
}

function buildNarrative(
  rows: ClientHealthRow[],
  windowLabel: string
): NarrativeBullet[] {
  const bullets: NarrativeBullet[] = [];

  // Portfolio-wide GSC movement (impressions, clicks, avg position).
  const totalImpC = rows.reduce((s, r) => s + r.totals.gscImpressionsCurrent, 0);
  const totalImpP = rows.reduce((s, r) => s + r.totals.gscImpressionsPrior, 0);
  const totalClkC = rows.reduce((s, r) => s + r.totals.gscClicksCurrent, 0);
  const totalClkP = rows.reduce((s, r) => s + r.totals.gscClicksPrior, 0);

  // Impressions-weighted avg position across the portfolio.
  let posC: number | null = null;
  let posP: number | null = null;
  if (totalImpC > 0) {
    const num = rows.reduce(
      (s, r) =>
        s +
        (r.totals.gscPositionCurrent != null
          ? r.totals.gscPositionCurrent * r.totals.gscImpressionsCurrent
          : 0),
      0
    );
    posC = num / totalImpC;
  }
  if (totalImpP > 0) {
    const num = rows.reduce(
      (s, r) =>
        s +
        (r.totals.gscPositionPrior != null
          ? r.totals.gscPositionPrior * r.totals.gscImpressionsPrior
          : 0),
      0
    );
    posP = num / totalImpP;
  }

  const impDp = deltaPct(totalImpC, totalImpP);
  if (totalImpC > 0) {
    bullets.push({
      label: "Organic surface",
      text:
        impDp == null
          ? `${totalImpC.toLocaleString()} GSC impressions captured.`
          : `Portfolio GSC impressions ${impDp >= 0 ? "up" : "down"} ${Math.abs(impDp)}% (${totalImpC.toLocaleString()} vs ${totalImpP.toLocaleString()}).`,
      tone: impDp == null ? "neutral" : impDp >= 0 ? "positive" : "negative",
    });
  }

  const clkDp = deltaPct(totalClkC, totalClkP);
  if (totalClkC > 0) {
    bullets.push({
      label: "Organic clicks",
      text:
        clkDp == null
          ? `${totalClkC.toLocaleString()} organic clicks captured this period.`
          : Math.abs(clkDp) <= 5
            ? `Organic clicks held steady (${clkDp >= 0 ? "+" : ""}${clkDp}%, ${totalClkC.toLocaleString()} clicks).`
            : `Organic clicks ${clkDp >= 0 ? "grew" : "shrank"} ${Math.abs(clkDp)}% (${totalClkC.toLocaleString()} vs ${totalClkP.toLocaleString()}).`,
      tone:
        clkDp == null
          ? "neutral"
          : Math.abs(clkDp) <= 5
            ? "neutral"
            : clkDp >= 0
              ? "positive"
              : "negative",
    });
  }

  if (posC != null && posP != null) {
    const diff = +(posC - posP).toFixed(1);
    // Position going DOWN means ranking IMPROVED.
    const improved = diff < 0;
    bullets.push({
      label: "Avg rank",
      text:
        Math.abs(diff) < 0.2
          ? `Average position held at ${posC.toFixed(1)}.`
          : improved
            ? `Average position improved from ${posP.toFixed(1)} → ${posC.toFixed(1)} (${diff.toFixed(1)}).`
            : `Average position slipped from ${posP.toFixed(1)} → ${posC.toFixed(1)} (+${diff.toFixed(1)}).`,
      tone:
        Math.abs(diff) < 0.2 ? "neutral" : improved ? "positive" : "negative",
    });
  }

  // Total LSA + Google Ads conversions (rolled up).
  const leadsC = rows.reduce(
    (s, r) =>
      s + r.totals.lsaLeadsCurrent + r.totals.adsConversionsCurrent + r.totals.adsPhoneCallsCurrent,
    0
  );
  const leadsP = rows.reduce(
    (s, r) =>
      s + r.totals.lsaLeadsPrior + r.totals.adsConversionsPrior + r.totals.adsPhoneCallsPrior,
    0
  );
  if (leadsC > 0 || leadsP > 0) {
    const dp = deltaPct(leadsC, leadsP);
    bullets.push({
      label: "Conversions",
      text:
        dp == null
          ? `${leadsC.toLocaleString()} leads + paid conversions this period.`
          : `Combined conversions ${dp >= 0 ? "up" : "down"} ${Math.abs(dp)}% (${leadsC.toLocaleString()} vs ${leadsP.toLocaleString()}).`,
      tone: dp == null ? "neutral" : dp >= 0 ? "positive" : "negative",
    });
  }

  // Movement summary across the book.
  const stars = rows.filter((r) => r.tier === "star").length;
  const critical = rows.filter((r) => r.tier === "critical").length;
  const atRisk = rows.filter((r) => r.tier === "at-risk").length;
  if (rows.length > 0) {
    bullets.push({
      label: "Movement",
      text: `${stars} client${stars === 1 ? " is" : "s are"} climbing (Star), ${atRisk + critical} need${atRisk + critical === 1 ? "s" : ""} attention. Out of ${rows.length} evaluated.`,
      tone: stars >= atRisk + critical ? "positive" : "negative",
    });
  }

  void windowLabel; // available for future bullets but not currently surfaced.
  return bullets;
}

// ── Public entry ─────────────────────────────────────────────────────────────

export async function computeOverallAnalysis(
  clients: MagnetClient[],
  win: WindowRange,
  windowLabel: string,
  projectLookup: Map<number, { projectId: string; projectName: string }>
): Promise<OverallAnalysis> {
  // Reuse the SEO-weighted scoring — winners/losers ranked by composite health.
  const health = await computeClientHealth(clients, win, windowLabel, projectLookup);

  // Winners: composite >= 58 (Growing+), sorted DESC.
  const winners = health.rows
    .filter((r) => r.score >= 58 && r.tier !== "tracking-issue" && r.tier !== "no-data")
    .slice(0, 5)
    .map(rowToMovement);

  // Needs attention: composite < 42, sorted ASC (worst first).
  const needsAttention = health.rows
    .filter((r) => r.score < 42 && r.tier !== "tracking-issue" && r.tier !== "no-data")
    .sort((a, b) => a.score - b.score)
    .slice(0, 5)
    .map(rowToMovement);

  const bullets = buildNarrative(health.rows, windowLabel);

  return {
    windowLabel,
    winners,
    needsAttention,
    bullets,
    clientsEvaluated: health.rows.filter(
      (r) => r.tier !== "no-data" && r.tier !== "tracking-issue"
    ).length,
  };
}

export function emptyOverallAnalysis(windowLabel: string): OverallAnalysis {
  return {
    windowLabel,
    winners: [],
    needsAttention: [],
    bullets: [],
    clientsEvaluated: 0,
  };
}

// ── Single-client headline ───────────────────────────────────────────────────
//
// Used on the home dashboard when the viewer is a CLIENT user. Replaces the
// portfolio narrative with 2–3 bullets describing THIS client's movement,
// derived from the same SEO-weighted sub-scores that drive Client Health.

const SUBSCORE_THRESHOLD = 5;

function toneFromScore(value: number): NarrativeTone {
  if (value >= SUBSCORE_THRESHOLD) return "positive";
  if (value <= -SUBSCORE_THRESHOLD) return "negative";
  return "neutral";
}

function weightedAvgPosition(
  rows: ClientHealthRow[],
  posKey: "gscPositionCurrent" | "gscPositionPrior",
  impKey: "gscImpressionsCurrent" | "gscImpressionsPrior"
): number | null {
  let weightedSum = 0;
  let totalWeight = 0;
  for (const r of rows) {
    const pos = r.totals[posKey];
    const imp = r.totals[impKey];
    if (pos != null && imp > 0) {
      weightedSum += pos * imp;
      totalWeight += imp;
    }
  }
  return totalWeight > 0 ? weightedSum / totalWeight : null;
}

export function computeClientHeadline(
  rows: ClientHealthRow[],
  windowLabel: string
): NarrativeBullet[] {
  const rated = rows.filter(
    (r) =>
      r.subScores.rank != null ||
      r.subScores.traffic != null ||
      r.subScores.leads != null ||
      r.subScores.ads != null
  );
  if (rated.length === 0) {
    return [
      {
        label: "Status",
        tone: "neutral",
        text: `Not enough data yet to summarize this period (${windowLabel.toLowerCase()}).`,
      },
    ];
  }

  // Average sub-scores across rated rows. For a single client this is just
  // the row's own score; for multiple linked clients it preserves direction
  // without compounding magnitude.
  function avg(key: keyof ClientHealthRow["subScores"]): number | null {
    const values = rated
      .map((r) => r.subScores[key])
      .filter((v): v is number => v != null);
    if (values.length === 0) return null;
    return values.reduce((a, b) => a + b, 0) / values.length;
  }

  const rankAvg = avg("rank");
  const trafficAvg = avg("traffic");
  const leadsAvg = avg("leads");
  const adsAvg = avg("ads");

  const bullets: NarrativeBullet[] = [];

  // Rank — describe in raw avg-position deltas when GSC data is present.
  if (rankAvg != null) {
    const posC = weightedAvgPosition(rated, "gscPositionCurrent", "gscImpressionsCurrent");
    const posP = weightedAvgPosition(rated, "gscPositionPrior", "gscImpressionsPrior");
    let text: string;
    if (posC != null && posP != null) {
      const delta = posP - posC; // lower position = better
      const sign = delta > 0 ? "improved" : delta < 0 ? "declined" : "held";
      text =
        Math.abs(delta) >= 0.1
          ? `Average position ${sign} ${Math.abs(delta).toFixed(1)} (${posP.toFixed(1)} → ${posC.toFixed(1)}).`
          : `Average position flat at ${posC.toFixed(1)}.`;
    } else {
      text =
        rankAvg > 0
          ? "Your rankings climbed this period."
          : rankAvg < 0
            ? "Your rankings slipped this period."
            : "Rankings unchanged.";
    }
    bullets.push({ label: "Rank", tone: toneFromScore(rankAvg), text });
  }

  // Traffic — GSC clicks delta is the most concrete proxy.
  if (trafficAvg != null) {
    const clicksC = rated.reduce((s, r) => s + r.totals.gscClicksCurrent, 0);
    const clicksP = rated.reduce((s, r) => s + r.totals.gscClicksPrior, 0);
    let text: string;
    if (clicksP > 0) {
      const pct = Math.round(((clicksC - clicksP) / clicksP) * 100);
      const dir = pct > 0 ? "up" : pct < 0 ? "down" : "flat";
      text =
        pct !== 0
          ? `Organic clicks ${dir} ${Math.abs(pct)}% (${clicksP.toLocaleString()} → ${clicksC.toLocaleString()}).`
          : `Organic clicks flat at ${clicksC.toLocaleString()}.`;
    } else if (clicksC > 0) {
      text = `New organic traffic this period (${clicksC.toLocaleString()} clicks).`;
    } else {
      text = "No measurable organic traffic this period.";
    }
    bullets.push({ label: "Traffic", tone: toneFromScore(trafficAvg), text });
  }

  // Conversions — LSA + ads conversions combined.
  if (leadsAvg != null) {
    const convC = rated.reduce(
      (s, r) => s + r.totals.lsaLeadsCurrent + r.totals.adsConversionsCurrent,
      0
    );
    const convP = rated.reduce(
      (s, r) => s + r.totals.lsaLeadsPrior + r.totals.adsConversionsPrior,
      0
    );
    let text: string;
    if (convP > 0) {
      const pct = Math.round(((convC - convP) / convP) * 100);
      const dir = pct > 0 ? "up" : pct < 0 ? "down" : "flat";
      text =
        pct !== 0
          ? `Conversions ${dir} ${Math.abs(pct)}% (${convP} → ${convC}).`
          : `Conversions flat at ${convC}.`;
    } else if (convC > 0) {
      text = `${convC} new conversion${convC === 1 ? "" : "s"} this period.`;
    } else {
      text = "No conversions recorded this period.";
    }
    bullets.push({ label: "Conversions", tone: toneFromScore(leadsAvg), text });
  }

  // Ads — only when rank/traffic/leads didn't already fill the budget.
  if (adsAvg != null && bullets.length < 3) {
    bullets.push({
      label: "Ads",
      tone: toneFromScore(adsAvg),
      text:
        adsAvg > SUBSCORE_THRESHOLD
          ? "Paid efficiency improved."
          : adsAvg < -SUBSCORE_THRESHOLD
            ? "Paid efficiency declined."
            : "Paid efficiency held steady.",
    });
  }

  return bullets.slice(0, 3);
}
