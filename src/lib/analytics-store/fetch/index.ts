// The fetchers by source kind (Task C4). Scheduling, backfill and the worker
// that loads the results (loadWindow) are Task C5.
import * as ads from "./ads";
import * as callrail from "./callrail";
import * as fbAds from "./fb-ads";
import * as ga4 from "./ga4";
import * as gbp from "./gbp";
import * as ghl from "./ghl";
import * as gsc from "./gsc";
import * as lsa from "./lsa";
import { resolveFetchLogin } from "./login";
import type { FetchDay, FetchDayResult, SourceKind, SourceRow } from "./types";

/** A GOOGLE_ADS source is both an Ads account and (when it runs LSA) an LSA customer. */
export const FETCHERS: Record<SourceKind, { name: string; fetchDay: FetchDay }[]> = {
  GOOGLE_GSC: [{ name: "gsc", fetchDay: gsc.fetchDay }],
  GOOGLE_GA: [{ name: "ga4", fetchDay: ga4.fetchDay }],
  GOOGLE_ADS: [
    { name: "ads", fetchDay: ads.fetchDay },
    { name: "lsa", fetchDay: lsa.fetchDay },
  ],
  GOOGLE_GBP: [{ name: "gbp", fetchDay: gbp.fetchDay }],
  FACEBOOK_ADS: [{ name: "fb-ads", fetchDay: fbAds.fetchDay }],
  CALLRAIL: [{ name: "callrail", fetchDay: callrail.fetchDay }],
  GHL: [{ name: "ghl", fetchDay: ghl.fetchDay }],
};

/** One fetcher of a source for one day, on the source's resolved login. */
export async function fetchSourceDay(source: SourceRow, day: string, fetcher: string): Promise<FetchDayResult> {
  const f = FETCHERS[source.kind]?.find((x) => x.name === fetcher);
  if (!f) throw new Error(`no ${fetcher} fetcher for ${source.kind}`);
  const login = await resolveFetchLogin(source);
  return f.fetchDay(source, day, login);
}

export { loadSourceRow, resolveFetchLogin } from "./login";
export { loadInputsFor, tableLoads } from "./types";
export type { AgencyConnectionLogin, FetchDayResult, FetchLogin, QualityFlags, SourceRow } from "./types";
