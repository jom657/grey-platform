// Modules that exist in the code but are hidden from the platform for now
// (Jom, 2026-12-03): hidden from the menu, from other links, and answered with
// a 404 by src/proxy.ts. Hidden, not removed: jobs and schedulers are untouched.
//
// One setting: PLATFORM_ENABLED_MODULES, a comma-separated list of module keys
// to switch back on. Unset or empty = every module below is hidden.

export interface PlatformModule {
  key: string;
  label: string;
  /** Page and API path prefixes that 404 while the module is hidden. */
  prefixes: string[];
  /** Sidebar entries (hrefs) the module owns. */
  nav: string[];
}

export const PLATFORM_MODULES: readonly PlatformModule[] = [
  { key: "billing", label: "Billing and My Plan", prefixes: ["/analytics/billing", "/plan"], nav: ["/analytics/billing", "/plan"] },
  {
    key: "agents",
    label: "AI Agents",
    // Not /automations: Blog & Social automation runs there.
    prefixes: ["/agents"],
    nav: ["/agents", "/agents/global", "/agents/skills", "/agents/tasks", "/agents/settings", "/agents/help"],
  },
  { key: "photos", label: "Photos tool", prefixes: ["/tools/photos"], nav: ["/tools/photos"] },
  { key: "video", label: "Video editor", prefixes: ["/tools/video"], nav: ["/tools/video"] },
  { key: "vault", label: "Vault", prefixes: ["/tools/vault"], nav: ["/tools/vault"] },
  { key: "seo-utils", label: "SEO Utils", prefixes: ["/tools/seo-utils"], nav: ["/tools/seo-utils"] },
  { key: "departments", label: "Departments", prefixes: ["/admin/departments"], nav: ["/admin/departments"] },
  { key: "crm", label: "GHL integration", prefixes: ["/admin/integrations/crm"], nav: ["/admin/integrations/crm"] },
  { key: "api-keys", label: "API keys", prefixes: ["/admin/api-keys"], nav: ["/admin/api-keys"] },
  // Jom, 2026-12-08: task templates hidden for now (the page, and the pickers on new projects and boards).
  { key: "templates", label: "Templates", prefixes: ["/templates"], nav: ["/templates"] },
  // Our team's website builds (2026-12-29). Off until switched on; see src/lib/websites/access.ts.
  { key: "websites", label: "Websites", prefixes: ["/websites", "/api/websites"], nav: ["/websites"] },
];

/** Keys switched back on by PLATFORM_ENABLED_MODULES. Unknown keys are ignored. */
export function enabledModuleKeys(env: Record<string, string | undefined> = process.env): string[] {
  const known = new Set(PLATFORM_MODULES.map((m) => m.key));
  return (env.PLATFORM_ENABLED_MODULES ?? "")
    .split(",")
    .map((k) => k.trim().toLowerCase())
    .filter((k) => known.has(k));
}

export function isModuleEnabled(key: string, enabled: readonly string[] = enabledModuleKeys()): boolean {
  return enabled.includes(key);
}

function under(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** The module a path belongs to (enabled or not), or null. Query and hash are ignored. */
export function moduleForPath(pathname: string): PlatformModule | null {
  const path = pathname.split(/[?#]/)[0];
  return PLATFORM_MODULES.find((m) => m.prefixes.some((p) => under(path, p))) ?? null;
}

/** True when the path belongs to a module that is currently hidden. */
export function isPathHidden(pathname: string, enabled: readonly string[] = enabledModuleKeys()): boolean {
  const m = moduleForPath(pathname);
  return !!m && !enabled.includes(m.key);
}

/** What the request proxy does with a path. */
export function hiddenModuleDecision(
  pathname: string,
  enabled: readonly string[] = enabledModuleKeys(),
): "notfound" | "pass" {
  return isPathHidden(pathname, enabled) ? "notfound" : "pass";
}
