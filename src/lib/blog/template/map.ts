// LOCAL blog posts end with a map of the business and a "Find us on Google" link,
// both from the client's linked Google Business Profile location. The map is the
// Maps Embed API (free; the key is visible in page HTML, so restrict it to that
// API). No key → the link alone; no linked location → nothing (the post still goes).
import { getClientGbpLocations } from "@/lib/gbp/linkage";
import { isGbpConfigured } from "@/lib/gbp/oauth";
import { mentionsArea } from "@/lib/blog/local";
import type { Palette } from "@/lib/blog/template/brand";

export type LocalMap = { embedUrl: string | null; mapsUri: string };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export async function localMapFor(clientAccountId: string, area: string | null): Promise<LocalMap | null> {
  if (!(await isGbpConfigured({ clientAccountId }))) return null;
  try {
    const withLink = (await getClientGbpLocations(clientAccountId)).filter((l) => l.mapsUri);
    const loc = (area && withLink.find((l) => l.address && mentionsArea(l.address, area))) || withLink[0];
    if (!loc?.mapsUri) return null;
    const key = process.env.GOOGLE_MAPS_EMBED_API_KEY?.trim();
    const embedUrl = key && loc.placeId ? `https://www.google.com/maps/embed/v1/place?key=${key}&q=place_id:${loc.placeId}` : null;
    return { embedUrl, mapsUri: loc.mapsUri };
  } catch {
    return null; // a map never blocks a post
  }
}

/** Inline-styled like the rest of the template; goes right before the closing CTA panel. */
export function localFooterHtml(map: LocalMap, palette: Palette, businessName: string): string {
  const frame = map.embedUrl
    ? `<div style="position:relative;padding-top:56.25%;border-radius:6px;overflow:hidden;border:1px solid ${palette.line};margin:0 0 14px 0;">` +
      `<iframe src="${esc(map.embedUrl)}" title="Map of ${esc(businessName)}" style="position:absolute;inset:0;width:100%;height:100%;border:0" ` +
      `loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe></div>`
    : "";
  const link =
    `<p style="margin:0;font-size:16px;font-weight:bold;"><a style="color:${palette.accentText};" href="${esc(map.mapsUri)}" ` +
    `target="_blank" rel="noopener">Find us on Google</a></p>`;
  return `<div style="margin:36px 0 8px 0;">${frame}${link}</div>`;
}
