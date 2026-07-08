// Site Health (Core Web Vitals via PageSpeed Insights) shared types.

export type CwvCategory = "good" | "ni" | "poor" | "none";

export type CwvMetric = {
  /** Stable key: LCP | INP | CLS | FCP | TBT. */
  key: string;
  label: string;
  /** Human display, e.g. "2.4 s" | "180 ms" | "0.08". */
  display: string;
  category: CwvCategory;
  /** Whether this came from real-user CrUX field data or the Lighthouse lab run. */
  source: "field" | "lab";
};

export type PsiStrategy = "mobile" | "desktop";

/** A Lighthouse "opportunity" — a fix with estimated savings. */
export type SiteHealthOpportunity = {
  id: string;
  title: string;
  /** Estimated time savings in ms (for sorting); 0 when unknown. */
  savingsMs: number;
  /** Human display, e.g. "Est savings of 1.2 s" / "Potential savings of 300 KiB". */
  display: string;
};

/** A failing/warning Lighthouse diagnostic. */
export type SiteHealthDiagnostic = {
  id: string;
  title: string;
  display: string;
};

export type SiteHealthData = {
  url: string;
  strategy: PsiStrategy;
  /** Lighthouse performance score 0–100, null when absent. */
  performanceScore: number | null;
  /** CrUX overall Core Web Vitals assessment (pass/fail); "none" when no field data. */
  overallCwv: CwvCategory;
  hasFieldData: boolean;
  metrics: CwvMetric[];
  /** Lab page weight in bytes, null when unavailable. */
  pageSizeBytes: number | null;
  /** Number of network requests, null when unavailable. */
  requestCount: number | null;
  /** Time to Interactive (ms), null when unavailable. */
  loadTimeMs: number | null;
  /** Top savings opportunities from the Lighthouse audit. */
  opportunities: SiteHealthOpportunity[];
  /** Failing diagnostics from the Lighthouse audit. */
  diagnostics: SiteHealthDiagnostic[];
};

export type SiteHealthResult =
  | { configured: false; reason: "env-missing" | "no-website" | "magnet-missing" }
  | ({ configured: true; fetchedAt: string } & SiteHealthData);
