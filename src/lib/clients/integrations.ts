// The Clients list's Integrations column: what each client has linked. Pure, so the table can use it.
// Accounts come from the client's active data sources (`links`, filled by clientLinksById); map grid
// and AdviceLocal links are still typed on the client record. The old MagnetOS id fields (gaId,
// googleAdsId, ...) are not read: the platform never fills them.
import type { PlatformLinks } from "@/lib/analytics/types";

export const INTEGRATION_KEYS = ["gsc", "ga", "gbp", "googleAds", "lsa", "fb", "ghl", "geogrid", "adviceLocal"] as const;
export type IntegrationKey = (typeof INTEGRATION_KEYS)[number];

export const INTEGRATION_LABELS: Record<IntegrationKey, string> = {
  gsc: "Search Console",
  ga: "Google Analytics",
  gbp: "Business Profile",
  googleAds: "Google Ads",
  lsa: "Local Services Ads",
  fb: "Facebook Ads",
  ghl: "HighLevel or CallRail",
  geogrid: "Geogrids",
  adviceLocal: "AdviceLocal",
};

type ClientLike = {
  links?: PlatformLinks | null;
  geogrids?: string | null;
  geogridLinks?: string | null;
  adviceLocalLink?: string | null;
};

const filled = (v: string | null | undefined) => !!v?.trim();

/** The client's integrations, in display order. */
export function clientIntegrations(c: ClientLike): IntegrationKey[] {
  const l = c.links;
  const has: Record<IntegrationKey, boolean> = {
    gsc: !!l?.gsc,
    ga: !!l?.ga,
    gbp: !!l?.gbp,
    googleAds: !!l?.googleAds,
    lsa: !!l?.lsa,
    fb: !!l?.fb,
    ghl: !!l?.ghl,
    geogrid: filled(c.geogrids) || filled(c.geogridLinks),
    adviceLocal: filled(c.adviceLocalLink),
  };
  return INTEGRATION_KEYS.filter((k) => has[k]);
}
