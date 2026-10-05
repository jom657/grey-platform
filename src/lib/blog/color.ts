// Brand color helpers for blog graphics (kept apart from graphics.tsx so callers
// don't load next/og just to read a color).

const FALLBACK = "#173d73";

/** "#1a2b3c" or "1a2b3c" → "#1a2b3c"; anything else → null. */
export function normalizeHex(v: string | null | undefined): string | null {
  const m = (v ?? "").trim().match(/^#?([0-9a-f]{6})$/i);
  return m ? `#${m[1].toLowerCase()}` : null;
}

/** Brand color that keeps white text readable: very light colors fall back to navy. */
export function brandColor(hex: string | null | undefined): string {
  const h = normalizeHex(hex);
  if (!h) return FALLBACK;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.6 ? FALLBACK : h;
}
