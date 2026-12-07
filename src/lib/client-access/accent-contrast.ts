// Readable text colour for the agency accent on the client's access page. The accent is the
// background of the badge, buttons and progress fill; the text on it is dark on a light accent
// and white on a dark one. No (or an invalid) agency colour falls back to the theme pair, which
// reads in both light and dark mode.
import { parseAccentColor } from "@/lib/agencies/accent";

export type AccentPair = { accent: string; foreground: string };

export const FALLBACK_ACCENT: AccentPair = { accent: "var(--foreground)", foreground: "var(--background)" };

const DARK_TEXT = "#111827";
const LIGHT_TEXT = "#ffffff";

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance of `#rrggbb`. */
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** The accent and the text colour to put on it. */
export function accentPair(raw: string | null | undefined): AccentPair {
  let hex: string | null;
  try {
    hex = parseAccentColor(raw);
  } catch {
    hex = null;
  }
  if (!hex) return FALLBACK_ACCENT;
  // Pick whichever text has the higher contrast ratio against the accent.
  const l = luminance(hex);
  const vsWhite = 1.05 / (l + 0.05);
  const vsDark = (l + 0.05) / (luminance(DARK_TEXT) + 0.05);
  return { accent: hex, foreground: vsDark >= vsWhite ? DARK_TEXT : LIGHT_TEXT };
}
