// "Detect from site": read the client's brand colours from their own website, the way
// the reference posts match it (Believe Plumbing's #231129 / #FFC30C come straight from
// its Elementor global colours). Sources, best first: Elementor global colours
// (--e-global-color-*), WordPress theme presets (--wp--preset--color--*), and the
// <meta name="theme-color">. Read-only; nothing on the site is changed.
import { normalize, luminance } from "@/lib/blog/template/brand";
import { fetchPublicPage } from "@/lib/wordpress/site-guard";

export type DetectedColor = { name: string; hex: string };
export type DetectResult = { accent: string | null; dark: string | null; found: DetectedColor[] };

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";

async function get(url: string): Promise<string | null> {
  try {
    const res = await fetchPublicPage(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12_000) });
    if (!res.ok) return null;
    return (await res.text()).slice(0, 2_000_000);
  } catch {
    return null;
  }
}

const saturation = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  return max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
};

/** CSS custom properties that carry brand colours, in priority order. */
export function colorsFromCss(css: string): DetectedColor[] {
  const out: DetectedColor[] = [];
  const seen = new Set<string>();
  const re = /--(e-global-color-[a-z0-9_-]+|wp--preset--color--[a-z0-9_-]+)\s*:\s*(#[0-9a-f]{6}|#[0-9a-f]{3})\b/gi;
  for (const m of css.matchAll(re)) {
    const raw = m[2].length === 4 ? `#${[...m[2].slice(1)].map((c) => c + c).join("")}` : m[2];
    const hex = normalize(raw);
    const name = m[1].toLowerCase();
    if (!hex || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, hex });
  }
  return out;
}

/** Pick dark (darkest brand colour) + accent (most saturated other) from what was found. */
export function pickBrand(found: DetectedColor[]): { accent: string | null; dark: string | null } {
  const generic = /(white|black|base|background|contrast|foreground|text|cyan-bluish-gray|pale|light|gray|grey)/;
  const named = (k: string) => found.find((f) => f.name.endsWith(k))?.hex ?? null;
  const brand = found.filter((f) => !generic.test(f.name.replace(/^e-global-color-|^wp--preset--color--/, "")));
  const pool = (brand.length ? brand : found).map((f) => f.hex).filter((h) => h !== "#FFFFFF" && h !== "#000000");
  const darkCandidates = [named("primary"), ...pool].filter((h): h is string => !!h && luminance(h) < 0.06);
  const dark = darkCandidates[0] ?? null;
  const accent =
    [named("accent"), named("secondary"), named("primary"), ...pool]
      .filter((h): h is string => !!h && h !== dark && luminance(h) > 0.03)
      .sort((a, b) => saturation(b) - saturation(a))[0] ?? null;
  return { accent, dark };
}

export async function detectSiteBrand(website: string): Promise<DetectResult> {
  const base = (/^https?:\/\//.test(website) ? website : `https://${website}`).replace(/\/+$/, "");
  const home = await get(base);
  if (!home) throw new Error(`Couldn't load ${base}`);
  let css = [...home.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n");
  // Elementor writes its global colours to a kit stylesheet (…/elementor/css/post-<kitId>.css).
  const sheets = [...home.matchAll(/<link[^>]+href=["']([^"']+\.css[^"']*)["'][^>]*>/gi)]
    .map((m) => m[1])
    .filter((h) => /elementor\/css\/post-\d+\.css|global\.css|theme\.json|style\.css/.test(h))
    .slice(0, 4);
  for (const href of sheets) {
    const url = href.startsWith("//") ? `https:${href}` : href.startsWith("/") ? `${base}${href}` : href;
    css += "\n" + ((await get(url)) ?? "");
  }
  const found = colorsFromCss(css);
  const meta = home.match(/<meta[^>]+name=["']theme-color["'][^>]+content=["'](#[0-9a-f]{6})["']/i)?.[1];
  if (meta && normalize(meta)) found.push({ name: "theme-color", hex: normalize(meta)! });
  return { ...pickBrand(found), found: found.slice(0, 12) };
}
