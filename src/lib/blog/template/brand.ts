// Brand palette for the agency blog template (wp-blog-template / build.py). Ported
// colour rules: the brand accent is for FILLS and BORDERS only; text uses a derived
// `accentText` that passes 4.5:1 on white; button text on the accent is whichever of
// dark / white contrasts better. A palette that fails contrast is refused.

export type BlogDesign = {
  accent: string; // brand colour: fills and borders
  dark: string; // dark panels, button text on light accents
  ink?: string; // body copy
  soft?: string; // secondary text
  tint?: string; // panel background
  line?: string; // borders
  pale?: string; // light text on the dark panel
  accentText?: string; // measured override; normally derived
  buttonText?: string; // measured override; normally derived
  wrapperClass?: string; // "mm-post" (Fortress Fencing: "ff-article")
  measurePx?: number; // 700; 0 = inherit the theme column
  language?: "us" | "other";
  micro1?: string; // under the call button, e.g. "Serving Sandpoint and North Idaho"
  micro2?: string; // under the second button, e.g. "No obligation, no pressure"
  secondaryLabel?: string; // intro panel second button
  secondaryLabelFooter?: string; // closing panel second button
  quoteUrl?: string | null; // contact / estimate page; defaults to the site's contact page
  trust?: string[]; // closing panel pills
  source?: "manual" | "site" | "overview" | "default";
};

export type Palette = {
  accent: string;
  accentText: string;
  onAccent: string;
  dark: string;
  ink: string;
  soft: string;
  tint: string;
  line: string;
  pale: string;
};

const HEX = /^#?([0-9a-f]{6})$/i;
export const normalize = (v: string | null | undefined): string | null => {
  const m = (v ?? "").trim().match(HEX);
  return m ? `#${m[1].toUpperCase()}` : null;
};

const rgb = (hex: string) => {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const toHex = (r: number, g: number, b: number) =>
  "#" + [r, g, b].map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, "0")).join("").toUpperCase();

export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

/** build.py text_safe: step the brand colour darker (or lighter on a dark ground) until it reads as text. */
export function textSafe(brand: string, on = "#FFFFFF", target = 4.5): string {
  let [r, g, b] = rgb(brand);
  const darken = luminance(on) > 0.5;
  for (let i = 0; i < 100; i++) {
    const cur = toHex(r, g, b);
    if (contrast(cur, on) >= target) return cur;
    const step = darken ? -6 : 6;
    r += step;
    g += step;
    b += step;
    r = Math.max(0, Math.min(255, r));
    g = Math.max(0, Math.min(255, g));
    b = Math.max(0, Math.min(255, b));
  }
  return darken ? "#1A1A1A" : "#FFFFFF";
}

/** Mix `hex` toward white (t = 0..1). Used to derive the light tint / line / pale shades. */
export function mixWhite(hex: string, t: number): string {
  const [r, g, b] = rgb(hex);
  return toHex(r + (255 - r) * t, g + (255 - g) * t, b + (255 - b) * t);
}

export const DEFAULT_DESIGN: BlogDesign = { accent: "#0066E1", dark: "#1F2933", source: "default" };

/** Fill the derived shades and the two text colours. Throws a list of contrast problems. */
export function buildPalette(d: BlogDesign): Palette {
  const accent = normalize(d.accent) ?? DEFAULT_DESIGN.accent;
  const dark = normalize(d.dark) ?? DEFAULT_DESIGN.dark;
  const p: Palette = {
    accent,
    dark,
    ink: normalize(d.ink) ?? "#2D2D2D",
    soft: normalize(d.soft) ?? "#666666",
    tint: normalize(d.tint) ?? mixWhite(accent, 0.94),
    line: normalize(d.line) ?? mixWhite(accent, 0.82),
    pale: normalize(d.pale) ?? mixWhite(accent, 0.85),
    // A very light accent (yellow, 1.6:1 on white) darkened until legible turns muddy
    // brown; the live posts (Believe Plumbing) use the brand's dark colour for text
    // instead. Mid tones (Fortress gold, 2.13:1) get the darkened shade, like build.py.
    accentText:
      normalize(d.accentText) ??
      (contrast(accent, "#FFFFFF") < 2 && contrast(dark, "#FFFFFF") >= 4.5 ? dark : textSafe(accent)),
    onAccent: normalize(d.buttonText) ?? (contrast(dark, accent) >= contrast("#FFFFFF", accent) ? dark : "#FFFFFF"),
  };
  const problems = paletteProblems(p);
  if (problems.length) throw new PaletteError(problems);
  return p;
}

export class PaletteError extends Error {
  constructor(public problems: string[]) {
    super(`Brand colours fail contrast: ${problems.join("; ")}`);
  }
}

/** build.py _check_colours. */
export function paletteProblems(p: Palette): string[] {
  const out: string[] = [];
  const c1 = contrast(p.accentText, "#FFFFFF");
  if (c1 < 4.5) out.push(`accent text ${p.accentText} is only ${c1.toFixed(2)}:1 on white`);
  const c2 = contrast(p.onAccent, p.accent);
  if (c2 < 4.5) out.push(`button text ${p.onAccent} on accent ${p.accent} is only ${c2.toFixed(2)}:1 (pick a darker accent)`);
  const c3 = contrast("#FFFFFF", p.dark);
  if (c3 < 4.5) out.push(`white on the dark panel ${p.dark} is only ${c3.toFixed(2)}:1 (pick a darker "dark")`);
  return out;
}

/** Saved settings (Json) → BlogDesign, ignoring junk. */
export function parseDesign(raw: unknown): BlogDesign | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const accent = normalize(typeof o.accent === "string" ? o.accent : null);
  const dark = normalize(typeof o.dark === "string" ? o.dark : null);
  if (!accent || !dark) return null;
  const str = (k: string) => (typeof o[k] === "string" && (o[k] as string).trim() ? (o[k] as string).trim() : undefined);
  return {
    accent,
    dark,
    ink: str("ink"),
    soft: str("soft"),
    tint: str("tint"),
    line: str("line"),
    pale: str("pale"),
    accentText: str("accentText"),
    buttonText: str("buttonText"),
    wrapperClass: str("wrapperClass"),
    measurePx: typeof o.measurePx === "number" ? o.measurePx : undefined,
    language: o.language === "other" ? "other" : "us",
    micro1: str("micro1"),
    micro2: str("micro2"),
    secondaryLabel: str("secondaryLabel"),
    secondaryLabelFooter: str("secondaryLabelFooter"),
    quoteUrl: str("quoteUrl") ?? null,
    trust: Array.isArray(o.trust) ? o.trust.map(String).map((s) => s.trim()).filter(Boolean).slice(0, 5) : undefined,
    source: (["manual", "site", "overview", "default"] as const).find((s) => s === o.source) ?? "manual",
  };
}

/** "+1 (208) 690-4948" style input → E.164 for tel: links (US default). */
export function toE164(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  if (digits.length > 7 && (phone ?? "").trim().startsWith("+")) return `+${digits}`;
  return null;
}
