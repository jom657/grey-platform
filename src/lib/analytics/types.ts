// Shapes shared by the Analytics pages and the analytics store reader
// (src/lib/analytics-store/read.ts). Clients are keyed by ClientAccount id.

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
  /** Exclusive end of current period, typically tomorrow (YYYY-MM-DD). */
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
  /** current / prior = google + fb + lsa (LSA spend counted once). */
  spend: KpiNumbers & { fb: number; google: number; lsa: number };
  leads: KpiNumbers & { ghlForms: number; lsa: number };
  /** HighLevel calls. `available: false` = not fetched yet (shown as "not available", never 0). */
  calls: KpiNumbers & { available: boolean };
  sessions: KpiNumbers;
  gscClicks: KpiNumbers;
  gscImpressions: KpiNumbers;
  /** GBP calls + website clicks + directions (non-stale locations, aligned window). */
  gbpActions: KpiNumbers & { hasData: boolean };
  /** One row per day in the current window: { date: 'YYYY-MM-DD', count }. */
  leadsByDay: { date: string; count: number }[];
};

export type ClientRow = {
  /** ClientAccount id. */
  clientId: string;
  businessName: string;
  clientName: string | null;
  /** Linked app project, if any. */
  projectId: string | null;
  projectName: string | null;
  spend: number;
  leads: number;
  sessions: number;
  gscClicks: number;
  /** Same four values for the prior window (same length, just before the current one). */
  prior?: { spend: number; leads: number; sessions: number; gscClicks: number };
};

/**
 * Which sources a client has connected (an active ClientDataSourceId of that
 * kind). The source navbar hides tabs for unconnected platforms and the
 * By-Source grid shows "Not connected" instead of zeros. All false on the
 * all-clients view, since connection is per client.
 */
export type PlatformLinks = {
  fb: boolean;
  googleAds: boolean;
  lsa: boolean;
  /** HighLevel location (forms + calls) or a CallRail company (calls). */
  ghl: boolean;
  ga: boolean;
  gsc: boolean;
  gbp: boolean;
  geogrid: boolean;
  adviceLocal: boolean;
};

export const NO_LINKS: PlatformLinks = {
  fb: false,
  googleAds: false,
  lsa: false,
  ghl: false,
  ga: false,
  gsc: false,
  gbp: false,
  geogrid: false,
  adviceLocal: false,
};
