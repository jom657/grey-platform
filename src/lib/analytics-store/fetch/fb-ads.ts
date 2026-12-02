// Facebook Ads fetcher (analytics store design §4.3, §4.5): Marketing API
// insights for the source's ad account, one day per request, through the
// existing Graph client (src/lib/meta/graph.ts: appsecret_proof, timeout,
// MetaError) on the agency's own Meta login (AgencyConnection META).
//
// - campaign rows: `level=campaign`; totals: `level=account` (the account's own
//   day totals, which is also where the day's reach comes from: reach is a
//   distinct count, stored only at the grain fetched).
// - spend comes in the account currency as a decimal string and is stored in
//   micros (string arithmetic, no float).
// - leads = the `lead` action (Meta's all-channel lead count); conversions = the
//   sum of the CONVERSION_ACTIONS counts; conversions_value = their values.
import { graphFetch } from "@/lib/meta/graph";
import type { FactRow, TotalsRow } from "../load";
import { FetchSession } from "./session";
import { assertDay, dec4, int64, isGoogleLogin, num, unitsToMicros, type FetchDayResult, type FetchLogin, type SourceRow } from "./types";

export const LEAD_ACTION = "lead";
/** Action types counted as conversions (Meta's standard result events for local-service advertisers). */
export const CONVERSION_ACTIONS = ["lead", "purchase", "complete_registration", "contact", "schedule", "submit_application"];

const FIELDS = ["spend", "clicks", "impressions", "reach", "actions", "action_values"];
const PAGE_LIMIT = 500;
const MAX_PAGES = 20;

interface ActionStat {
  action_type?: string;
  value?: string;
}

export interface FbInsight {
  campaign_id?: string;
  campaign_name?: string;
  objective?: string;
  spend?: string;
  clicks?: string;
  impressions?: string;
  reach?: string;
  actions?: ActionStat[];
  action_values?: ActionStat[];
  date_start?: string;
  date_stop?: string;
}

interface InsightsPage {
  data?: FbInsight[];
  paging?: { cursors?: { after?: string }; next?: string };
}

export function insightsParams(day: string, level: "campaign" | "account", after?: string): Record<string, string> {
  const fields = level === "campaign" ? ["campaign_id", "campaign_name", "objective", ...FIELDS] : FIELDS;
  return {
    level,
    fields: fields.join(","),
    time_range: JSON.stringify({ since: day, until: day }),
    time_increment: "1",
    limit: String(PAGE_LIMIT),
    ...(after ? { after } : {}),
  };
}

const action = (list: ActionStat[] | undefined, type: string) => num(list?.find((a) => a.action_type === type)?.value);
const actionSum = (list: ActionStat[] | undefined) =>
  (list ?? []).filter((a) => a.action_type && CONVERSION_ACTIONS.includes(a.action_type)).reduce((s, a) => s + num(a.value), 0);

export function measures(i: FbInsight | undefined): Record<string, string> {
  return {
    cost_micros: unitsToMicros(i?.spend),
    clicks: int64(i?.clicks),
    impressions: int64(i?.impressions),
    leads: int64(action(i?.actions, LEAD_ACTION)),
    conversions: dec4(actionSum(i?.actions)),
    conversions_value: dec4(actionSum(i?.action_values)),
    reach_distinct: int64(i?.reach),
  };
}

export function parseCampaigns(data: FbInsight[], day: string): FactRow[] {
  const seen = new Set<string>();
  const rows: FactRow[] = [];
  for (const i of data) {
    if (!i.campaign_id || seen.has(i.campaign_id)) continue;
    if (i.date_start && i.date_start !== day) continue;
    seen.add(i.campaign_id);
    rows.push({
      day,
      campaign_external_id: i.campaign_id,
      campaign_name: i.campaign_name?.trim() || i.campaign_id,
      objective: i.objective ?? null,
      ...measures(i),
    });
  }
  return rows.sort((a, b) => ((a.campaign_external_id as string) < (b.campaign_external_id as string) ? -1 : 1));
}

export function parseTotals(data: FbInsight[], day: string): TotalsRow {
  return { day, ...measures(data.find((i) => !i.date_start || i.date_start === day)) };
}

export async function fetchDay(source: SourceRow, day: string, login: FetchLogin): Promise<FetchDayResult> {
  assertDay(day);
  if (source.kind !== "FACEBOOK_ADS") throw new Error(`fb-ads fetcher got a ${source.kind} source`);
  const session = new FetchSession(source, login);
  const path = `/act_${source.externalId.replace(/\D/g, "")}/insights`;

  const pages = async (level: "campaign" | "account"): Promise<FbInsight[]> => {
    const out: FbInsight[] = [];
    let after: string | undefined;
    for (let p = 0; p < MAX_PAGES; p++) {
      const page = await session.call("meta", (l) => {
        if (isGoogleLogin(l) || l.kind !== "META") throw new Error("a Facebook Ads source needs the agency's Meta login");
        return graphFetch<InsightsPage>(path, { token: l.userToken, params: insightsParams(day, level, after) });
      });
      out.push(...(page.data ?? []));
      after = page.paging?.next ? page.paging.cursors?.after : undefined;
      if (!after) break;
    }
    return out;
  };

  const account = await pages("account");
  const campaigns = await pages("campaign");
  return {
    table: "fb_campaign_day",
    rows: parseCampaigns(campaigns, day),
    totals: [parseTotals(account, day)],
    flags: {},
  };
}
