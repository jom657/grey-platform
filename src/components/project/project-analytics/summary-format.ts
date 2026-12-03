import type { ClientTier } from "@/lib/analytics/analysis-types";
import type { TrendMetric } from "@/lib/analytics-store/read";

export type Tone = "good" | "bad" | "flat" | "warn";

export type MetricMeta = {
  label: string;
  /** Plain explanation, shown under the label. */
  help: string;
  /** Which direction is good. `none` = neither (ad spend). */
  better: "up" | "down" | "none";
  format: "count" | "money" | "position";
};

export const METRIC_META: Record<TrendMetric, MetricMeta> = {
  leads: { label: "Leads", help: "Form fills and Local Services leads", better: "up", format: "count" },
  calls: { label: "Calls", help: "Tracked phone calls", better: "up", format: "count" },
  profileActions: {
    label: "Google profile actions",
    help: "Calls, website clicks and directions from the Business Profile",
    better: "up",
    format: "count",
  },
  gscClicks: { label: "Clicks from Google search", help: "Visits from organic results", better: "up", format: "count" },
  position: { label: "Average Google position", help: "Lower is better", better: "down", format: "position" },
  gscImpressions: { label: "Seen in Google search", help: "Times the site showed in results", better: "up", format: "count" },
  profileViews: { label: "Google profile views", help: "Times the Business Profile was shown", better: "up", format: "count" },
  sessions: { label: "Website visits", help: "All sessions in Google Analytics", better: "up", format: "count" },
  spend: { label: "Ad spend", help: "Facebook and Google Ads", better: "none", format: "money" },
};

/** Cost per lead; null when there were no leads. */
export function costPerLead(spend: number, leads: number): number | null {
  return leads > 0 ? spend / leads : null;
}

/** Changes smaller than this (%, or positions) read as "about the same". */
const FLAT_PCT = 3;
const FLAT_POSITION = 0.2;

export function formatValue(format: MetricMeta["format"], v: number | null): string {
  if (v == null) return "—";
  if (format === "position") return v.toFixed(1);
  if (format === "money") {
    return `$${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(v)}`;
  }
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(v);
}

/**
 * How a metric moved, in words + tone. Position compares raw places (lower is
 * better); everything else uses the % change.
 */
export function describeChange(
  meta: MetricMeta,
  current: number | null,
  prior: number | null,
  deltaPct: number | null
): { text: string; tone: Tone; arrow: "up" | "down" | null } {
  if (current == null || prior == null) return { text: "No earlier data", tone: "flat", arrow: null };

  if (meta.format === "position") {
    const diff = prior - current; // positive = moved up the results
    if (Math.abs(diff) < FLAT_POSITION) return { text: "About the same", tone: "flat", arrow: null };
    return {
      text: `${Math.abs(diff).toFixed(1)} ${diff > 0 ? "places higher" : "places lower"}`,
      tone: diff > 0 ? "good" : "bad",
      arrow: diff > 0 ? "up" : "down",
    };
  }

  if (deltaPct == null) {
    if (prior === 0 && current > 0) {
      return { text: "New this period", tone: meta.better === "up" ? "good" : "flat", arrow: "up" };
    }
    return { text: "About the same", tone: "flat", arrow: null };
  }
  if (Math.abs(deltaPct) < FLAT_PCT) return { text: "About the same", tone: "flat", arrow: null };
  const up = deltaPct > 0;
  const tone: Tone =
    meta.better === "none" ? "flat" : (meta.better === "up") === up ? "good" : "bad";
  return { text: `${up ? "+" : "−"}${Math.abs(deltaPct)}%`, tone, arrow: up ? "up" : "down" };
}

export function verdictFor(
  tier: ClientTier,
  days: number
): { title: string; tone: Tone } {
  const prev = `the previous ${days} days`;
  switch (tier) {
    case "star":
    case "growing":
      return { title: `Better than ${prev}`, tone: "good" };
    case "stable":
      return { title: `About the same as ${prev}`, tone: "flat" };
    case "at-risk":
    case "critical":
      return { title: `Worse than ${prev}`, tone: "bad" };
    case "tracking-issue":
      return { title: "Ad clicks are coming in, but no conversions are being recorded", tone: "warn" };
    default:
      return { title: "Not enough data yet to compare", tone: "flat" };
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Oct 24" from YYYY-MM-DD. */
export function shortDate(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}

/** "Oct 24 – 30" or "Sep 30 – Oct 6" for inclusive dates. */
export function shortRange(start: string, endInclusive: string): string {
  if (start.slice(0, 7) === endInclusive.slice(0, 7)) {
    return `${shortDate(start)} – ${Number(endInclusive.slice(8))}`;
  }
  return `${shortDate(start)} – ${shortDate(endInclusive)}`;
}

/** Bucket {start, end(exclusive)} → inclusive last day. */
export function bucketLastDay(endExclusive: string): string {
  return new Date(Date.parse(`${endExclusive}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}
