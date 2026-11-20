// Client colours → the video template's colour roles. Dark background only, with
// contrast guaranteed: accent ≥ 3:1 and text ≥ 4.5:1 on bg, onAccent ≥ 4.5:1 on accent.
// Pure: no I/O. Spec: docs/superpowers/specs/2026-11-20-video-qa-template-brand-design.md §3.
import { contrast, luminance } from "@/lib/blog/template/brand";

export type BrandRoles = { bg: string; bg2: string; accent: string; text: string; muted: string; onAccent: string };

/** Every hex in free text, a JSON string array or an array → uppercase #RRGGBB, de-duplicated, in order. */
export function parseHexList(raw: unknown): string[] {
  let text: string;
  if (Array.isArray(raw)) text = raw.map(String).join(" ");
  else if (typeof raw === "string") text = raw;
  else return [];
  const out: string[] = [];
  for (const m of text.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-f])/gi)) {
    const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
    const hex = `#${h.toUpperCase()}`;
    if (!out.includes(hex)) out.push(hex);
  }
  return out;
}

type Hsl = [number, number, number];
const NEUTRAL_ACCENT = "#38BDF8";

function toHsl(hex: string): Hsl {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}

function fromHsl([h, s, l]: Hsl): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return "#" + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(1, v + m)) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const isNeutral = (hex: string) => toHsl(hex)[1] < 0.12 || luminance(hex) > 0.95 || luminance(hex) < 0.002;
const bySaturation = (a: string, b: string) => toHsl(b)[1] - toHsl(a)[1];

/** Keep the hue, lower lightness until the colour is a deep background (luminance ≤ 0.05). */
function deepen(hex: string): string {
  const [h, s, l0] = toHsl(hex);
  for (let l = l0; l > 0; l -= 0.005) {
    const c = fromHsl([h, s, l]);
    if (luminance(c) <= 0.05) return c;
  }
  return fromHsl([h, s, 0.08]);
}

/** Lighten (keeping hue) until `ok` holds. Lightening only raises contrast against a dark bg. */
function lightenUntil(hex: string, ok: (c: string) => boolean): string {
  const [h, s, l0] = toHsl(hex);
  for (let l = l0; l <= 1; l += 0.01) {
    const c = fromHsl([h, s, l]);
    if (ok(c)) return c;
  }
  return "#FFFFFF";
}

function mix(a: string, b: string, t: number): string {
  const ca = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const cb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return "#" + ca.map((v, i) => Math.round(v + (cb[i] - v) * t).toString(16).padStart(2, "0")).join("").toUpperCase();
}

function build(colors: string[]): BrandRoles {
  const brand = colors.filter((c) => !isNeutral(c));
  const pool = brand.length ? brand : colors;
  const darks = pool.filter((c) => luminance(c) < 0.06).sort((a, b) => luminance(a) - luminance(b));
  const bg = darks[0] ?? deepen([...pool].sort(bySaturation)[0]);
  const [bh, bs, bl] = toHsl(bg);
  const bg2 = fromHsl([bh, bs, clamp01(bl + 0.12)]);

  const rest = brand.filter((c) => c !== bg).sort(bySaturation);
  // No colourful brand colour left: a tint of bg's hue, or the neutral sky when bg has no hue (greys → hue 0 = red).
  let accent = rest[0] ?? (isNeutral(bg) ? NEUTRAL_ACCENT : fromHsl([bh, Math.max(0.6, bs), 0.6]));
  accent = lightenUntil(accent, (c) => contrast(c, bg) >= 3);

  const white = "#FFFFFF";
  const ink = "#111111";
  let onAccent = contrast(white, accent) >= contrast(ink, accent) ? white : ink;
  if (contrast(onAccent, accent) < 4.5) {
    onAccent = ink;
    accent = lightenUntil(accent, (c) => contrast(c, bg) >= 3 && contrast(ink, c) >= 4.5);
  }
  return { bg, bg2, accent, text: white, muted: mix(white, bg, 0.3), onAccent };
}

export const NEUTRAL_ROLES: BrandRoles = build(["#0F172A", NEUTRAL_ACCENT]);

export function brandRoles(colors: string[]): BrandRoles {
  return colors.length ? build(colors) : NEUTRAL_ROLES;
}
