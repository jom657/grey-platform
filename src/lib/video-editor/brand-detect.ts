// Read a client's brand colours and logo from their public website, for the video
// editor when the client's data has none (spec §2). Read-only; never throws. Sites
// that show our server a bot check are read through Jina Reader's HTML format.
import { colorsFromCss } from "@/lib/blog/template/detect";
import { looksBlocked } from "@/lib/video-editor/reference";
import { parseHexList } from "@/lib/video-editor/brand-roles";
import { safeFetch } from "@/lib/video-editor/safe-fetch";

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;
export type DetectedBrand = { colors: string[]; logoUrl: string | null };

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const BADGE = /google[-_ ]?guaranteed|bbb|angi|homeadvisor|partner|award|badge|seal|trust/i;

const abs = (src: string, base: string): string | null => {
  try {
    return new URL(src.trim(), base).toString();
  } catch {
    return null;
  }
};
const attr = (tag: string, name: string): string | null =>
  tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i"))?.[1] ?? null;
const notBadge = (...parts: (string | null)[]) => !parts.some((p) => p && BADGE.test(p));

function jsonLdLogo(html: string): string | null {
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try {
      data = JSON.parse(m[1]);
    } catch {
      continue;
    }
    const stack: unknown[] = [data];
    while (stack.length) {
      const node = stack.pop();
      if (Array.isArray(node)) stack.push(...node);
      else if (node && typeof node === "object") {
        const o = node as Record<string, unknown>;
        const logo = o.logo;
        const url = typeof logo === "string" ? logo : Array.isArray(logo) ? logo[0] : (logo as { url?: unknown } | undefined)?.url;
        if (typeof url === "string" && url && notBadge(url)) return url;
        if (o["@graph"]) stack.push(o["@graph"]);
      }
    }
  }
  return null;
}

/** The site's logo URL, best source first; badges and seals skipped. */
export function findLogo(html: string, baseUrl: string): string | null {
  const ld = jsonLdLogo(html);
  if (ld) return abs(ld, baseUrl);

  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const cls = `${attr(tag, "class") ?? ""} ${attr(tag, "id") ?? ""}`;
    const src0 = attr(tag, "src");
    const src = !src0 || src0.startsWith("data:") ? (attr(tag, "data-src") ?? attr(tag, "data-lazy-src")) : src0;
    const alt = attr(tag, "alt");
    if (!src) continue;
    if (!/custom-logo|site-logo|logo/i.test(`${cls} ${src} ${alt ?? ""}`)) continue;
    if (notBadge(src, alt)) return abs(src, baseUrl);
  }

  const og = html.match(/<meta[^>]+property=["']og:image["'][^>]*content=["']([^"']+)["']/i)?.[1];
  const w = Number(html.match(/og:image:width["'][^>]*content=["'](\d+)/i)?.[1] ?? 0);
  const h = Number(html.match(/og:image:height["'][^>]*content=["'](\d+)/i)?.[1] ?? 0);
  if (og && w && h && w <= 600 && h <= 600 && Math.max(w, h) / Math.min(w, h) <= 2 && notBadge(og)) return abs(og, baseUrl);

  for (const m of html.matchAll(/<link\b[^>]*rel=["']apple-touch-icon[^"']*["'][^>]*>/gi)) {
    const href = attr(m[0], "href");
    if (href && notBadge(href)) return abs(href, baseUrl);
  }
  return null;
}

async function tryText(fetchFn: FetchFn, url: string, init: RequestInit): Promise<{ status: number; text: string } | null> {
  try {
    const res = await safeFetch(url, { ...init, signal: AbortSignal.timeout(12_000) }, fetchFn);
    return { status: res.status, text: (await res.text()).slice(0, 2_000_000) };
  } catch {
    return null;
  }
}

// WordPress prints its own default palette on nearly every site; it says nothing about the brand.
const WP_CORE = new Set([
  "black", "cyan-bluish-gray", "white", "pale-pink", "vivid-red", "luminous-vivid-orange", "luminous-vivid-amber",
  "light-green-cyan", "vivid-green-cyan", "pale-cyan-blue", "vivid-cyan-blue", "vivid-purple",
]);
// Same idea as pickBrand in blog/template/detect.ts: names that are UI greys, not brand.
const GENERIC = /(white|black|base|background|contrast|foreground|text|cyan-bluish-gray|pale|light|gray|grey)/;

// Elementor's starter kit (primary/secondary/text/accent) on sites that never set their own.
const ELEMENTOR_DEFAULTS = new Set(["#6EC1E4", "#54595F", "#7A7A7A", "#61CE70"]);

/** Brand colours from CSS custom properties: Elementor globals first, then theme presets. */
function brandColorsFromCss(css: string): string[] {
  const found = colorsFromCss(css).filter((c) => {
    const short = c.name.replace(/^e-global-color-|^wp--preset--color--/, "");
    if (c.name.startsWith("wp--preset--color--") && WP_CORE.has(short)) return false;
    if (c.name.startsWith("e-global-color-") && ELEMENTOR_DEFAULTS.has(c.hex.toUpperCase())) return false;
    return !GENERIC.test(short);
  });
  const rank = (n: string) => (n.startsWith("e-global-color-") ? 0 : 1);
  return found.sort((a, b) => rank(a.name) - rank(b.name)).map((c) => c.hex);
}

/** Direct with a browser UA; a block page or failure → Jina Reader's HTML (unless `reader` is off). */
async function readHtml(url: string, fetchFn: FetchFn, viaReader = true): Promise<string | null> {
  const direct = await tryText(fetchFn, url, { headers: { "User-Agent": UA } });
  if (direct && direct.status < 400 && !looksBlocked(direct.status, direct.text)) return direct.text;
  if (!viaReader) return null;
  const headers: Record<string, string> = { "X-Return-Format": "html" };
  if (process.env.JINA_API_KEY) headers.Authorization = `Bearer ${process.env.JINA_API_KEY}`;
  const reader = await tryText(fetchFn, `https://r.jina.ai/${url}`, { headers });
  return reader && reader.status < 400 ? reader.text : null;
}

/** `colors: false` reads only the home page (for a missing logo): no stylesheet fetches. */
export async function detectBrandFromSite(website: string, fetchFn: FetchFn = fetch, opts: { colors?: boolean } = {}): Promise<DetectedBrand | null> {
  try {
    const base = (/^https?:\/\//i.test(website) ? website : `https://${website}`).replace(/\/+$/, "");
    const home = await readHtml(base, fetchFn);
    if (!home) return null;
    let colors: string[] = [];
    if (opts.colors !== false) {
      let css = [...home.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n");
      const sheets = [...home.matchAll(/<link[^>]+href=["']([^"']+\.css[^"']*)["'][^>]*>/gi)]
        .map((m) => m[1])
        .filter((h) => /elementor\/css\/post-\d+\.css|global\.css|theme\.json|style\.css/.test(h))
        .slice(0, 4);
      for (const href of sheets) {
        const url = abs(href, `${base}/`);
        if (url) css += "\n" + ((await readHtml(url, fetchFn, false)) ?? "");
      }
      const found = brandColorsFromCss(css);
      const meta = home.match(/<meta[^>]+name=["']theme-color["'][^>]+content=["'](#[0-9a-f]{3,6})["']/i)?.[1];
      if (meta) found.push(meta);
      colors = parseHexList(found).slice(0, 12);
    }
    const logoUrl = findLogo(home, `${base}/`);
    return colors.length || logoUrl ? { colors, logoUrl } : null;
  } catch {
    return null;
  }
}
