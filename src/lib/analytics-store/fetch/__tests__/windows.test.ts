/**
 * @jest-environment node
 */
// Phase C review C-1 / I-7: range-capable sources fetch a whole window with one
// request per query (not one per day), every day of the window gets a totals
// row (explicit zeros for a quiet day), and a response missing a field the
// fetcher relies on fails loudly ("unexpected response shape") instead of
// loading zeros. Per-day sources (GSC, GA4, HighLevel) are merged by perDay.
jest.mock("@/lib/platform/client-login", () => ({
  accessTokenOf: (l: { auth: { credentials: { access_token: string } } }) => l.auth.credentials.access_token,
}));
jest.mock("@/lib/lsa/login", () => ({ lsaLoginFor: jest.fn(), forgetLsaLogin: jest.fn() }));
jest.mock("@/lib/platform/outbound", () => ({ assertOutboundAllowed: jest.fn() }));
jest.mock("@/lib/crm/client", () => ({
  crmFetch: jest.fn((_loc: string, path: string) => fetch(`https://services.leadconnectorhq.com${path}`)),
}));
jest.mock("../login", () => ({ refreshFetchLogin: jest.fn(), markFetchLoginBroken: jest.fn() }));

import { resetAdsQuotaPause } from "@/lib/lsa/ads-api";
import { campaignQuery, fetchWindow as adsWindow, totalsQuery } from "../ads";
import { costQuery, fetchWindow as lsaWindow, leadsQuery } from "../lsa";
import { fetchWindow as fbWindow } from "../fb-ads";
import { fetchWindow as gbpWindow, metricsUrl } from "../gbp";
import { fetchWindow as callrailWindow } from "../callrail";
import { fetchDay as ghlFetchDay } from "../ghl";
import { perDay } from "../index";
import { rateLimiter } from "../rate-limit";
import { UnexpectedShapeError, loadInputsForWindow, type AgencyConnectionLogin, type FetchDayResult } from "../types";
import { fixture, googleLogin, mockFetch, source } from "./fixture";

const FROM = "2026-11-28";
const TO = "2026-11-30";
const CID = "1234567890";
const q = (b: unknown) => String((b as { query?: string }).query ?? "");
const adsLogin = () => googleLogin("ads-tok", "AGENCY:ag1", { kind: "AGENCY", developerToken: "dev-tok", managerCustomerId: "111-222-3333" });
const crLogin: AgencyConnectionLogin = { kind: "CALLRAIL", agencyId: "agency_a", apiKey: "cr-key", accountId: "ACC1", credentialKey: "CALLRAIL:conn1" };
const metaLogin: AgencyConnectionLogin = { kind: "META", agencyId: "agency_a", userToken: "meta-tok", credentialKey: "META:conn2" };
const ghlLogin: AgencyConnectionLogin = { kind: "GHL", locationId: "loc_fixture", credentialKey: "GHL:loc_fixture" };

beforeEach(() => {
  rateLimiter.reset();
  resetAdsQuotaPause();
});

describe("Google Ads: one query per window", () => {
  it("a 3-day window is 2 requests (customer totals + campaigns) with segments.date BETWEEN", async () => {
    const calls = mockFetch([
      {
        match: (_u, b) => q(b).includes("FROM customer"),
        json: {
          results: [
            { segments: { date: "2026-11-28" }, metrics: { costMicros: "1000000", clicks: "3" } },
            { segments: { date: "2026-11-30" }, metrics: { costMicros: "2500000", clicks: "5" } },
          ],
        },
      },
      {
        match: (_u, b) => q(b).includes("FROM campaign"),
        json: {
          results: [
            { campaign: { id: "11", name: "Brand" }, segments: { date: "2026-11-28" }, metrics: { costMicros: "1000000", clicks: "3" } },
            { campaign: { id: "11", name: "Brand" }, segments: { date: "2026-11-30" }, metrics: { costMicros: "2500000", clicks: "5" } },
          ],
        },
      },
    ]);
    const res = await adsWindow(source("GOOGLE_ADS", CID), FROM, TO, adsLogin());
    expect(calls).toHaveLength(2);
    expect(q(calls[0].body)).toContain(`segments.date BETWEEN '${FROM}' AND '${TO}'`);
    expect(totalsQuery(FROM, TO)).toContain("BETWEEN");
    expect(campaignQuery(FROM)).toContain(`segments.date = '${FROM}'`);
    expect(res.rows.map((r) => [r.day, r.campaign_external_id, r.cost_micros])).toEqual([
      ["2026-11-28", "11", "1000000"],
      ["2026-11-30", "11", "2500000"],
    ]);
    // One totals row per day; the quiet day is explicit zeros.
    expect(res.totals.map((t) => [t.day, t.cost_micros, t.clicks])).toEqual([
      ["2026-11-28", "1000000", "3"],
      ["2026-11-29", "0", "0"],
      ["2026-11-30", "2500000", "5"],
    ]);
  });

  it("a campaign row without segments.date in a multi-day window is an unexpected shape", async () => {
    mockFetch([
      { match: (_u, b) => q(b).includes("FROM customer"), json: { results: [] } },
      { match: (_u, b) => q(b).includes("FROM campaign"), json: { results: [{ campaign: { id: "11" }, metrics: {} }] } },
    ]);
    await expect(adsWindow(source("GOOGLE_ADS", CID), FROM, TO, adsLogin())).rejects.toBeInstanceOf(UnexpectedShapeError);
  });
});

describe("LSA: one leads query and one cost query per window", () => {
  it("groups leads, messages and cost by the lead's local day", async () => {
    const calls = mockFetch([
      {
        match: (_u, b) => q(b).includes("FROM local_services_lead\n"),
        json: {
          results: [
            {
              localServicesLead: {
                resourceName: `customers/${CID}/localServicesLeads/L1`,
                id: "L1",
                leadType: "PHONE_CALL",
                leadStatus: "NEW",
                creationDateTime: "2026-11-28 09:15:00",
                leadCharged: true,
              },
            },
            {
              localServicesLead: {
                resourceName: `customers/${CID}/localServicesLeads/L2`,
                id: "L2",
                leadType: "MESSAGE",
                leadStatus: "NEW",
                creationDateTime: "2026-11-30 17:00:00",
                leadCharged: false,
              },
            },
          ],
        },
      },
      { match: (_u, b) => q(b).includes("local_services_lead_conversation"), json: { results: [] } },
      {
        match: (_u, b) => q(b).includes("LOCAL_SERVICES"),
        json: { results: [{ segments: { date: "2026-11-30" }, metrics: { costMicros: "7000000" } }] },
      },
    ]);
    const res = await lsaWindow(source("GOOGLE_ADS", CID, { timeZone: "America/New_York" }), FROM, TO, adsLogin());
    expect(calls).toHaveLength(3);
    expect(leadsQuery(FROM, TO)).toContain(`>= '${FROM} 00:00:00'`);
    expect(leadsQuery(FROM, TO)).toContain(`< '2026-12-01 00:00:00'`);
    expect(costQuery(FROM, TO)).toContain(`BETWEEN '${FROM}' AND '${TO}'`);
    expect(res.rows.map((r) => [r.day, r.lead_id])).toEqual([
      ["2026-11-28", "L1"],
      ["2026-11-30", "L2"],
    ]);
    expect(res.totals.map((t) => [t.day, t.leads, t.charged_leads, t.cost_micros])).toEqual([
      ["2026-11-28", 1, 1, "0"],
      ["2026-11-29", 0, 0, "0"],
      ["2026-11-30", 1, 0, "7000000"],
    ]);
  });
});

describe("Facebook Ads: one insights pull per level per window", () => {
  it("asks for the whole range with time_increment=1 and keys rows by date_start", async () => {
    const calls = mockFetch([
      {
        match: (u) => u.includes("level=account"),
        json: { data: [{ date_start: "2026-11-29", spend: "1.50", clicks: "2", impressions: "40", reach: "30" }] },
      },
      {
        match: (u) => u.includes("level=campaign"),
        json: { data: [{ date_start: "2026-11-29", campaign_id: "c1", campaign_name: "Leads", spend: "1.50", clicks: "2" }] },
      },
    ]);
    const res = await fbWindow(source("FACEBOOK_ADS", "555"), FROM, TO, metaLogin);
    expect(calls).toHaveLength(2);
    expect(JSON.parse(new URL(calls[0].url).searchParams.get("time_range")!)).toEqual({ since: FROM, until: TO });
    expect(res.rows.map((r) => [r.day, r.campaign_external_id])).toEqual([["2026-11-29", "c1"]]);
    expect(res.totals.map((t) => [t.day, t.cost_micros])).toEqual([
      ["2026-11-28", "0"],
      ["2026-11-29", "1500000"],
      ["2026-11-30", "0"],
    ]);
  });

  it("a page without `data` is an unexpected shape", async () => {
    mockFetch([{ match: () => true, json: { paging: {} } }]);
    await expect(fbWindow(source("FACEBOOK_ADS", "555"), FROM, TO, metaLogin)).rejects.toBeInstanceOf(UnexpectedShapeError);
  });
});

describe("GBP: one request per window", () => {
  it("uses dailyRange from..to and splits the series by date", async () => {
    const calls = mockFetch([
      {
        match: () => true,
        json: {
          multiDailyMetricTimeSeries: [
            {
              dailyMetricTimeSeries: [
                {
                  dailyMetric: "CALL_CLICKS",
                  timeSeries: {
                    datedValues: [
                      { date: { year: 2026, month: 11, day: 28 }, value: "2" },
                      { date: { year: 2026, month: 11, day: 29 } },
                      { date: { year: 2026, month: 11, day: 30 }, value: "5" },
                    ],
                  },
                },
              ],
            },
          ],
        },
      },
    ]);
    const res = await gbpWindow(source("GOOGLE_GBP", "987"), FROM, TO, googleLogin("t"));
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(metricsUrl("987", FROM, TO));
    expect(new URL(calls[0].url).searchParams.get("dailyRange.end_date.day")).toBe("30");
    expect(res.totals.map((t) => [t.day, t.call_clicks])).toEqual([
      ["2026-11-28", 2],
      ["2026-11-29", 0],
      ["2026-11-30", 5],
    ]);
    expect(res.rows.filter((r) => r.metric === "CALL_CLICKS").map((r) => [r.day, r.value])).toEqual([
      ["2026-11-28", 2],
      ["2026-11-29", 0],
      ["2026-11-30", 5],
    ]);
  });

  it("a response without multiDailyMetricTimeSeries is an unexpected shape", async () => {
    mockFetch([{ match: () => true, json: {} }]);
    await expect(gbpWindow(source("GOOGLE_GBP", "987"), FROM, TO, googleLogin("t"))).rejects.toBeInstanceOf(UnexpectedShapeError);
  });
});

describe("CallRail: one listing per window", () => {
  const call = (id: string, start: string, extra: Record<string, unknown> = {}) => ({
    id,
    company_id: "COM1",
    answered: true,
    duration: 60,
    first_call: false,
    start_time: start,
    ...extra,
  });

  it("lists start_date..end_date once and groups calls by their local date", async () => {
    const calls = mockFetch([
      {
        match: () => true,
        json: { total_pages: 1, calls: [call("a", "2026-11-28T10:00:00.000-05:00"), call("b", "2026-11-30T23:30:00.000-05:00", { first_call: true })] },
      },
    ]);
    const res = await callrailWindow(source("CALLRAIL", "COM1"), FROM, TO, crLogin);
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0].url, "https://api.callrail.com");
    expect([url.searchParams.get("start_date"), url.searchParams.get("end_date")]).toEqual([FROM, TO]);
    expect(res.totals.map((t) => [t.day, t.calls, t.first_time_calls])).toEqual([
      ["2026-11-28", 1, 0],
      ["2026-11-29", 0, 0],
      ["2026-11-30", 1, 1],
    ]);
  });

  it.each(["first_call", "duration", "answered"])("a call without `%s` is an unexpected shape, not a zero", async (field) => {
    const c: Record<string, unknown> = call("a", "2026-11-28T10:00:00.000-05:00");
    delete c[field];
    mockFetch([{ match: () => true, json: { total_pages: 1, calls: [c] } }]);
    await expect(callrailWindow(source("CALLRAIL", "COM1"), FROM, TO, crLogin)).rejects.toThrow(/unexpected response shape.*CallRail/);
  });
});

describe("HighLevel: shape", () => {
  it("a call message with no duration in either known place is an unexpected shape", async () => {
    mockFetch([
      { match: (u) => u.includes("/forms/submissions"), json: { submissions: [], meta: { nextPage: null } } },
      { match: (u) => u.includes("/conversations/search"), json: { conversations: [{ id: "conv1" }] } },
      {
        match: (u) => u.includes("/conversations/conv1/messages"),
        json: { messages: { messages: [{ id: "m1", messageType: "TYPE_CALL", dateAdded: "2026-11-30T16:00:00.000Z" }] } },
      },
    ]);
    await expect(ghlFetchDay(source("GHL", "loc_fixture"), "2026-11-30", ghlLogin)).rejects.toBeInstanceOf(UnexpectedShapeError);
  });

  it("the recorded fixture (duration under meta.call or callDuration) still loads", async () => {
    mockFetch([
      { match: (u) => u.includes("/forms/submissions"), json: fixture("ghl-forms") },
      { match: (u) => u.includes("/conversations/search"), json: fixture("ghl-conversations") },
      { match: (u) => u.includes("/messages"), json: fixture("ghl-messages") },
    ]);
    const res = await ghlFetchDay(source("GHL", "loc_fixture"), "2026-11-30", ghlLogin);
    expect(res.also?.[0].rows.length).toBeGreaterThan(0);
  });
});

describe("perDay and window load inputs", () => {
  const day = (d: string, n: number): FetchDayResult => ({
    table: "ga_channel_day",
    rows: [{ day: d, channel_name: "Organic Search", sessions: n }],
    totals: [{ day: d, sessions: n }],
    flags: { sampled: d === "2026-11-29" },
    also: [{ table: "ga_event_day", rows: [], totals: [{ day: d, sessions: n }] }],
  });

  it("merges per-day results into one result per table covering the window", async () => {
    const fetchDay = jest.fn(async (_s, d: string) => day(d, d === "2026-11-29" ? 2 : 1));
    const res = await perDay(fetchDay)(source("GOOGLE_GA", "1"), FROM, TO, googleLogin("t"));
    expect(fetchDay.mock.calls.map((c) => c[1])).toEqual([FROM, "2026-11-29", TO]);
    expect(res.totals.map((t) => t.day)).toEqual([FROM, "2026-11-29", TO]);
    expect(res.also?.[0].totals).toHaveLength(3);
    const inputs = loadInputsForWindow(41, FROM, TO, res);
    expect(inputs.map((i) => [i.table, i.from, i.to, i.totals.length])).toEqual([
      ["ga_channel_day", FROM, TO, 3],
      ["ga_event_day", FROM, TO, 3],
    ]);
    expect(inputs[0].dayFlags?.["2026-11-29"]).toEqual({ sampled: true });
    expect(inputs[0].dayFlags?.[FROM]).toEqual({ sampled: false });
  });
});

describe("LSA: leads the API returns without an id or creation time", () => {
  it("are counted and logged, not silently dropped", async () => {
    mockFetch([
      {
        match: (_u, b) => q(b).includes("FROM local_services_lead\n"),
        json: {
          results: [
            { localServicesLead: { resourceName: `customers/${CID}/localServicesLeads/L1`, id: "L1", creationDateTime: "2026-11-30 09:00:00" } },
            { localServicesLead: { resourceName: `customers/${CID}/localServicesLeads/X`, creationDateTime: "2026-11-30 10:00:00" } },
            { localServicesLead: { id: "L3" } },
          ],
        },
      },
      { match: (_u, b) => q(b).includes("local_services_lead_conversation"), json: { results: [] } },
      { match: (_u, b) => q(b).includes("LOCAL_SERVICES"), json: { results: [] } },
    ]);
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const res = await lsaWindow(source("GOOGLE_ADS", CID, { timeZone: "UTC" }), TO, TO, adsLogin());
    expect(res.rows.map((r) => r.lead_id)).toEqual(["L1"]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/lsa: 2 lead\(s\) without an id or creation time/));
    warn.mockRestore();
  });
});
