// Detailed analytics shapes. Every field maps directly to a column in the
// magnet warehouse — these are intentionally wide so the UI can surface
// every column the user has data for.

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
  search_impression_share: number;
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
  search_impression_share: number;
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
  byCreditState: { credit_state: string; count: number }[];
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
  byMedium: { medium: string; count: number }[];
  bySourceMedium: { label: string; count: number }[];
  byPageVisitType: { page_visit_type: string; count: number }[];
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

export type GhlCallsSection = {
  summary: GhlCallsSummary;
  priorSummary?: GhlCallsSummary;
  byDirection: { direction: string; count: number }[];
  byStatus: { call_status: string; count: number }[];
  daily: { date: string; count: number }[];
  dailyPrior?: { value: number }[];
  recent: GhlCallRow[];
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

export type GscSection = {
  summary: GscSummary;
  priorSummary?: GscSummary;
  daily: { date: string; clicks: number; impressions: number; ctr: number; position: number }[];
  dailyPriorClicks?: { value: number }[];
  topQueries: GscQueryRow[];
  topPages: GscPageRow[];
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
  gsc: GscSection;
  bing: BingSection;
  ga: GaSection;
  llm: LlmTrafficSection;
};
