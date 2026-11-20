// The "Auto-detected from the website, check it" hint on Client Details' Logo / Brand
// Colors (video editor brand detection, src/lib/video-editor/brand.ts). The tab saves
// the whole frontPage object, so the hint (`brandDetectedAt`) is cleared only when the
// team actually changes the logo or the colours, and kept otherwise.
type FrontPage = Record<string, unknown>;

const same = (a: unknown, b: unknown) => String(a ?? "").trim() === String(b ?? "").trim();

export function applyBrandHint(prev: FrontPage, incoming: FrontPage): FrontPage {
  const { brandDetectedAt: _drop, ...rest } = incoming; // eslint-disable-line @typescript-eslint/no-unused-vars
  if (!prev.brandDetectedAt) return rest;
  if (!same(prev.logo, incoming.logo) || !same(prev.brandColors, incoming.brandColors)) return rest;
  return { ...rest, brandDetectedAt: prev.brandDetectedAt };
}
