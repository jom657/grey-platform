/**
 * Types for the "Overall analysis" section — winners, needs-attention, and
 * narrative bullets. All scoring is now SEO-weighted via the shared composite
 * Client Health Score (see ClientHealthRow). The headline for each row is
 * whichever sub-score (Rank / Traffic / Leads / Ads) drove the movement.
 */

export type HealthGroup = "rank" | "traffic" | "leads" | "ads";

export type ClientMovementRow = {
  magnetClientId: number;
  businessName: string;
  projectId: string | null;
  projectName: string | null;
  /** Composite SEO health score 0–100 (50 = flat). Same number as ClientHealthRow.score. */
  score: number;
  /** The sub-score group driving this client's direction. */
  headline: {
    group: HealthGroup;
    /** −100..+100 sub-score value (already rounded). */
    value: number;
  } | null;
};

export type NarrativeTone = "positive" | "negative" | "neutral";

export type NarrativeBullet = {
  /** Short eyebrow label like "Rank", "Traffic". */
  label: string;
  /** One-sentence insight. */
  text: string;
  tone: NarrativeTone;
};

export type OverallAnalysis = {
  windowLabel: string;
  winners: ClientMovementRow[];
  needsAttention: ClientMovementRow[];
  bullets: NarrativeBullet[];
  /** Number of active clients evaluated. */
  clientsEvaluated: number;
};

// ── Composite health score + tier ────────────────────────────────────────────

export type ClientTier =
  | "star"
  | "growing"
  | "stable"
  | "at-risk"
  | "critical"
  | "tracking-issue"
  | "no-data";

/**
 * Four SEO-weighted sub-scores. Each is a group average of related metrics,
 * range −100..+100 (positive = improvement). Null when no constituent metric
 * met its volume floor.
 */
export type HealthSubScores = {
  /** Rank — pure SEO signal (GSC avg position inverted + GSC impressions). */
  rank: number | null;
  /** Traffic — visitor growth (GSC clicks + GA total users). */
  traffic: number | null;
  /** Leads — conversion outputs (LSA leads + Google Ads conversions + phone calls). */
  leads: number | null;
  /** Ads — paid campaign efficiency (Google Ads conv rate + interactions + clicks). */
  ads: number | null;
};

export type ClientHealthTotals = {
  /** GSC weighted avg position (lower = better) for current period; null if no data. */
  gscPositionCurrent: number | null;
  gscPositionPrior: number | null;
  gscImpressionsCurrent: number;
  gscImpressionsPrior: number;
  gscClicksCurrent: number;
  gscClicksPrior: number;
  gaUsersCurrent: number;
  gaUsersPrior: number;
  lsaLeadsCurrent: number;
  lsaLeadsPrior: number;
  adsConversionsCurrent: number;
  adsConversionsPrior: number;
  adsPhoneCallsCurrent: number;
  adsPhoneCallsPrior: number;
  adsConvRateCurrent: number;
  adsConvRatePrior: number;
  adsInteractionsCurrent: number;
  adsInteractionsPrior: number;
  adsClicksCurrent: number;
  adsClicksPrior: number;
  gbpViewsCurrent: number;
  gbpViewsPrior: number;
  gbpCallsDirectionsCurrent: number;
  gbpCallsDirectionsPrior: number;
};

export type ClientHealthRow = {
  magnetClientId: number;
  businessName: string;
  projectId: string | null;
  projectName: string | null;
  /** Final composite, 0–100 (50 = flat). */
  score: number;
  tier: ClientTier;
  subScores: HealthSubScores;
  totals: ClientHealthTotals;
  /** One-line action hint, optional. */
  hint?: string;
};

export type TierDistribution = Record<ClientTier, number>;

export type ClientHealth = {
  windowLabel: string;
  rows: ClientHealthRow[];
  distribution: TierDistribution;
  /** Average composite score across rated clients (excludes no-data + tracking-issue). */
  portfolioScore: number | null;
  clientsEvaluated: number;
};
