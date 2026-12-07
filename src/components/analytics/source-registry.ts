// Source registry — single source of truth for the in-page analytics
// source switcher. Each source has:
//   • `id` — URL slug (`?source=…`) and the active-tab key
//   • `label` — pill text + page title
//   • `Icon` — line icon for the tab; `iconUrl` — platform logo for the page header
//   • `color` — CSS color (token or hex) that tints the SourceHeader icon
//     tile, the by-source tile sparkline, and the "active" pill dot
//   • `badge` — optional "new" / "paused" marker on the tab pill
//   • `detailedKey` — index into the `DetailedAnalytics` payload
//   • `openInUrl` — external "Open in X" CTA target (right-aligned)
//
// "overview" is also registered so the tab bar can render its own pill.

import type { DetailedAnalytics } from "@/lib/analytics/detailed-types";
import { PLATFORM_LOGOS } from "@/lib/analytics/platform-logos";
import {
  Activity,
  Bot,
  Facebook,
  Gauge,
  Globe,
  Grid3x3,
  House,
  Link2,
  MapPin,
  MapPinned,
  Megaphone,
  Search,
  ShieldCheck,
  Sparkles,
  Workflow,
  type LucideIcon,
} from "lucide-react";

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
  | "backlinks"
  | "mapTracker";

export type SourceMeta = {
  id: SourceId;
  label: string;
  /** Page-header subtitle. Sub-titles below the icon tile in SourceHeader. */
  subtitle: string;
  /** Platform logo, used by the source page header only. */
  iconUrl?: string;
  /** Line icon for the tab (red when active). */
  Icon: LucideIcon;
  /** Legacy identity hue; tabs and tiles no longer use it (one red accent). */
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
    subtitle: "Every source in one place",
    Icon: House,
    color: "var(--accent, #64748B)",
  },
  {
    id: "fb",
    label: "Facebook Ads",
    subtitle: "Spend, reach and leads from Meta ads",
    Icon: Facebook,
    iconUrl: PLATFORM_LOGOS.facebookAds.url,
    color: "#5b8def",
    detailedKey: "fbAds",
    openInUrl: "https://business.facebook.com/adsmanager",
  },
  {
    id: "google",
    label: "Google Ads",
    subtitle: "Search and display campaigns",
    Icon: Megaphone,
    iconUrl: PLATFORM_LOGOS.googleAds.url,
    color: "var(--c-spend, #d1b46f)",
    detailedKey: "googleAds",
    openInUrl: "https://ads.google.com",
  },
  {
    id: "lsa",
    label: "Local Services Ads",
    subtitle: "Leads and messages from Local Services Ads",
    Icon: ShieldCheck,
    iconUrl: PLATFORM_LOGOS.lsa.url,
    color: "var(--c-organic, #36d399)",
    detailedKey: "lsa",
    openInUrl: "https://ads.google.com/local-services-ads/",
  },
  {
    id: "gsc",
    label: "Search Console",
    subtitle: "How the site shows up in Google search",
    Icon: Search,
    iconUrl: PLATFORM_LOGOS.gsc.url,
    color: "var(--accent, #64748B)",
    detailedKey: "gsc",
    openInUrl: "https://search.google.com/search-console",
  },
  {
    id: "bing",
    label: "Bing Search",
    subtitle: "How the site shows up in Bing search",
    Icon: Globe,
    iconUrl: PLATFORM_LOGOS.bing.url,
    color: "#b794f6",
    detailedKey: "bing",
    openInUrl: "https://www.bing.com/webmasters",
  },
  {
    id: "ga",
    label: "Google Analytics",
    subtitle: "Visits and engagement on the website",
    Icon: Activity,
    iconUrl: PLATFORM_LOGOS.ga.url,
    color: "#fb7185",
    detailedKey: "ga",
    openInUrl: "https://analytics.google.com",
  },
  {
    id: "gbp",
    label: "Business Profile",
    subtitle: "Views, calls and directions from the Google profile",
    Icon: MapPin,
    color: "#4285f4",
    detailedKey: "gbp",
    openInUrl: "https://business.google.com",
  },
  {
    id: "llm",
    label: "AI search traffic",
    subtitle: "Visits referred by AI assistants",
    Icon: Bot,
    color: "var(--c-llm, #f59e0b)",
    detailedKey: "llm",
  },
  {
    id: "ghl",
    label: "GoHighLevel",
    subtitle: "Forms and calls from HighLevel",
    Icon: Workflow,
    iconUrl: PLATFORM_LOGOS.ghl.url,
    color: "#c084fc",
  },
  {
    id: "local",
    label: "Local Presence",
    subtitle: "Map grids and citations",
    Icon: MapPinned,
    iconUrl: PLATFORM_LOGOS.geogrid.url,
    color: "var(--c-organic, #36d399)",
  },
  {
    id: "siteHealth",
    label: "Site Health",
    subtitle: "Core Web Vitals and PageSpeed",
    Icon: Gauge,
    color: "var(--c-llm, #f59e0b)",
    // No detailedKey — single-client-only, fetched on demand (like `local`).
  },
  {
    id: "llmVisibility",
    label: "AI Visibility",
    subtitle: "Brand visibility across LLMs",
    Icon: Sparkles,
    color: "var(--c-llm, #f59e0b)",
    // No detailedKey — single-client-only, on-demand LLM queries.
  },
  {
    id: "rankTracker",
    label: "Rank Tracker",
    subtitle: "Live Google positions",
    Icon: Search,
    color: "var(--accent, #64748B)",
    // No detailedKey — single-client-only, on-demand live SERP.
  },
  {
    id: "backlinks",
    label: "Backlinks",
    subtitle: "Sites that link to this one",
    Icon: Link2,
    color: "#5b8def",
    // No detailedKey — single-client-only, on-demand DataForSEO Backlinks.
  },
  {
    id: "mapTracker",
    label: "Map Tracker",
    subtitle: "How the business ranks on Google Maps around each location",
    Icon: Grid3x3,
    color: "var(--c-organic, #36d399)",
    // No detailedKey — single-client-only, the client's map grids (getClientMapGrids); hidden without a scan.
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
