// Source registry — single source of truth for the in-page analytics
// source switcher. Each source has:
//   • `id` — URL slug (`?source=…`) and the active-tab key
//   • `label` — pill text + page title
//   • `iconUrl` (or `Icon`) — small platform mark for the tab pill
//   • `color` — CSS color (token or hex) that tints the SourceHeader icon
//     tile, the by-source tile sparkline, and the "active" pill dot
//   • `badge` — optional "new" / "paused" marker on the tab pill
//   • `detailedKey` — index into the `DetailedAnalytics` payload
//   • `openInUrl` — external "Open in X" CTA target (right-aligned)
//
// "overview" is also registered so the tab bar can render its own pill.

import type { DetailedAnalytics } from "@/lib/analytics/detailed-types";
import { PLATFORM_LOGOS } from "@/lib/analytics/platform-logos";
import { Bot, Sparkles, Gauge, Search, Link2, Store, type LucideIcon } from "lucide-react";

export type SourceId =
  | "overview"
  | "fb"
  | "google"
  | "lsa"
  | "gsc"
  | "bing"
  | "ga"
  | "gbp"
  | "llm"
  | "ghl"
  | "local"
  | "siteHealth"
  | "llmVisibility"
  | "rankTracker"
  | "backlinks";

export type SourceMeta = {
  id: SourceId;
  label: string;
  /** Compact label rendered in the tab pill so the bar fits on one row.
   *  Hover shows the full `label` via title tooltip. Falls back to label
   *  when undefined. */
  short?: string;
  /** Page-header subtitle. Sub-titles below the icon tile in SourceHeader. */
  subtitle: string;
  iconUrl?: string;
  Icon?: LucideIcon;
  /** Identity hue. Accepts a CSS color value (token or hex). */
  color: string;
  badge?: "new" | "paused" | null;
  /** Maps to `DetailedAnalytics[detailedKey]`. Undefined for `overview`. */
  detailedKey?: keyof DetailedAnalytics;
  openInUrl?: string;
};

export const SOURCES: readonly SourceMeta[] = [
  {
    id: "overview",
    label: "Overview",
    short: "Overview",
    subtitle: "Cross-client roll-up",
    Icon: Sparkles,
    color: "var(--accent, #18cfe3)",
  },
  {
    id: "fb",
    label: "Facebook Ads",
    short: "Facebook",
    subtitle: "Meta paid surface",
    iconUrl: PLATFORM_LOGOS.facebookAds.url,
    color: "#5b8def",
    detailedKey: "fbAds",
    openInUrl: "https://business.facebook.com/adsmanager",
  },
  {
    id: "google",
    label: "Google Ads",
    short: "GADS",
    subtitle: "Search + display campaigns",
    iconUrl: PLATFORM_LOGOS.googleAds.url,
    color: "var(--c-spend, #d1b46f)",
    detailedKey: "googleAds",
    openInUrl: "https://ads.google.com",
  },
  {
    id: "lsa",
    label: "Local Service Ads",
    short: "LSA",
    subtitle: "Leads & messages from Google LSA",
    iconUrl: PLATFORM_LOGOS.lsa.url,
    color: "var(--c-organic, #36d399)",
    detailedKey: "lsa",
    openInUrl: "https://ads.google.com/local-services-ads/",
  },
  {
    id: "gsc",
    label: "Search Console",
    short: "GSC",
    subtitle: "Organic surface — queries, pages, devices",
    iconUrl: PLATFORM_LOGOS.gsc.url,
    color: "var(--accent, #18cfe3)",
    detailedKey: "gsc",
    openInUrl: "https://search.google.com/search-console",
  },
  {
    id: "bing",
    label: "Bing Search",
    short: "Bing",
    subtitle: "Microsoft organic — early-stage tracking",
    iconUrl: PLATFORM_LOGOS.bing.url,
    color: "#b794f6",
    detailedKey: "bing",
    openInUrl: "https://www.bing.com/webmasters",
  },
  {
    id: "ga",
    label: "Analytics (GA)",
    short: "GA",
    subtitle: "Cross-channel sessions & engagement",
    iconUrl: PLATFORM_LOGOS.ga.url,
    color: "#fb7185",
    detailedKey: "ga",
    openInUrl: "https://analytics.google.com",
  },
  {
    id: "gbp",
    label: "Google Business Profile",
    short: "GBP",
    subtitle: "Views, calls & directions from your Google profile",
    Icon: Store,
    color: "#4285f4",
    detailedKey: "gbp",
    openInUrl: "https://business.google.com",
  },
  {
    id: "llm",
    label: "LLM Traffic",
    short: "LLM",
    subtitle: "Referrals from AI assistants — emerging surface",
    Icon: Bot,
    color: "var(--c-llm, #f59e0b)",
    detailedKey: "llm",
  },
  {
    id: "ghl",
    label: "GoHighLevel",
    short: "GHL",
    subtitle: "Forms + call log from GHL",
    iconUrl: PLATFORM_LOGOS.ghl.url,
    color: "#c084fc",
  },
  {
    id: "local",
    label: "Local Presence",
    short: "Presence",
    subtitle: "Geogrid + AdviceLocal citations",
    iconUrl: PLATFORM_LOGOS.geogrid.url,
    color: "var(--c-organic, #36d399)",
  },
  {
    id: "siteHealth",
    label: "Site Health",
    short: "Health",
    subtitle: "Core Web Vitals & PageSpeed (mobile)",
    Icon: Gauge,
    color: "var(--c-llm, #f59e0b)",
    // No detailedKey — single-client-only, fetched on demand (like `local`).
  },
  {
    id: "llmVisibility",
    label: "AI Visibility",
    short: "AI",
    subtitle: "Brand visibility across LLMs",
    Icon: Sparkles,
    color: "var(--c-llm, #f59e0b)",
    // No detailedKey — single-client-only, on-demand LLM queries.
  },
  {
    id: "rankTracker",
    label: "Rank Tracker",
    short: "Ranks",
    subtitle: "Live SERP positions & features",
    Icon: Search,
    color: "var(--accent, #18cfe3)",
    // No detailedKey — single-client-only, on-demand live SERP.
  },
  {
    id: "backlinks",
    label: "Backlinks",
    short: "Links",
    subtitle: "Off-page authority & referring domains",
    Icon: Link2,
    color: "#5b8def",
    // No detailedKey — single-client-only, on-demand DataForSEO Backlinks.
  },
] as const;

export const SOURCE_BY_ID: Record<SourceId, SourceMeta> = SOURCES.reduce(
  (acc, s) => {
    acc[s.id] = s;
    return acc;
  },
  {} as Record<SourceId, SourceMeta>
);

const VALID_IDS = new Set<string>(SOURCES.map((s) => s.id));

/** Coerce an arbitrary string (URL param, etc.) to a valid SourceId,
 *  defaulting to `overview` when missing/unknown. */
export function parseSourceId(raw: string | null | undefined): SourceId {
  if (raw && VALID_IDS.has(raw)) return raw as SourceId;
  return "overview";
}
