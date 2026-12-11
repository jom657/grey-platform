export type PageKind = "home" | "contact" | "service" | "location" | "other";

const HAS_SCHEME = /^[a-z][a-z\d+.-]*:\/\//i;

/** True when the value starts with a scheme ("https://..."). */
export function hasScheme(u: string): boolean {
  return HAS_SCHEME.test(u.trim());
}

/**
 * A site's host, lower case without "www." ("" when it doesn't parse). A scheme-less address
 * ("example.com", as client websites are often stored) reads as https. The one host helper for the
 * SEO checks (validate.ts and the agent's fix drafts).
 */
export function siteHost(u: string | null | undefined): string {
  const s = (u ?? "").trim();
  if (!s) return "";
  try {
    return new URL(hasScheme(s) ? s : `https://${s}`).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * One key per page however GSC or the site spells it: https, no www, lowercase
 * host + path, no query/hash, no trailing slash (root stays "https://host/").
 */
export function normalizePageUrl(url: string): string {
  const raw = url.trim();
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return raw;
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  let decoded = u.pathname;
  try {
    decoded = decodeURIComponent(u.pathname);
  } catch {
    /* malformed %-escape: keep the raw path */
  }
  let path = decoded.toLowerCase().replace(/\/+$/, "");
  if (!path) path = "/";
  return `https://${host}${path}`;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

/** At least two thirds of the service's words (≥ 3 chars) appear in the path. */
function matchesService(path: string, service: string): boolean {
  const ws = words(service);
  if (ws.length === 0) return false;
  const hit = ws.filter((w) => path.includes(w)).length;
  return hit / ws.length >= 2 / 3;
}

/** Rough page role, used to decide which schema a page should carry. */
export function classifyPage(url: string, ctx: { services: string[]; cities: string[] }): PageKind {
  let path: string;
  try {
    path = new URL(url).pathname.toLowerCase();
  } catch {
    return "other";
  }
  if (path === "/" || path === "") return "home";
  if (path.includes("contact")) return "contact";
  const pathSlug = slug(path);
  const city = ctx.cities.some((c) => {
    const cs = slug(c);
    return cs.length >= 3 && pathSlug.includes(cs);
  });
  if (city) return "location";
  if (ctx.services.some((s) => matchesService(pathSlug, s))) return "service";
  return "other";
}
