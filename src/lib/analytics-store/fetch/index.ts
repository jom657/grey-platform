// The fetchers by source kind (Task C4) and how a window is fetched (Phase C
// review C-1): range-capable APIs (Ads, LSA, Facebook, GBP, CallRail) fetch a
// whole window in one request per query; Search Console and GA4 must stay one
// day per request (§5 top-N per day), and HighLevel's 2-day window is cheap, so
// those are fetched day by day and merged into one window result.
import * as ads from "./ads";
import * as callrail from "./callrail";
import * as fbAds from "./fb-ads";
import * as ga4 from "./ga4";
import * as gbp from "./gbp";
import * as ghl from "./ghl";
import * as gsc from "./gsc";
import * as lsa from "./lsa";
import { resolveFetchLogin } from "./login";
import { mergeDayResults, windowDays, type FetchDay, type FetchDayResult, type FetchWindow, type SourceKind, type SourceRow } from "./types";

/** A day-by-day fetcher run over a window, merged into one result. */
export function perDay(fetchDay: FetchDay): FetchWindow {
  return async (source, from, to, login) => {
    const days: { day: string; result: FetchDayResult }[] = [];
    for (const day of windowDays(from, to)) days.push({ day, result: await fetchDay(source, day, login) });
    return mergeDayResults(days);
  };
}

export interface Fetcher {
  name: string;
  fetchDay: FetchDay;
  fetchWindow: FetchWindow;
}

/** A GOOGLE_ADS source is both an Ads account and (when it runs LSA) an LSA customer. */
export const FETCHERS: Record<SourceKind, Fetcher[]> = {
  GOOGLE_GSC: [{ name: "gsc", fetchDay: gsc.fetchDay, fetchWindow: perDay(gsc.fetchDay) }],
  GOOGLE_GA: [{ name: "ga4", fetchDay: ga4.fetchDay, fetchWindow: perDay(ga4.fetchDay) }],
  GOOGLE_ADS: [
    { name: "ads", fetchDay: ads.fetchDay, fetchWindow: ads.fetchWindow },
    { name: "lsa", fetchDay: lsa.fetchDay, fetchWindow: lsa.fetchWindow },
  ],
  GOOGLE_GBP: [{ name: "gbp", fetchDay: gbp.fetchDay, fetchWindow: gbp.fetchWindow }],
  FACEBOOK_ADS: [{ name: "fb-ads", fetchDay: fbAds.fetchDay, fetchWindow: fbAds.fetchWindow }],
  CALLRAIL: [{ name: "callrail", fetchDay: callrail.fetchDay, fetchWindow: callrail.fetchWindow }],
  GHL: [{ name: "ghl", fetchDay: ghl.fetchDay, fetchWindow: perDay(ghl.fetchDay) }],
};

function fetcherOf(source: SourceRow, fetcher: string): Fetcher {
  const f = FETCHERS[source.kind]?.find((x) => x.name === fetcher);
  if (!f) throw new Error(`no ${fetcher} fetcher for ${source.kind}`);
  return f;
}

/** One fetcher of a source for one day, on the source's resolved login. */
export async function fetchSourceDay(source: SourceRow, day: string, fetcher: string): Promise<FetchDayResult> {
  const f = fetcherOf(source, fetcher);
  return f.fetchDay(source, day, await resolveFetchLogin(source));
}

/** One fetcher of a source for a window (inclusive), on the source's resolved login. */
export async function fetchSourceWindow(source: SourceRow, from: string, to: string, fetcher: string): Promise<FetchDayResult> {
  const f = fetcherOf(source, fetcher);
  return f.fetchWindow(source, from, to, await resolveFetchLogin(source));
}

export { loadSourceRow, resolveFetchLogin } from "./login";
export { loadInputsFor, loadInputsForWindow, tableLoads } from "./types";
export type { AgencyConnectionLogin, FetchDayResult, FetchLogin, QualityFlags, SourceRow } from "./types";
