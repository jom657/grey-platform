/**
 * @jest-environment node
 */
// CallRail, Facebook Ads and HighLevel fetchers on the existing HTTP clients
// (callrailFetch, graphFetch, crmFetch) with the agency's / location's login.
jest.mock("@/lib/platform/outbound", () => ({ assertOutboundAllowed: jest.fn() }));
jest.mock("@/lib/crm/client", () => ({
  crmFetch: jest.fn((_loc: string, path: string) => fetch(`https://services.leadconnectorhq.com${path}`)),
}));
jest.mock("../login", () => ({ refreshFetchLogin: jest.fn(), markFetchLoginBroken: jest.fn() }));

import { crmFetch } from "@/lib/crm/client";
import { markFetchLoginBroken, refreshFetchLogin } from "../login";
import { fetchDay as callrailFetchDay } from "../callrail";
import { fetchDay as fbFetchDay } from "../fb-ads";
import { fetchDay as ghlFetchDay } from "../ghl";
import { rateLimiter } from "../rate-limit";
import { unitsToMicros, type AgencyConnectionLogin } from "../types";
import { fixture, mockFetch, source } from "./fixture";

const DAY = "2026-11-30";
const crLogin: AgencyConnectionLogin = { kind: "CALLRAIL", agencyId: "agency_a", apiKey: "cr-key", accountId: "ACC1", credentialKey: "CALLRAIL:conn1" };
const metaLogin: AgencyConnectionLogin = { kind: "META", agencyId: "agency_a", userToken: "meta-tok", credentialKey: "META:conn2" };
const ghlLogin: AgencyConnectionLogin = { kind: "GHL", locationId: "loc_fixture", credentialKey: "GHL:loc_fixture" };

beforeEach(() => {
  jest.clearAllMocks();
  rateLimiter.reset();
});

describe("callrail", () => {
  it("lists the company's calls of the day with the agency's key; totals count the full list", async () => {
    const calls = mockFetch([{ match: () => true, json: fixture("callrail-calls") }]);
    const res = await callrailFetchDay(source("CALLRAIL", "COM0000fixture"), DAY, crLogin);
    const url = new URL(calls[0].url);
    expect(url.pathname).toBe("/v3/a/ACC1/calls.json");
    expect(url.searchParams.get("company_id")).toBe("COM0000fixture");
    expect(url.searchParams.get("start_date")).toBe(DAY);
    expect(url.searchParams.get("end_date")).toBe(DAY);
    expect(calls[0].headers.Authorization).toBe('Token token="cr-key"');

    expect(res.table).toBe("callrail_call");
    expect(res.rows).toHaveLength(3);
    expect(res.rows[0]).toEqual({
      day: DAY,
      call_id: "CAL8154748ae6bd4e278a7cddd38a662f4f",
      started_at: "2026-11-30T14:03:22.000-05:00",
      duration_seconds: 184,
      answered: true,
      first_call: true,
      direction: "inbound",
      lead_source: "Website pool",
      tracking_number: "+15550108888",
      caller_name: "TEST CALLER ONE",
      caller_phone: "+15550100011",
      recording_url: expect.stringContaining("/recording.json"),
      transcript: null,
    });
    expect(res.totals).toEqual([{ day: DAY, calls: 3, answered_calls: 2, first_time_calls: 2, duration_seconds: 245 }]);
  });

  it("a 401 retries on a re-read connection, then marks it BROKEN", async () => {
    (refreshFetchLogin as jest.Mock).mockResolvedValue(crLogin);
    const err = new Error("broken");
    (markFetchLoginBroken as jest.Mock).mockResolvedValue(err);
    const calls = mockFetch([{ match: () => true, status: 401, text: "" }]);
    await expect(callrailFetchDay(source("CALLRAIL", "COM0000fixture"), DAY, crLogin)).rejects.toBe(err);
    expect(calls).toHaveLength(2);
    expect(markFetchLoginBroken).toHaveBeenCalledTimes(1);
  });
});

describe("facebook ads", () => {
  it("spend in currency units becomes micros (string arithmetic, no float)", () => {
    expect(unitsToMicros("123.456789")).toBe("123456789");
    expect(unitsToMicros("100.01")).toBe("100010000");
    expect(unitsToMicros("0.0000005")).toBe("1");
    expect(unitsToMicros("19999999.99")).toBe("19999999990000");
    expect(unitsToMicros("7")).toBe("7000000");
    expect(unitsToMicros(undefined)).toBe("0");
  });

  it("campaign rows and account totals for one day; reach only at the grain fetched", async () => {
    const calls = mockFetch([
      { match: (u) => new URL(u).searchParams.get("level") === "account", json: fixture("fb-account") },
      { match: (u) => new URL(u).searchParams.get("level") === "campaign", json: fixture("fb-campaigns") },
    ]);
    const res = await fbFetchDay(source("FACEBOOK_ADS", "act_555000111"), DAY, metaLogin);
    for (const c of calls) {
      const url = new URL(c.url);
      expect(url.pathname).toMatch(/\/act_555000111\/insights$/);
      expect(JSON.parse(url.searchParams.get("time_range")!)).toEqual({ since: DAY, until: DAY });
      expect(url.searchParams.get("access_token")).toBe("meta-tok");
    }
    expect(res.table).toBe("fb_campaign_day");
    expect(res.totals).toEqual([
      {
        day: DAY,
        cost_micros: "123456789",
        clicks: "87",
        impressions: "15432",
        leads: "6",
        conversions: "8",
        conversions_value: "300.5",
        reach_distinct: "9001",
      },
    ]);
    expect(res.rows.map((r) => [r.campaign_external_id, r.cost_micros, r.objective])).toEqual([
      ["120200000000000001", "23446789", "OUTCOME_TRAFFIC"],
      ["120200000000000002", "100010000", "OUTCOME_LEADS"],
    ]);
  });

  it("Meta's expired-token error (190) counts as a 401: refresh once, then BROKEN", async () => {
    (refreshFetchLogin as jest.Mock).mockResolvedValue(metaLogin);
    const err = new Error("broken");
    (markFetchLoginBroken as jest.Mock).mockResolvedValue(err);
    mockFetch([{ match: () => true, status: 400, json: { error: { code: 190, message: "Error validating access token" } } }]);
    await expect(fbFetchDay(source("FACEBOOK_ADS", "555"), DAY, metaLogin)).rejects.toBe(err);
    expect(refreshFetchLogin).toHaveBeenCalledTimes(1);
  });
});

describe("highlevel", () => {
  it("forms and calls of the day in the location's time zone, on the location's install", async () => {
    mockFetch([
      { match: (u) => u.includes("/forms/submissions"), json: fixture("ghl-forms") },
      { match: (u) => u.includes("/conversations/search"), json: fixture("ghl-conversations") },
      { match: (u) => u.includes("/messages"), json: fixture("ghl-messages") },
    ]);
    const res = await ghlFetchDay(source("GHL", "loc_fixture", { timeZone: "America/Chicago" }), DAY, ghlLogin);
    expect((crmFetch as jest.Mock).mock.calls.every(([loc]) => loc === "loc_fixture")).toBe(true);
    const formsUrl = new URL(`https://x${(crmFetch as jest.Mock).mock.calls[0][1]}`);
    expect(formsUrl.searchParams.get("startAt")).toBe("2026-11-30T06:00:00.000Z");
    expect(formsUrl.searchParams.get("endAt")).toBe("2026-12-01T06:00:00.000Z");

    expect(res.table).toBe("ghl_form");
    // 2026-12-01T04:30Z is still 30 Nov in Chicago.
    expect(res.rows.map((r) => r.submission_id)).toEqual(["sub_fixture_1", "sub_fixture_2"]);
    expect(res.rows[0]).toEqual({
      day: DAY,
      submission_id: "sub_fixture_1",
      submitted_at: "2026-11-30T15:20:00.000Z",
      form_name: "form_fixture_quote",
      lead_source: "Website quote form",
      contact_name: "Test Person",
      contact_email: "person@example.test",
      contact_phone: "+15550100021",
      fields: { service: "Drain cleaning", message: "Kitchen sink" },
    });
    expect(res.totals).toEqual([{ day: DAY, submissions: 2 }]);

    const calls = res.also![0];
    expect(calls.table).toBe("ghl_call");
    expect(calls.rows).toEqual([
      {
        day: DAY,
        call_id: "msg_fixture_1",
        started_at: "2026-11-30T16:00:00.000Z",
        duration_seconds: 95,
        answered: true,
        direction: "inbound",
        call_status: "completed",
        contact_name: "Caller Fixture",
        contact_phone: "+15550100031",
      },
    ]);
    expect(calls.totals).toEqual([{ day: DAY, calls: 1, answered_calls: 1, first_time_calls: 0, duration_seconds: 95 }]);
  });
});
