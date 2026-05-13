import { computeClientHealth } from "./health-score";
import type { MagnetClient, WindowRange } from "./types";
import type {
  ClientHealthRow,
  ClientMovementRow,
  HealthGroup,
  NarrativeBullet,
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
