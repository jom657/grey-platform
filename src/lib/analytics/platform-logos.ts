// Centralized platform logo URLs. Used across the analytics dashboard
// section headers, jump-to nav, and the Clients page connection chips so
// every surface shows the real brand mark instead of a generic lucide icon.
//
// These are remote URLs (we don't host the assets). They're rendered via
// plain <img> rather than next/image — the sizes are tiny (16–20px) and
// using <img> avoids needing remotePatterns entries in next.config.ts for
// each CDN we cite.

export const PLATFORM_LOGOS = {
  facebookAds: {
    name: "Facebook Ads",
    url: "https://cdn2.iconfinder.com/data/icons/facebook-ads-1/204/1-512.png",
  },
  googleAds: {
    name: "Google Ads",
    url: "https://upload.wikimedia.org/wikipedia/commons/c/cc/Google_Ads_icon.svg",
  },
  gsc: {
    name: "Google Search Console",
    url: "https://cdn.worldvectorlogo.com/logos/google-search-console.svg",
  },
  bing: {
    name: "Bing Webmaster Tools",
    url: "https://upload.wikimedia.org/wikipedia/commons/9/9c/Bing_Fluent_Logo.svg",
  },
  ga: {
    name: "Google Analytics",
    url: "https://www.drupal.org/files/issues/2022-10-04/%20google_analytics_icon.png",
  },
  ghl: {
    name: "Go High Level",
    url: "https://cdn.prod.website-files.com/5f15081919fdf673994ab5fd/6697e68b90253f000eed3a7c_HighLevel-Logo-(PNG).png",
  },
  geogrid: {
    name: "Geogrids",
    url: "https://cdn-icons-png.flaticon.com/512/17496/17496176.png",
  },
  lsa: {
    name: "Local Service Ads",
    url: "https://downloadr2.apkmirror.com/wp-content/uploads/2019/07/5d25f20af26d2-384x384.png",
  },
} as const;

export type PlatformKey = keyof typeof PLATFORM_LOGOS;
