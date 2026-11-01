export type MagnetClient = {
  id: number;
  client_name: string | null;
  business_name: string | null;
  website: string | null;
  ga_id: string | null;
  ghl_location_id: string | null;
  fb_account_id: string | null;
  google_ads_id: string | null;
  lsa_customer_id: string | null;
  gbp_location_ids: string | null;
  client_status: boolean | null;
};

export type AnalyticsWindow = "7d" | "30d" | "mtd" | "custom";

/** When window === "custom", the caller supplies the inclusive start + end dates. */
export type CustomRange = {
  /** YYYY-MM-DD inclusive start. */
  start: string;
  /** YYYY-MM-DD inclusive end. */
  end: string;
};

export type WindowRange = {
  /** Inclusive start of current period (YYYY-MM-DD). */
  currentStart: string;
  /** Exclusive end of current period — typically tomorrow (YYYY-MM-DD). */
  currentEnd: string;
  /** Inclusive start of prior period. */
  priorStart: string;
  /** Exclusive end of prior period (== currentStart). */
  priorEnd: string;
  /** Number of days in current period (used for daily sparkline density). */
  days: number;
};

export type KpiNumbers = {
  current: number;
  prior: number;
  /** Percent change vs prior period; null when prior is 0. */
  deltaPct: number | null;
};

export type OverviewKpis = {
  spend: KpiNumbers & { fb: number; google: number };
  leads: KpiNumbers & { ghlForms: number; lsa: number };
  calls: KpiNumbers;
  sessions: KpiNumbers;
  gscClicks: KpiNumbers;
  gscImpressions: KpiNumbers;
  /** GBP calls + website clicks + directions (non-stale locations, aligned window). */
  gbpActions: KpiNumbers & { hasData: boolean };
  /** One row per day in the current window: { date: 'YYYY-MM-DD', count }. */
  leadsByDay: { date: string; count: number }[];
};

export type ClientRow = {
  magnetClientId: number;
  businessName: string;
  clientName: string | null;
  /** Linked app project, if any. */
  projectId: string | null;
  projectName: string | null;
  spend: number;
  leads: number;
  sessions: number;
  gscClicks: number;
};
