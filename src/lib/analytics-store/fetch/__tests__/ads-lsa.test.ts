/**
 * @jest-environment node
 */
// Google Ads and LSA fetchers on one GOOGLE_ADS source: GAQL through the shared
// Ads search (developer token, manager header, quota pause), cost_micros as a
// lossless int64 string (bigint), conversions as a decimal string (numeric),
// account totals from `customer`, LSA leads and messages on the lead's day.
jest.mock("@/lib/platform/client-login", () => ({
  accessTokenOf: (l: { auth: { credentials: { access_token: string } } }) => l.auth.credentials.access_token,
}));
jest.mock("@/lib/lsa/login", () => ({ lsaLoginFor: jest.fn(), forgetLsaLogin: jest.fn() }));
jest.mock("../login", () => ({ refreshFetchLogin: jest.fn(), markFetchLoginBroken: jest.fn() }));

import { AdsQuotaPausedError, resetAdsQuotaPause } from "@/lib/lsa/ads-api";
import { fetchDay as adsFetchDay, campaignQuery, totalsQuery } from "../ads";
import { fetchDay as lsaFetchDay, leadsQuery } from "../lsa";
import { rateLimiter } from "../rate-limit";
import { fixture, googleLogin, mockFetch, source } from "./fixture";

const DAY = "2026-11-30";
const CID = "1234567890";
const q = (b: unknown) => String((b as { query?: string }).query ?? "");
const login = () => googleLogin("ads-tok", "AGENCY:ag1", { kind: "AGENCY", developerToken: "dev-tok", managerCustomerId: "111-222-3333" });

beforeEach(() => {
  rateLimiter.reset();
  resetAdsQuotaPause();
});

describe("ads", () => {
  it("queries one day, campaign rows and customer totals, with the developer token and manager header", async () => {
    const calls = mockFetch([
      { match: (_u, b) => q(b).includes("FROM customer"), json: fixture("ads-customer") },
      { match: (_u, b) => q(b).includes("FROM campaign"), json: fixture("ads-campaigns") },
    ]);
    const res = await adsFetchDay(source("GOOGLE_ADS", CID), DAY, login());
    expect(calls.map((c) => q(c.body))).toEqual([totalsQuery(DAY), campaignQuery(DAY)]);
    expect(totalsQuery(DAY)).toContain(`segments.date = '${DAY}'`);
    for (const c of calls) {
      expect(c.url).toBe(`https://googleads.googleapis.com/v25/customers/${CID}/googleAds:search`);
      expect(c.headers["developer-token"]).toBe("dev-tok");
      expect(c.headers["login-customer-id"]).toBe("1112223333");
      expect(c.headers.Authorization).toBe("Bearer ads-tok");
    }
    expect(res.table).toBe("ads_campaign_day");
  });

  it("cost_micros is an int64 string (bigint, beyond 2^31 kept exactly), conversions a numeric(18,4) string", async () => {
    mockFetch([
      { match: (_u, b) => q(b).includes("FROM customer"), json: fixture("ads-customer") },
      { match: () => true, json: fixture("ads-campaigns") },
    ]);
    const res = await adsFetchDay(source("GOOGLE_ADS", CID), DAY, login());
    expect(res.totals).toEqual([
      {
        day: DAY,
        cost_micros: "98765432101",
        clicks: "251",
        impressions: "9876",
        interactions: "263",
        conversions: "14.3333",
        conversions_value: "1520.5",
        phone_calls: "9",
      },
    ]);
    expect(res.rows).toEqual([
      expect.objectContaining({ campaign_external_id: "111", campaign_name: "LSA", campaign_type: "LOCAL_SERVICES", cost_micros: "8765432101", conversions: "0.8333" }),
      expect.objectContaining({ campaign_external_id: "222", campaign_name: "Search - Plumbing", cost_micros: "90000000000", conversions: "13.5" }),
    ]);
    for (const r of res.rows) {
      expect(typeof r.cost_micros).toBe("string");
      expect(r.cost_micros).toMatch(/^\d+$/);
    }
  });

  it("the customer totals query leaves out phone_calls (Google refuses it there); the day total is the campaigns' sum", async () => {
    expect(totalsQuery(DAY)).not.toContain("phone_calls");
    expect(campaignQuery(DAY)).toContain("metrics.phone_calls");
    const customer = { results: [{ segments: { date: DAY }, metrics: { costMicros: "5", clicks: "1" } }] };
    mockFetch([
      { match: (_u, b) => q(b).includes("FROM customer"), json: customer },
      { match: () => true, json: fixture("ads-campaigns") },
    ]);
    const res = await adsFetchDay(source("GOOGLE_ADS", CID), DAY, login());
    expect(res.totals[0]).toMatchObject({ cost_micros: "5", clicks: "1", phone_calls: "9" });
  });

  it("a day with no activity gives explicit zero totals", async () => {
    mockFetch([{ match: () => true, json: { results: [] } }]);
    const res = await adsFetchDay(source("GOOGLE_ADS", CID), DAY, login());
    expect(res.rows).toEqual([]);
    expect(res.totals[0]).toEqual({ day: DAY, cost_micros: "0", clicks: "0", impressions: "0", interactions: "0", conversions: "0", conversions_value: "0", phone_calls: "0" });
  });

  it("a quota 429 pauses Ads calls (shared with the LSA ticks) and isn't retried", async () => {
    const calls = mockFetch([
      { match: () => true, status: 429, text: '{"error":{"details":[{"quotaErrorDetails":{"rateScope":"DEVELOPER","retryDelay":"120s"}}]}}' },
    ]);
    await expect(adsFetchDay(source("GOOGLE_ADS", CID), DAY, login())).rejects.toBeInstanceOf(AdsQuotaPausedError);
    expect(calls).toHaveLength(1);
    await expect(adsFetchDay(source("GOOGLE_ADS", CID), DAY, login())).rejects.toBeInstanceOf(AdsQuotaPausedError);
    expect(calls).toHaveLength(1);
  });
});

describe("lsa", () => {
  it("leads of the day in the account's time zone, their messages in one query, totals and cost", async () => {
    const calls = mockFetch([
      { match: (_u, b) => q(b).includes("FROM local_services_lead_conversation"), json: fixture("lsa-conversations") },
      { match: (_u, b) => q(b).includes("FROM local_services_lead"), json: fixture("lsa-leads") },
      { match: (_u, b) => q(b).includes("LOCAL_SERVICES"), json: fixture("lsa-cost") },
    ]);
    const res = await lsaFetchDay(source("GOOGLE_ADS", CID, { timeZone: "America/Chicago" }), DAY, login());
    expect(leadsQuery(DAY)).toContain(`>= '${DAY} 00:00:00'`);
    expect(leadsQuery(DAY)).toContain(`< '2026-12-01 00:00:00'`);
    expect(calls.filter((c) => q(c.body).includes("local_services_lead_conversation.lead IN"))).toHaveLength(1);

    expect(res.table).toBe("lsa_lead");
    expect(res.rows).toEqual([
      {
        day: DAY,
        lead_id: "5001",
        created_at: "2026-11-30T15:15:02.000Z",
        lead_type: "MESSAGE",
        lead_status: "NEW",
        category: "xcat:service_area_business_plumber",
        service: "drain_cleaning",
        charged: true,
        consumer_name: "Test Consumer",
        consumer_phone: "+15550100001",
        consumer_email: "consumer@example.test",
      },
      expect.objectContaining({ lead_id: "5002", created_at: "2026-12-01T05:40:00.000Z", charged: false, lead_type: "PHONE_CALL" }),
    ]);
    expect(res.totals).toEqual([{ day: DAY, leads: 2, charged_leads: 1, phone_leads: 1, message_leads: 1, cost_micros: "45000000" }]);
    const msgs = res.also![0];
    expect(msgs.table).toBe("lsa_lead_message");
    expect(msgs.totals).toEqual([]);
    expect(msgs.rows).toEqual([
      expect.objectContaining({ day: DAY, lead_id: "5001", message_id: "7001", direction: "CONSUMER", attachment_urls: ["https://example.test/photo1.jpg"] }),
      expect.objectContaining({ lead_id: "5001", message_id: "7002", direction: "ADVERTISER", attachment_urls: [] }),
    ]);
  });

  it("asks the account's time zone when the source has none", async () => {
    const calls = mockFetch([
      { match: (_u, b) => q(b).includes("customer.time_zone"), json: { results: [{ customer: { timeZone: "America/New_York" } }] } },
      { match: () => true, json: { results: [] } },
    ]);
    const res = await lsaFetchDay(source("GOOGLE_ADS", CID), DAY, login());
    expect(q(calls[0].body)).toContain("customer.time_zone");
    expect(res.totals[0]).toEqual({ day: DAY, leads: 0, charged_leads: 0, phone_leads: 0, message_leads: 0, cost_micros: "0" });
  });
});
