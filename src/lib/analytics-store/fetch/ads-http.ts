// Google Ads `googleAds:search` on a resolved login (Ads and LSA fetchers). The
// developer token, the `login-customer-id` manager header and the quota pause
// are the LSA module's (src/lib/lsa/ads-api.ts): one developer token serves
// every Ads call, so a quota 429 here pauses the LSA ticks too and the other
// way round.
import {
  AdsQuotaPausedError,
  GADS_API_VERSION,
  adsQuotaPausedUntil,
  normCustomerId,
  pauseOnQuotaError,
} from "@/lib/lsa/ads-api";
import { googleJson, googleLogin } from "./google-http";
import type { FetchSession } from "./session";

const BASE = `https://googleads.googleapis.com/${GADS_API_VERSION}`;

export function searchUrl(customerId: string): string {
  return `${BASE}/customers/${normCustomerId(customerId)}/googleAds:search`;
}

/** All rows of a GAQL query (follows nextPageToken). */
export async function adsSearch(session: FetchSession, customerId: string, query: string): Promise<unknown[]> {
  const url = searchUrl(customerId);
  const out: unknown[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 50; page++) {
    const paused = adsQuotaPausedUntil(customerId);
    if (paused) throw new AdsQuotaPausedError(paused);
    const json = await session.call("ads", (l) => {
      const login = googleLogin(l);
      return googleJson<{ results?: unknown[]; nextPageToken?: string }>("Google Ads", l, url, {
        body: { query, ...(pageToken ? { pageToken } : {}) },
        headers: {
          ...(login.developerToken ? { "developer-token": login.developerToken } : {}),
          ...(login.managerCustomerId ? { "login-customer-id": normCustomerId(login.managerCustomerId) } : {}),
        },
        onError: async (res) => {
          if (res.status === 429) await pauseOnQuotaError(customerId, url, res);
        },
      });
    });
    out.push(...(json.results ?? []));
    pageToken = json.nextPageToken || undefined;
    if (!pageToken) break;
  }
  return out;
}
