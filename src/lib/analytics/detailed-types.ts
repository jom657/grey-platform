// Detailed analytics shapes the Analytics pages consume (one block per source).
// Filled from the analytics store by src/lib/analytics-store/read.ts. Fields a
// source does not report stay at their empty value (see read.ts).

export type DailyPoint = { date: string; [key: string]: number | string };

/** Section-level period comparison — current total + prior total + % delta. */
export type PeriodDelta = {
  current: number;
  prior: number;
  /** Percentage change vs prior period, null when prior is 0. */
  deltaPct: number | null;
};

/** Same-length daily series for a current + prior period overlay. */
export type DailyComparison = {
  current: { date: string; value: number }[];
  prior: { value: number }[];
};

// ── Facebook Ads ──────────────────────────────────────────────────────────────

export type FbAdsAccountRow = {
  account_id: string;
  account_name: string | null;
  business_manager: string | null;
  impressions: number;
  clicks: number;
  spend: number;
  /** Weighted (spend / clicks) — derived from sums for accuracy. */
  cpc: number;
  /** Weighted (spend / impressions * 1000). */
  cpm: number;
  /** Weighted (clicks / impressions). */
  ctr: number;
  reach: number;
  /** Average across rows for this account in the window. */
  frequency: number;
  cost_per_lead: number;
  leads: number;
  actions: number;
  /** Prior-period values for the same account. `null` = account did not exist
   *  in the prior window. Used by the table's MetricCell to show per-row
   *  delta chips. */
  impressionsPrior: number | null;
  clicksPrior: number | null;
  spendPrior: number | null;
  cpcPrior: number | null;
  cpmPrior: number | null;
  ctrPrior: number | null;
  reachPrior: number | null;
  frequencyPrior: number | null;
  costPerLeadPrior: number | null;
  leadsPrior: number | null;
  actionsPrior: number | null;
};

export type FbAdsSummary = {
  impressions: number;
  clicks: number;
  spend: number;
  cpc: number;
  cpm: number;
  ctr: number;
  reach: number;
  frequency: number;
  cost_per_lead: number;
  leads: number;
  actions: number;
};

export type FbAdsSection = {
  summary: FbAdsSummary;
  /** Same shape as `summary` but for the equal-length prior period. */
  priorSummary?: FbAdsSummary;
  perAccount: FbAdsAccountRow[];
  daily: { date: string; spend: number; impressions: number; clicks: number; leads: number }[];
  dailyPriorSpend?: { value: number }[];
};

// ── Google Ads ────────────────────────────────────────────────────────────────

export type GoogleAdsCampaignRow = {
  customer_id: string;
  account_name: string | null;
  campaign_id: string | null;
  campaign_name: string | null;
  impressions: number;
  clicks: number;
  interactions: number;
  ctr: number;
  avg_cpc: number;
  cost: number;
  conversions: number;
  conv_rate: number;
  phone_calls: number;
  /** Not held by the analytics store: null = not available (never 0). */
  search_impression_share: number | null;
  /** Prior-period values for the same campaign. `null` = campaign did not
   *  exist in the prior window. Drives per-row MetricCell delta chips. */
  impressionsPrior: number | null;
  clicksPrior: number | null;
  interactionsPrior: number | null;
  ctrPrior: number | null;
  avgCpcPrior: number | null;
  costPrior: number | null;
  conversionsPrior: number | null;
  convRatePrior: number | null;
  phoneCallsPrior: number | null;
  searchImpressionSharePrior: number | null;
};

export type GoogleAdsSummary = {
  impressions: number;
  clicks: number;
  interactions: number;
  ctr: number;
  avg_cpc: number;
  cost: number;
  conversions: number;
  conv_rate: number;
  phone_calls: number;
  /** Not held by the analytics store: null = not available (never 0). */
  search_impression_share: number | null;
};

export type GoogleAdsSection = {
  summary: GoogleAdsSummary;
  priorSummary?: GoogleAdsSummary;
  perCampaign: GoogleAdsCampaignRow[];
  daily: { date: string; cost: number; impressions: number; clicks: number; conversions: number }[];
  dailyPriorCost?: { value: number }[];
};

// ── Local Service Ads ─────────────────────────────────────────────────────────

export type LsaSummary = {
  total: number;
  charged: number;
  notCharged: number;
  chargedRate: number;
};

export type LsaSection = {
  summary: LsaSummary;
  priorSummary?: LsaSummary;
  byType: { lead_type: string; count: number }[];
  byStatus: { lead_status: string; count: number }[];
  /** Distribution of Google's credit decisions on charged leads
   *  (CREDITED / IN_REVIEW / NOT_CREDITED / etc.). */
  byCreditState: { credit_state: string; count: number }[] | null;
  /** Top services requested across leads (service_id from LSA). */
  byService: { service_id: string; count: number }[];
  daily: { date: string; count: number }[];
  dailyPrior?: { value: number }[];
  recentMessages: {
    date: string;
    customer_id: string;
    channel: string | null;
    message_text: string;
  }[];
  /** Per-client LSA customer IDs. Populated ONLY when the dashboard is
   *  filtered to a single client; empty array on the all-clients view so
   *  the KPI panel knows to render nothing. */
  customerIds: string[];
};

// ── GHL Forms ─────────────────────────────────────────────────────────────────

export type GhlFormRow = {
  created_date: string;
  full_name: string | null;
  form_type: string | null;
  source: string | null;
  medium: string | null;
  page_url: string | null;
  page_visit_type: string | null;
};

export type GhlFormsSummary = { total: number };

export type GhlFormsSection = {
  summary: GhlFormsSummary;
  priorSummary?: GhlFormsSummary;
  byFormType: { form_type: string; count: number }[];
  bySource: { source: string; count: number }[];
  /** null = not available (the store keeps the lead source, not the medium). */
  byMedium: { medium: string; count: number }[] | null;
  bySourceMedium: { label: string; count: number }[];
  byPageVisitType: { page_visit_type: string; count: number }[] | null;
  daily: { date: string; count: number }[];
  dailyPrior?: { value: number }[];
  recent: GhlFormRow[];
};

// ── GHL Calls ─────────────────────────────────────────────────────────────────

export type GhlCallRow = {
  event_time: string;
  contact_name: string | null;
  contact_phone: string | null;
  number_name: string | null;
  direction: string | null;
  call_status: string | null;
  /** Postgres `interval` rendered as ISO 8601 string from pg. */
  duration: string | null;
  duration_seconds: number;
  from_number: string | null;
  to_number: string | null;
};

export type GhlCallsSummary = {
  total: number;
  totalDurationSeconds: number;
  avgDurationSeconds: number;
};

/** Call-quality metrics derived from duration + caller history. */
export type GhlCallQuality = {
  /** Calls with duration ≥ the qualified threshold (60s). */
  qualifiedCount: number;
  /** qualifiedCount / total, 0..1. */
  qualifiedRate: number;
  /** (Answered + Booked) / total, 0..1. */
  connectedRate: number;
  /** Distinct callers (by phone) with no prior call before the window. */
  newCallers: number;
  /** Distinct callers seen before the window. */
  returningCallers: number;
  /** Call-length distribution buckets. */
  durationBuckets: { label: string; count: number }[];
};

export type GhlCallsSection = {
  /** false = HighLevel isn't fetched yet: "not available", never 0. */
  available: boolean;
  summary: GhlCallsSummary;
  priorSummary?: GhlCallsSummary;
  byDirection: { direction: string; count: number }[];
  byStatus: { call_status: string; count: number }[];
  daily: { date: string; count: number }[];
  dailyPrior?: { value: number }[];
  recent: GhlCallRow[];
  quality: GhlCallQuality;
};

// ── Google Search Console ─────────────────────────────────────────────────────

export type GscQueryRow = {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  /** Prior-period values for the same query. `null` = query did not exist
   *  in the prior window (i.e. a new query this period). Used by the
   *  table's MetricCell to show per-row delta chips. */
  clicksPrior: number | null;
  impressionsPrior: number | null;
  ctrPrior: number | null;
  positionPrior: number | null;
};

export type GscPageRow = {
  page: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  clicksPrior: number | null;
  impressionsPrior: number | null;
  ctrPrior: number | null;
  positionPrior: number | null;
};

export type GscSummary = {
  clicks: number;
  impressions: number;
  /** clicks / impressions. */
  ctr: number;
  /** weighted by impressions. */
  avgPosition: number;
};

/** Branded vs non-branded organic split. "Branded" = queries containing the
 *  client's name/domain (existing awareness); "non-branded" = service/problem
 *  queries from people who didn't know the business (new demand captured).
 *  Current + prior totals for delta math. Single-client scope only. */
export type BrandedSplit = {
  branded: { clicks: number; impressions: number };
  nonBranded: { clicks: number; impressions: number };
  priorBranded: { clicks: number; impressions: number };
  priorNonBranded: { clicks: number; impressions: number };
  /** Detection patterns used (lowercased) — surfaced in the UI so the split is
   *  transparent and auditable. */
  brandTerms: string[];
};

/** A page competing for a query that several pages rank for (cannibalization). */
export type CannibalPage = {
  page: string;
  impressions: number;
  clicks: number;
  position: number;
};

/** A query where multiple pages compete — splitting clicks / diluting authority. */
export type CannibalQuery = {
  query: string;
  totalImpressions: number;
  totalClicks: number;
  /** Number of competing pages for this query. */
  pageCount: number;
  /** Top competing pages (≤ 5), strongest first. */
  pages: CannibalPage[];
};

/** A keyword that ranks well but is under-clicked vs the expected CTR for its
 *  position — a title/meta optimization opportunity. */
export type CtrOutlierRow = {
  query: string;
  /** Dominant ranking page for this query (where to fix the snippet). */
  page: string;
  impressions: number;
  clicks: number;
  /** Actual CTR (clicks / impressions). */
  ctr: number;
  /** Benchmark CTR expected at this average position. */
  expectedCtr: number;
  position: number;
  /** Estimated extra clicks if CTR reached expected (impressions × gap). */
  clickUpside: number;
};

/** One keyword in a movement bucket (gained / lost / improved / declined). */
export type KeywordMovementItem = {
  query: string;
  /** Current impressions for gained/improved/declined; prior impressions for lost. */
  impressions: number;
  /** Current weighted position; 0 when the keyword is absent this period (lost). */
  position: number;
  /** Prior weighted position; null when newly gained. */
  positionPrior: number | null;
};

/** Period-over-period change in the organic keyword set. `counts` are the full
 *  bucket sizes; the arrays are the top 10 of each. Single-client scope only. */
export type KeywordMovement = {
  counts: {
    gained: number;
    lost: number;
    improved: number;
    declined: number;
    /** Places moved, summed over every improved / declined keyword (rounded). */
    positionsGained: number;
    positionsLost: number;
  };
  improved: KeywordMovementItem[];
  declined: KeywordMovementItem[];
  gained: KeywordMovementItem[];
  lost: KeywordMovementItem[];
};

/** A keyword ranking in the "striking distance" band (positions 4–20) — the
 *  near-miss queries where a small ranking nudge yields the biggest click
 *  gains. One row per query. */
export type StrikingKeywordRow = {
  query: string;
  /** The page with the most impressions for this query (what to optimize). */
  page: string;
  clicks: number;
  impressions: number;
  ctr: number;
  /** Impressions-weighted average position this period (4–20 by definition). */
  position: number;
  /** Prior-period weighted position. `null` = the keyword had no impressions
   *  in the prior window (new this period). Lower is better. */
  positionPrior: number | null;
};

export type GscSection = {
  summary: GscSummary;
  priorSummary?: GscSummary;
  daily: { date: string; clicks: number; impressions: number; ctr: number; position: number }[];
  dailyPriorClicks?: { value: number }[];
  topQueries: GscQueryRow[];
  topPages: GscPageRow[];
  /** Keywords on positions 4–20, ranked by impressions. Single-client scope
   *  only: `null` = portfolio view (not applicable), `[]` = single client with
   *  no keywords currently in the band, `[...]` = ranked opportunity rows. */
  strikingKeywords: StrikingKeywordRow[] | null;
  /** Branded vs non-branded organic split. Single-client scope only: `null`
   *  = portfolio view or no brand terms derivable; otherwise the split totals. */
  brandedSplit: BrandedSplit | null;
  /** Period-over-period keyword set movement. Single-client scope only:
   *  `null` = portfolio view; otherwise the buckets. */
  keywordMovement: KeywordMovement | null;
  /** Keywords ranking well but under-clicked vs expected CTR. Single-client
   *  scope only: `null` = portfolio view; otherwise the outlier rows. */
  ctrOutliers: CtrOutlierRow[] | null;
  /** Queries with multiple competing pages (cannibalization). Single-client
   *  scope only: `null` = portfolio view; otherwise the cannibalized queries. */
  cannibalization: CannibalQuery[] | null;
  /** Per-keyword rank + change vs the prior window, split desktop/mobile.
   *  Single-client scope only: `null` = portfolio view; otherwise the rows. */
  rankCompare: RankCompareRow[] | null;
  byDevice: {
    device: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
    clicksPrior: number | null;
    impressionsPrior: number | null;
    ctrPrior: number | null;
    positionPrior: number | null;
  }[];
  byCountry: {
    country: string;
    clicks: number;
    impressions: number;
    clicksPrior: number | null;
    impressionsPrior: number | null;
  }[];
};

// ── Google Analytics ──────────────────────────────────────────────────────────

export type GaSummary = {
  activeUsers: number;
  newUsers: number;
  totalUsers: number;
  eventCount: number;
};

export type GaSection = {
  summary: GaSummary;
  priorSummary?: GaSummary;
  keyMetricsDaily: { date: string; active_users: number; new_users: number; total_users: number; event_count: number }[];
  dailyPriorActiveUsers?: { value: number }[];
  sessionsByChannel: { channel: string; sessions: number }[];
  sourceMedium: {
    source_medium: string;
    sessions: number;
    total_users: number;
    engaged_sessions: number;
    event_count: number;
    sessionsPrior: number | null;
    totalUsersPrior: number | null;
    engagedSessionsPrior: number | null;
    eventCountPrior: number | null;
  }[];
  usersByCountry: {
    country: string;
    active_users: number;
    activeUsersPrior: number | null;
  }[];
  topPages: {
    page_title: string;
    views: number;
    viewsPrior: number | null;
  }[];
  topEvents: {
    event_name: string;
    count: number;
    countPrior: number | null;
  }[];
};

// ── Bing Webmaster Tools (Bing Search Console) ───────────────────────────────

export type BingSummary = {
  clicks: number;
  impressions: number;
  /** clicks / impressions (0..1). 0 when impressions == 0. */
  ctr: number;
  /** Sessions-weighted average position across impressions. */
  avgPosition: number;
};

export type BingSection = {
  /** False when BING_WEBMASTER_API_KEY isn't set — the UI then renders a
   *  "not configured" notice instead of querying. */
  configured: boolean;
  summary: BingSummary;
  priorSummary?: BingSummary;
  daily: { date: string; clicks: number; impressions: number; avgPosition: number }[];
  /** Per-site rollup — only meaningful on the all-clients view. */
  perSite: {
    site: string;
    clicks: number;
    impressions: number;
    avgPosition: number;
    clicksPrior: number | null;
    impressionsPrior: number | null;
    avgPositionPrior: number | null;
  }[];
};

// ── LLM Traffic (GA-derived: gpt / perplexity / gemini / etc.) ───────────────

export type LlmTrafficSummary = {
  sessions: number;
  totalUsers: number;
  /** Sessions-weighted engagement rate (0..1). */
  engagementRate: number;
  eventCount: number;
};

export type LlmTrafficPageRow = {
  source: string;
  pageTitle: string;
  sessions: number;
  totalUsers: number;
  /** Sessions-weighted engagement rate for this row (0..1). */
  engagementRate: number;
  eventCount: number;
  sessionsPrior: number | null;
  totalUsersPrior: number | null;
  engagementRatePrior: number | null;
  eventCountPrior: number | null;
};

export type LlmTrafficSourceRow = {
  source: string;
  sessions: number;
  totalUsers: number;
  eventCount: number;
  sessionsPrior: number | null;
  totalUsersPrior: number | null;
  eventCountPrior: number | null;
};

export type LlmTrafficSection = {
  summary: LlmTrafficSummary;
  priorSummary?: LlmTrafficSummary;
  /** Daily totals (sessions + event_count) for the Sessions-vs-Events chart. */
  daily: { date: string; sessions: number; users: number; event_count: number }[];
  /** For the dual-line "vs prior" overlay on the sparkline. */
  dailyPriorSessions?: { value: number }[];
  /** Per-(source, page) breakdown — feeds the bottom table. */
  byPage: LlmTrafficPageRow[];
  /** Source-only rollup for the donut/breakdown. */
  bySource: LlmTrafficSourceRow[];
};

// ── Combined totals (top of page) ─────────────────────────────────────────────

export type CombinedTotals = {
  totalSpend: number;
  totalLeads: number;
  totalCalls: number;
  totalSessions: number;
  totalImpressions: number; // paid + organic
  totalClicks: number; // paid + organic
  totalConversions: number; // google_ads.conversions + ghl_forms + lsa
  totalUsers: number;
  /** All deltas computed vs equal-length prior window. Optional — populated in later phases. */
  deltas?: {
    spend: PeriodDelta;
    leads: PeriodDelta;
    calls: PeriodDelta;
    sessions: PeriodDelta;
    impressions: PeriodDelta;
    clicks: PeriodDelta;
    conversions: PeriodDelta;
    users: PeriodDelta;
  };
};

// ── GHL Opportunities (revenue / ROI) ─────────────────────────────────────────

export type GhlOpportunityDeal = {
  name: string;
  value: number;
  /** GHL status — won | open | lost | abandoned. */
  status: string;
  createdAt: string; // ISO
};

/** Revenue / ROI from GHL opportunities. Single-client scope only (live API).
 *  `connected: false` = no GHL location linked / token / fetch failed. */
export type GhlOpportunitiesSection = {
  connected: boolean;
  /** True when the live HighLevel read is off (OUTBOUND_MODE isn't live): "not available". */
  notAvailable?: boolean;
  wonRevenue: number;
  openValue: number;
  lostValue: number;
  counts: { won: number; open: number; lost: number; abandoned: number; total: number };
  /** won / (won + lost), 0..1. */
  winRate: number;
  /** Average won deal value. */
  avgDeal: number;
  /** wonRevenue / paid spend (FB + Google Ads); null when spend is 0. */
  roas: number | null;
  paidSpend: number;
  /** Top recent won deals, newest first. */
  recentWon: GhlOpportunityDeal[];
};

// ── Detailed payload returned by the server action ────────────────────────────

export type DetailedAnalytics = {
  configured: boolean;
  scopeLabel: string; // "All clients" or "<businessName>"
  totals: CombinedTotals;
  fbAds: FbAdsSection;
  googleAds: GoogleAdsSection;
  lsa: LsaSection;
  ghlForms: GhlFormsSection;
  ghlCalls: GhlCallsSection;
  /** GHL opportunity revenue/ROI. Single-client scope only: `null` in the
   *  portfolio view or when no client GHL location is in scope. */
  ghlOpportunities: GhlOpportunitiesSection | null;
  gsc: GscSection;
  bing: BingSection;
  ga: GaSection;
  llm: LlmTrafficSection;
  gbp: GbpSection;
};

/** One (query, device) aggregate row straight out of SQL, before pivoting. */
export type RankCompareFlatRow = {
  query: string;
  /** Raw GSC device value, e.g. "DESKTOP" | "MOBILE" | "TABLET". */
  device: string;
  /** Current-window impressions (0 when the query had none this period). */
  impressions: number;
  /** Prior-window impressions (0 when the query had none last period). */
  impressionsPrior: number;
  /** Impression-weighted average position, current window. */
  position: number | null;
  /** Impression-weighted average position, prior window. */
  positionPrior: number | null;
};

/** One device's rank picture for a keyword. `delta` is positionPrior - position,
 *  so a POSITIVE delta means the keyword moved UP (lower position is better). */
export type RankCompareCell = {
  position: number | null;
  positionPrior: number | null;
  delta: number | null;
};

/** One keyword row: desktop + mobile cells plus current-window impressions. */
export type RankCompareRow = {
  keyword: string;
  impressions: number;
  desktop: RankCompareCell;
  mobile: RankCompareCell;
};

// ── Google Business Profile performance ────────────────────────────────────────

export type GbpTotals = {
  views: number;
  viewsSearch: number;
  viewsMaps: number;
  viewsMobile: number;
  viewsDesktop: number;
  calls: number;
  websiteClicks: number;
  directions: number;
  conversations: number;
  bookings: number;
};

export type GbpKeywordRow = {
  keyword: string;
  impressions: number | null;
  threshold: number | null;
  priorImpressions: number | null;
  priorThreshold: number | null;
};

export type GbpSection = {
  /** Some in-scope client has GBP location ids. */
  connected: boolean;
  hasData: boolean;
  /** Last day (YYYY-MM-DD) the aligned window covers; null when no rows. */
  dataThrough: string | null;
  summary: { current: GbpTotals; prior: GbpTotals };
  daily: { date: string; views: number; actions: number }[];
  byClient: {
    clientId: string;
    businessName: string;
    /** True when the client has at least one non-stale location with rows. */
    hasData: boolean;
    current: GbpTotals;
    prior: GbpTotals;
  }[];
  /** Single-client scope only; null otherwise. */
  keywords: GbpKeywordRow[] | null;
  stale: { locationId: string; businessName: string; lastDate: string }[];
};
