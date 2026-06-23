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

export type SiteHealthData = {
  url: string;
  strategy: PsiStrategy;
  /** Lighthouse performance score 0–100, null when absent. */
  performanceScore: number | null;
  /** CrUX overall Core Web Vitals assessment (pass/fail); "none" when no field data. */
  overallCwv: CwvCategory;
  hasFieldData: boolean;
  metrics: CwvMetric[];
};

export type SiteHealthResult =
  | { configured: false; reason: "env-missing" | "no-website" | "magnet-missing" }
  | ({ configured: true } & SiteHealthData);
