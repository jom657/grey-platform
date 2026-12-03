/**
 * @jest-environment node
 */
// GBP performance fetcher: one location, one day, every registry metric as a
// row (0 when Google omits it) and the day totals grouped for gbp_day.
jest.mock("@/lib/platform/client-login", () => ({
  accessTokenOf: (l: { auth: { credentials: { access_token: string } } }) => l.auth.credentials.access_token,
}));
jest.mock("../login", () => ({ refreshFetchLogin: jest.fn(), markFetchLoginBroken: jest.fn() }));

import { GBP_METRICS, fetchDay, metricsUrl } from "../gbp";
import { rateLimiter } from "../rate-limit";
import { fixture, googleLogin, mockFetch, source } from "./fixture";

const DAY = "2026-11-30";

beforeEach(() => rateLimiter.reset());

it("asks one day of every metric for the bare location id", async () => {
  const calls = mockFetch([{ match: () => true, json: fixture("gbp-metrics") }]);
  await fetchDay(source("GOOGLE_GBP", "1234567890123456789"), DAY, googleLogin("tok"));
  expect(calls).toHaveLength(1);
  const url = new URL(calls[0].url);
  expect(url.pathname).toBe("/v1/locations/1234567890123456789:fetchMultiDailyMetricsTimeSeries");
  expect(url.searchParams.getAll("dailyMetrics")).toEqual([...GBP_METRICS]);
  expect(url.searchParams.get("dailyRange.start_date.year")).toBe("2026");
  expect(url.searchParams.get("dailyRange.start_date.month")).toBe("11");
  expect(url.searchParams.get("dailyRange.end_date.day")).toBe("30");
  expect(calls[0].url).toBe(metricsUrl("1234567890123456789", DAY));
});

it("rows per metric (missing values are 0) and grouped totals", async () => {
  mockFetch([{ match: () => true, json: fixture("gbp-metrics") }]);
  const res = await fetchDay(source("GOOGLE_GBP", "1"), DAY, googleLogin("tok"));
  expect(res.table).toBe("gbp_metric_day");
  expect(res.rows).toHaveLength(GBP_METRICS.length);
  expect(res.rows.find((r) => r.metric === "BUSINESS_IMPRESSIONS_MOBILE_SEARCH")).toEqual({
    day: DAY,
    metric: "BUSINESS_IMPRESSIONS_MOBILE_SEARCH",
    value: 210,
  });
  expect(res.rows.find((r) => r.metric === "BUSINESS_CONVERSATIONS")!.value).toBe(0);
  expect(res.totals).toEqual([
    {
      day: DAY,
      impressions_maps: 151,
      impressions_search: 264,
      call_clicks: 4,
      website_clicks: 9,
      direction_requests: 6,
      conversations: 0,
      bookings: 0,
    },
  ]);
});
