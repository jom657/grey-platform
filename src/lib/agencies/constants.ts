// Client-safe agency constants and types (no server imports).

/** The seeded Magnet Marketing row. Created by migration 20261107000000. */
export const HOUSE_AGENCY_ID = "agency_magnet";

/** Remembers each team member's agency switcher choice. */
export const AGENCY_SCOPE_COOKIE = "agency-scope";

export const AGENCY_SERVICES = ["GOOGLE_GBP", "GOOGLE_ADS", "WHATSAPP", "CALLRAIL"] as const;
export type AgencyService = (typeof AGENCY_SERVICES)[number];

export const TOOL_FEATURES = [
  "tool:lsa",
  "tool:gbp",
  "tool:content",
  "tool:seo-fixes",
  "tool:photos",
  "tool:video",
  "tool:vault",
] as const;
export type ToolFeature = (typeof TOOL_FEATURES)[number];

export const TOOL_FEATURE_LABELS: Record<ToolFeature, string> = {
  "tool:lsa": "LSA Automation",
  "tool:gbp": "GBP Automation",
  "tool:content": "Content",
  "tool:seo-fixes": "SEO Fixes",
  "tool:photos": "Photos",
  "tool:video": "Video editor",
  "tool:vault": "Vault",
};

/** What a new white-label agency starts with. */
export const DEFAULT_AGENCY_FEATURES: ToolFeature[] = ["tool:lsa", "tool:gbp"];

export const TOOL_HREF_FEATURE: Record<string, ToolFeature> = {
  "/tools/lsa": "tool:lsa",
  "/tools/gbp": "tool:gbp",
  "/tools/content": "tool:content",
  "/tools/seo-fixes": "tool:seo-fixes",
  "/tools/photos": "tool:photos",
  "/tools/video": "tool:video",
  "/tools/vault": "tool:vault",
};

export function automationFeature(key: string): string {
  return `automation:${key}`;
}

/** Sidebar filter. `enabled` null means no limit. */
export function visibleToolItems<T extends { href: string }>(items: T[], enabled: string[] | null): T[] {
  if (enabled === null) return items;
  return items.filter((item) => {
    const feature = TOOL_HREF_FEATURE[item.href];
    return !feature || enabled.includes(feature);
  });
}

/**
 * The Agents menu. A white-label agency only gets Automations, and only when it
 * has at least one on. `enabled` null means no limit.
 */
export function visibleAgentItems<T extends { href: string }>(items: T[], enabled: string[] | null): T[] {
  if (enabled === null) return items;
  if (!enabled.some((feature) => feature.startsWith("automation:"))) return [];
  return items.filter((item) => item.href === "/automations");
}

const FEATURE_LOGIN: Record<string, { service: AgencyService; name: string }> = {
  "tool:lsa": { service: "GOOGLE_ADS", name: "Google Ads manager account" },
  "tool:gbp": { service: "GOOGLE_GBP", name: "Google Business Profile login" },
};

/** The login a feature still needs, by name. Null when it needs none or has it. */
export function missingLoginFor(feature: string, workingServices: readonly string[]): string | null {
  const login = FEATURE_LOGIN[feature];
  return login && !workingServices.includes(login.service) ? login.name : null;
}

export type AgencyKind = "HOUSE" | "WHITE_LABEL";

export type AgencySummary = {
  id: string;
  kind: AgencyKind;
  name: string;
  brandName: string;
};
