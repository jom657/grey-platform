// Client-safe agency constants and types (no server imports).

/**
 * The seeded Magnet Marketing row. Created by migration 20261107000000. It is a
 * regular agency (Task B0): it carries no credential meaning, and its logins are
 * its own AgencyConnection rows. Team work with no client belongs to it.
 */
export const HOUSE_AGENCY_ID = "agency_magnet";

/** Remembers each team member's agency switcher choice. */
export const AGENCY_SCOPE_COOKIE = "agency-scope";

/**
 * True for an old team agency URL (/admin/agencies/<id>...): a route handler that switches the
 * team member's agency (openAgency). <Link>s to one pass `prefetch={false}` so being in view
 * never runs it; openAgency also ignores prefetch requests.
 */
export function opensAgency(href: string | null | undefined): boolean {
  return /^\/admin\/agencies\/[^/?#]+/.test(href ?? "");
}

export const AGENCY_SERVICES = [
  "GOOGLE_GBP",
  "GOOGLE_ADS",
  "GOOGLE_GMAIL",
  "GOOGLE_DRIVE",
  "WHATSAPP",
  "CALLRAIL",
  "LSA_PORTAL",
  "META",
] as const;
export type AgencyService = (typeof AGENCY_SERVICES)[number];

/** Per-client Google services (ClientConnection / ClientDataSource.service, per-client sign-in links). */
export const CLIENT_GOOGLE_SERVICES = ["GOOGLE_GBP", "GOOGLE_ADS", "GOOGLE_GA", "GOOGLE_GSC"] as const;
export type ClientGoogleService = (typeof CLIENT_GOOGLE_SERVICES)[number];

export function isClientGoogleService(service: string | null | undefined): service is ClientGoogleService {
  return (CLIENT_GOOGLE_SERVICES as readonly string[]).includes(service ?? "");
}

/** Google logins an agency can sign in to through a sign-in link (the link page only knows these). */
export const SIGN_IN_LINK_SERVICES = ["GOOGLE_GBP", "GOOGLE_ADS"] as const;

export function isSignInLinkService(service: string): service is (typeof SIGN_IN_LINK_SERVICES)[number] {
  return (SIGN_IN_LINK_SERVICES as readonly string[]).includes(service);
}

/**
 * Whether an agency of this kind may connect its own login for a service. Every
 * agency may connect every service (Drive included: the platform creates client
 * folders under the resolved login, own then grey). Kept as the one place a
 * future per-kind rule would go.
 */
export function agencyMayConnect(_kind: string, _service: string): boolean {
  return true;
}

/**
 * An agency's WhatsApp number: READ_ONLY (default; the agency's own number in its
 * clients' groups, no sends, /task or pin) or FULL (the team runs the number).
 * Set by a platform admin; stored with the connection's secrets.
 */
export const WHATSAPP_MODES = ["READ_ONLY", "FULL"] as const;
export type WhatsappMode = (typeof WHATSAPP_MODES)[number];

export const TOOL_FEATURES = [
  "tool:lsa",
  "tool:gbp",
  "tool:content",
  "tool:seo-fixes",
  "tool:photos",
  "tool:video",
  "tool:vault",
  "tool:analytics",
  "tool:tasks",
  "tool:map-grids",
  "tool:ai-visibility",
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
  "tool:analytics": "Analytics",
  "tool:tasks": "Projects",
  "tool:map-grids": "Map rank grids",
  "tool:ai-visibility": "AI visibility",
};

/** Paid per scan: off by default for every agency (not in DEFAULT_AGENCY_FEATURES). */
export const MAP_GRID_FEATURE = "tool:map-grids";

/** Paid per check (monthly + Refresh): off by default for every agency. */
export const AI_VISIBILITY_FEATURE = "tool:ai-visibility";

/** What a new white-label agency starts with (analytics: parity spec §6.4, on by default). */
export const DEFAULT_AGENCY_FEATURES: ToolFeature[] = ["tool:lsa", "tool:gbp", "tool:analytics", "tool:tasks"];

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

/**
 * "Agency can press Run now": a per-agency, per-tool switch the team sets. Off by
 * default (not in DEFAULT_AGENCY_FEATURES); team viewers are never blocked by it.
 */
export const RUN_NOW_TOOLS = ["gbp", "lsa", "content", "seo-fixes", "map-grids"] as const;
export type RunNowTool = (typeof RUN_NOW_TOOLS)[number];

export function runNowPermission(tool: RunNowTool): string {
  return `run:${tool}`;
}

export const RUN_NOW_PERMISSIONS: readonly string[] = RUN_NOW_TOOLS.map(runNowPermission);

/** The tool feature that must also be on for Run now to work. */
export const RUN_NOW_TOOL_FEATURE: Record<RunNowTool, ToolFeature> = {
  gbp: "tool:gbp",
  lsa: "tool:lsa",
  content: "tool:content",
  "seo-fixes": "tool:seo-fixes",
  "map-grids": "tool:map-grids",
};

export const RUN_NOW_REFUSED = "Ask your account manager to run this.";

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

/** The service a feature's missing login belongs to (for a Connect link), or null. */
export function missingLoginServiceFor(feature: string): AgencyService | null {
  return FEATURE_LOGIN[feature]?.service ?? null;
}

export type AgencyKind = "HOUSE" | "WHITE_LABEL";

export type AgencySummary = {
  id: string;
  kind: AgencyKind;
  name: string;
  brandName: string;
};

/** Whether the agency's stored feature list has this key. Pure, so client components can use it. */
export function agencyHasFeature(
  agency: { kind: string; features: string[] },
  feature: string,
): boolean {
  return agency.features.includes(feature);
}
