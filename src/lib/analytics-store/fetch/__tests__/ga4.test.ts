/**
 * @jest-environment node
 */
// GA4 fetcher: no-dimension totals shared by the five GA tables, top-N detail,
// users as *_distinct, quality flags, and returnPropertyQuota on every report.
jest.mock("@/lib/platform/client-login", () => ({
  accessTokenOf: (l: { auth: { credentials: { access_token: string } } }) => l.auth.credentials.access_token,
}));
jest.mock("../login", () => ({ refreshFetchLogin: jest.fn(), markFetchLoginBroken: jest.fn() }));

import { FACT_TABLES } from "../../load-tables";
import { GA4_DETAIL, fetchDay, runReportUrl } from "../ga4";
import { Ga4QuotaExhaustedError, rateLimiter } from "../rate-limit";
import { loadInputsFor } from "../types";
import { fixture, googleLogin, mockFetch, source } from "./fixture";

const DAY = "2026-11-30";
type Body = { dimensions?: { name: string }[] };
const dim = (b: unknown) => (b as Body).dimensions?.[0]?.name;

function routes() {
  return [
    { match: (_u: string, b: unknown) => !dim(b), json: fixture("ga4-totals") },
    { match: (_u: string, b: unknown) => dim(b) === "sessionDefaultChannelGroup", json: fixture("ga4-channel") },
    { match: (_u: string, b: unknown) => dim(b) === "eventName", json: fixture("ga4-event") },
    { match: () => true, json: fixture("ga4-empty") },
  ];
}

beforeEach(() => rateLimiter.reset());

it("asks for one day on the source's property, with returnPropertyQuota on every report", async () => {
  const calls = mockFetch(routes());
  await fetchDay(source("GOOGLE_GA", "345678901"), DAY, googleLogin("tok"));
  expect(calls).toHaveLength(1 + GA4_DETAIL.length);
  for (const c of calls) {
    expect(c.url).toBe(runReportUrl("345678901"));
    expect(c.url).toBe("https://analyticsdata.googleapis.com/v1beta/properties/345678901:runReport");
    const b = c.body as { dateRanges: unknown; returnPropertyQuota: boolean };
    expect(b.dateRanges).toEqual([{ startDate: DAY, endDate: DAY }]);
    expect(b.returnPropertyQuota).toBe(true);
  }
  expect(calls[0].body).not.toHaveProperty("dimensions");
});

it("totals come from the no-dimension report, users stored as *_distinct; all five tables share them", async () => {
  mockFetch(routes());
  const res = await fetchDay(source("GOOGLE_GA", "345678901"), DAY, googleLogin("tok"));
  expect(res.totals).toEqual([
    {
      day: DAY,
      sessions: 523,
      engaged_sessions: 301,
      key_events: 17,
      screen_page_views: 1480,
      total_users_distinct: 410,
      new_users_distinct: 322,
      active_users_distinct: 398,
      sampled: false,
      thresholded: true,
    },
  ]);
  const loads = loadInputsFor(77, DAY, res);
  expect(loads.map((l) => l.table)).toEqual(["ga_channel_day", "ga_source_medium_day", "ga_country_day", "ga_page_title_day", "ga_event_day"]);
  for (const l of loads) expect(l.totals).toBe(res.totals);
});

it("detail rows carry exactly their table's columns", async () => {
  mockFetch(routes());
  const res = await fetchDay(source("GOOGLE_GA", "345678901"), DAY, googleLogin("tok"));
  expect(res.rows[0]).toEqual({
    day: DAY,
    channel_name: "Organic Search",
    sessions: 310,
    engaged_sessions: 190,
    key_events: 11,
    total_users_distinct: 250,
    new_users_distinct: 201,
    active_users_distinct: 244,
  });
  for (const t of [{ table: res.table, rows: res.rows }, ...(res.also ?? [])]) {
    const spec = FACT_TABLES[t.table as keyof typeof FACT_TABLES];
    const allowed = new Set(["day", ...spec.columns.map((c) => c.name), ...spec.dims.map((d) => ("input" in d ? d.input : ""))]);
    for (const r of t.rows) for (const k of Object.keys(r)) expect(allowed.has(k)).toBe(true);
  }
  const events = res.also!.find((t) => t.table === "ga_event_day")!.rows;
  expect(events.map((r) => r.event_name)).toEqual(["page_view", "session_start", "(other)", "generate_lead"]);
});

it("flags: sampled from samplingMetadatas, thresholded, and the (other) row", async () => {
  mockFetch(routes());
  const res = await fetchDay(source("GOOGLE_GA", "345678901"), DAY, googleLogin("tok"));
  expect(res.flags).toEqual({ sampled: true, thresholded: true, otherRow: true });
});

it("a property whose quota is nearly spent is not called again", async () => {
  const low = { ...fixture<Record<string, unknown>>("ga4-totals"), propertyQuota: { tokensPerHour: { remaining: 3 } } };
  const calls = mockFetch([{ match: () => true, json: low }]);
  await expect(fetchDay(source("GOOGLE_GA", "999"), DAY, googleLogin("tok"))).rejects.toBeInstanceOf(Ga4QuotaExhaustedError);
  expect(calls).toHaveLength(1);
});

describe("GA4 response shape", () => {
  it("an answer that isn't a runReport answer is an unexpected shape", async () => {
    mockFetch([{ match: () => true, json: {} }]);
    await expect(fetchDay(source("GOOGLE_GA", "123"), "2026-11-30", googleLogin("t"))).rejects.toThrow(/unexpected response shape.*metricHeaders/);
  });

  it("a day with no visits (a runReport answer with no headers and no rows) loads as zeros", async () => {
    // What GA sends for a day with nothing recorded: no metricHeaders, no rows, no rowCount.
    const empty = { kind: "analyticsData#runReport", metadata: { currencyCode: "USD", timeZone: "America/New_York" } };
    mockFetch([{ match: () => true, json: empty }]);
    const res = await fetchDay(source("GOOGLE_GA", "123"), "2026-11-30", googleLogin("t"));
    expect(res.totals[0]).toMatchObject({ day: "2026-11-30", sessions: 0, total_users_distinct: 0 });
    expect(res.rows).toEqual([]);
    expect(res.also?.every((l) => l.rows.length === 0)).toBe(true);
  });

  it("no headers but a row count above zero is an unexpected shape, never a zero day", async () => {
    mockFetch([{ match: () => true, json: { kind: "analyticsData#runReport", rowCount: 4 } }]);
    await expect(fetchDay(source("GOOGLE_GA", "123"), "2026-11-30", googleLogin("t"))).rejects.toThrow(/unexpected response shape/);
  });

  it("no headers but rows is an unexpected shape", async () => {
    mockFetch([{ match: () => true, json: { kind: "analyticsData#runReport", rows: [{ metricValues: [{ value: "5" }] }] } }]);
    await expect(fetchDay(source("GOOGLE_GA", "123"), "2026-11-30", googleLogin("t"))).rejects.toThrow(/unexpected response shape/);
  });

  it("rowCount > 0 with no rows is an unexpected shape", async () => {
    const totals = fixture<Record<string, unknown>>("ga4-totals");
    mockFetch([{ match: () => true, json: { ...totals, rows: undefined, rowCount: 3 } }]);
    await expect(fetchDay(source("GOOGLE_GA", "123"), "2026-11-30", googleLogin("t"))).rejects.toThrow(/unexpected response shape/);
  });

  it("a legitimately empty report (metricHeaders, rowCount 0, no rows) loads as zeros", async () => {
    mockFetch([{ match: () => true, json: fixture("ga4-empty") }]);
    const res = await fetchDay(source("GOOGLE_GA", "123"), "2026-11-30", googleLogin("t"));
    expect(res.totals[0].sessions).toBe(0);
  });
});
