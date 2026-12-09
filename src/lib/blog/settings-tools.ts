import type { BlogAutomationConfig } from "@prisma/client";
import { getBlogWpCreds } from "@/lib/blog/config";
import { wpListCategories, wpTestConnection } from "@/lib/wordpress/client";
import { detectSiteBrand } from "@/lib/blog/template/detect";
import { buildPalette, type BlogDesign, type Palette } from "@/lib/blog/template/brand";
import { siteSetupCss } from "@/lib/blog/template/site-css";

// The Blog settings tools (WordPress test, brand detect, palette preview), shared by the team's
// actions (src/actions/blog.ts) and the agency portal's (src/actions/portal-tools/content.ts).
// Callers check access and ownership first; these never return the WordPress password.

export type WpDraft = { url?: string; user?: string; password?: string };
export type WpTestResult = { ok: true; user: string; categories: { id: number; name: string }[] } | { ok: false; error: string };
export type BrandResult = { ok: true; accent: string | null; dark: string | null; found: { name: string; hex: string }[] } | { ok: false; error: string };
export type PaletteResult = { ok: true; palette: Palette; siteCss: string } | { ok: false; error: string };

/** The saved password only goes to the saved site: typing another site needs its own password. */
export const OTHER_SITE_NEEDS_PASSWORD = "Type the app password to test a different site.";

/** One site key: scheme, lowercase host, port, path without trailing slashes. Null when it isn't a URL. */
function siteKey(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return `${u.protocol}//${u.hostname.toLowerCase()}:${u.port}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

/** Whether two WordPress site URLs are the same site (trim, host case and trailing slashes ignored). */
export function sameWpSite(a: string, b: string): boolean {
  const ka = siteKey(a);
  return ka !== null && ka === siteKey(b);
}

/**
 * Tests the typed login, falling back to the saved one for empty fields. The saved app password is used
 * only when the URL is left empty or is the saved site: for any other URL a password must be typed, and
 * nothing is fetched without one (else a typed URL would receive the client's saved password).
 */
export async function testWordPressLogin(
  saved: Pick<BlogAutomationConfig, "wpSiteUrl" | "wpUsername" | "wpAppPasswordEnc"> | null,
  draft: WpDraft = {}
): Promise<WpTestResult> {
  const s = saved ? getBlogWpCreds(saved) : null;
  const typedUrl = draft.url?.trim().replace(/\/+$/, "") || "";
  const typedPassword = draft.password?.trim() || "";
  const savedSite = !typedUrl || (!!s && sameWpSite(typedUrl, s.siteUrl));
  if (!typedPassword && s && !savedSite) return { ok: false, error: OTHER_SITE_NEEDS_PASSWORD };
  const creds = {
    siteUrl: typedUrl || s?.siteUrl || "",
    username: draft.user?.trim() || s?.username || "",
    appPassword: typedPassword || (savedSite ? s?.appPassword : "") || "",
  };
  if (!creds.siteUrl || !creds.username || !creds.appPassword) return { ok: false, error: "Enter the site URL, username and app password" };
  if (!/^https:\/\//.test(creds.siteUrl)) return { ok: false, error: "WordPress URL must start with https://" };
  const t = await wpTestConnection(creds);
  if (!t.ok) return { ok: false, error: t.error };
  const categories = await wpListCategories(creds).catch(() => []);
  return { ok: true, user: t.user, categories };
}

/** Brand colours from the client's own website. */
export const NO_WEBSITE = "No website on the client record (Clients page)";

export async function detectBrandFrom(website: string | null | undefined): Promise<BrandResult> {
  if (!website) return { ok: false, error: NO_WEBSITE };
  try {
    const r = await detectSiteBrand(website);
    if (!r.accent && !r.dark) return { ok: false, error: "No brand colours found on the site. Enter them by hand (the site's button and header colours)." };
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** The derived palette for the live preview (or why it fails contrast). */
export function previewPalette(design: BlogDesign): PaletteResult {
  try {
    return { ok: true, palette: buildPalette(design), siteCss: siteSetupCss(design.wrapperClass) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
