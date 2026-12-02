// Google Ads fetcher (analytics store design §4.3, §4.5, §5): campaign × day
// rows from `campaign`, and the account's own day totals from `customer` (all
// campaign types, removed campaigns included), never the sum of the rows.
// cost_micros stays an int64 digit string (bigint), conversions a decimal string
// (numeric(18,4)); nothing goes through a float on the way to the database.
import type { FactRow, TotalsRow } from "../load";
import { adsSearch } from "./ads-http";
import { FetchSession } from "./session";
import { assertDay, dec4, int64, type FetchDayResult, type FetchLogin, type SourceRow } from "./types";

const METRICS = [
  "metrics.cost_micros",
  "metrics.clicks",
  "metrics.impressions",
  "metrics.interactions",
  "metrics.conversions",
  "metrics.conversions_value",
  "metrics.phone_calls",
];

export function campaignQuery(day: string): string {
  return [
    "SELECT campaign.id, campaign.name, campaign.advertising_channel_type, segments.date,",
    `  ${METRICS.join(", ")}`,
    "FROM campaign",
    `WHERE segments.date = '${day}'`,
  ].join("\n");
}

export function totalsQuery(day: string): string {
  return [`SELECT segments.date, ${METRICS.join(", ")}`, "FROM customer", `WHERE segments.date = '${day}'`].join("\n");
}

export interface AdsMetrics {
  costMicros?: string | number;
  clicks?: string | number;
  impressions?: string | number;
  interactions?: string | number;
  conversions?: number | string;
  conversionsValue?: number | string;
  phoneCalls?: string | number;
}

export function measures(m: AdsMetrics | undefined): Record<string, string> {
  return {
    cost_micros: int64(m?.costMicros),
    clicks: int64(m?.clicks),
    impressions: int64(m?.impressions),
    interactions: int64(m?.interactions),
    conversions: dec4(m?.conversions),
    conversions_value: dec4(m?.conversionsValue),
    phone_calls: int64(m?.phoneCalls),
  };
}

type CampaignResult = {
  campaign?: { id?: string | number; name?: string; advertisingChannelType?: string };
  metrics?: AdsMetrics;
};

export function parseCampaignRows(results: unknown[], day: string): FactRow[] {
  const rows: FactRow[] = [];
  const seen = new Set<string>();
  for (const raw of results as CampaignResult[]) {
    const id = raw.campaign?.id;
    if (id == null || id === "") continue;
    const externalId = String(id);
    if (seen.has(externalId)) continue;
    seen.add(externalId);
    rows.push({
      day,
      campaign_external_id: externalId,
      campaign_name: raw.campaign?.name?.trim() || externalId,
      campaign_type: raw.campaign?.advertisingChannelType ?? null,
      ...measures(raw.metrics),
    });
  }
  return rows.sort((a, b) => cmp(a.campaign_external_id as string, b.campaign_external_id as string));
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function parseTotals(results: unknown[], day: string): TotalsRow {
  // One row for the day (none when the account had no activity: explicit zeros).
  const m = (results[0] as { metrics?: AdsMetrics } | undefined)?.metrics;
  return { day, ...measures(m) };
}

export async function fetchDay(source: SourceRow, day: string, login: FetchLogin): Promise<FetchDayResult> {
  assertDay(day);
  if (source.kind !== "GOOGLE_ADS") throw new Error(`ads fetcher got a ${source.kind} source`);
  const session = new FetchSession(source, login);
  const totals = await adsSearch(session, source.externalId, totalsQuery(day));
  const campaigns = await adsSearch(session, source.externalId, campaignQuery(day));
  return {
    table: "ads_campaign_day",
    rows: parseCampaignRows(campaigns, day),
    totals: [parseTotals(totals, day)],
    flags: {},
  };
}
