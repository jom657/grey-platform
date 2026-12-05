// Which entries in the Data sources picker look like this client's own: a
// Search Console site on the client's website domain, or a GBP location, Ads
// account or GA4 property whose name contains the client's business name (or
// its website's name). Only a hint for the picker's order and tag; nothing is
// added without a click. Same normalising as Add clients (match.ts).
import { domainsOverlap, normalizeDomain, normalizeName } from "@/lib/agency-workspace/match";
import type { GoogleService } from "./client-login";

export type PickerMatch = "website" | "name" | null;

/** Shorter names ("ace", "abc") would match too much. */
const MIN_NAME = 4;

export function pickerMatch(
  service: GoogleService,
  item: { id: string; label: string },
  client: { website: string | null; businessName: string },
): PickerMatch {
  const domain = normalizeDomain(client.website);
  if (service === "GOOGLE_GSC" && domain) {
    const site = normalizeDomain(item.id);
    if (site && domainsOverlap(site, domain)) return "website";
  }
  if (service === "GOOGLE_GSC") return null;
  const text = normalizeName(`${item.label} ${item.id}`);
  const name = normalizeName(client.businessName);
  // The website's name without its ending: bargerroofing.com → bargerroofing.
  const stem = domain ? normalizeName(domain.replace(/\.[^.]+$/, "")) : "";
  if (name.length >= MIN_NAME && text.includes(name)) return "name";
  if (stem.length >= MIN_NAME && text.includes(stem)) return "name";
  return null;
}

/** Matches first (website before name), otherwise Google's order. */
export function sortByMatch<T extends { match: PickerMatch }>(items: T[]): T[] {
  const rank = (m: PickerMatch) => (m === "website" ? 0 : m === "name" ? 1 : 2);
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => rank(a.item.match) - rank(b.item.match) || a.i - b.i)
    .map((x) => x.item);
}
