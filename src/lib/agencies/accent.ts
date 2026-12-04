const MESSAGE = "Accent colour must be a hex colour like #0f6e6a";

/** `#RGB` or `#RRGGBB` (any case) to lower-case `#rrggbb`. Empty is null; anything else throws. */
export function parseAccentColor(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") throw new Error(MESSAGE);
  const t = v.trim();
  if (t === "") return null;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(t);
  if (!m) throw new Error(MESSAGE);
  const hex = m[1].toLowerCase();
  return "#" + (hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex);
}
