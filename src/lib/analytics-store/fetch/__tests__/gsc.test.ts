/**
 * @jest-environment node
 */
// Search Console fetcher (analytics store design §5): pinned parameters, one day
// per request, deterministic top-250 cap, totals from the date-only request,
// position stored as position × impressions, one source per property.
jest.mock("@/lib/platform/client-login", () => ({
  accessTokenOf: (l: { auth: { credentials: { access_token: string } } }) => l.auth.credentials.access_token,
}));
jest.mock("../login", () => ({
  refreshFetchLogin: jest.fn(),
  markFetchLoginBroken: jest.fn(),
}));

import { rateLimiter } from "../rate-limit";
import { GSC_TOP_N, capGscRows, fetchDay, gscRequests, queryUrl, type GscRow } from "../gsc";
import { fixture, googleLogin, mockFetch, source } from "./fixture";

const DAY = "2026-11-30";
const SITE = "https://example-plumbing.test/";

const isTotals = (_u: string, b: unknown) => !(b as { dimensions?: unknown }).dimensions;
const isDetail = (_u: string, b: unknown) => !!(b as { dimensions?: unknown }).dimensions;

beforeEach(() => rateLimiter.reset());

describe("request parameters", () => {
  it("pins web search and final data, one day, rowLimit 1000 on detail, no dimensions on totals", () => {
    const { totals, detail } = gscRequests(DAY);
    expect(totals).toEqual({ startDate: DAY, endDate: DAY, type: "web", dataState: "final" });
    expect(detail).toEqual({
      startDate: DAY,
      endDate: DAY,
      type: "web",
      dataState: "final",
      dimensions: ["query", "page"],
      rowLimit: 1000,
      startRow: 0,
    });
  });

  it("encodes the site exactly as Google lists it (URL prefix and domain properties)", () => {
    expect(queryUrl("https://example.test/")).toBe(
      "https://www.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fexample.test%2F/searchAnalytics/query",
    );
    expect(queryUrl("sc-domain:example.test")).toBe(
      "https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.test/searchAnalytics/query",
    );
  });
});

describe("deterministic cap", () => {
  function many(n: number): GscRow[] {
    const rows: GscRow[] = [];
    for (let i = 0; i < n; i++) {
      // Lots of ties on clicks and impressions, so only the text order separates them.
      rows.push({ keys: [`q${String(i % 37).padStart(2, "0")}`, `https://x.test/p${i}`], clicks: i % 5, impressions: 100 + (i % 3), position: 5 });
    }
    return rows;
  }

  it("keeps 250 rows ordered clicks desc, impressions desc, query, page", () => {
    const out = capGscRows(many(1000), DAY);
    expect(out).toHaveLength(GSC_TOP_N);
    for (let i = 1; i < out.length; i++) {
      const a = out[i - 1];
      const b = out[i];
      const before =
        (a.clicks as number) > (b.clicks as number) ||
        (a.clicks === b.clicks && (a.impressions as number) > (b.impressions as number)) ||
        (a.clicks === b.clicks && a.impressions === b.impressions && (a.query_text as string) < (b.query_text as string)) ||
        (a.clicks === b.clicks &&
          a.impressions === b.impressions &&
          a.query_text === b.query_text &&
          (a.page_url as string) < (b.page_url as string));
      expect(before).toBe(true);
    }
    // All 200 four-click rows, then the best 50 of the three-click rows.
    expect(out.filter((r) => r.clicks === 4)).toHaveLength(200);
    expect(out[out.length - 1].clicks).toBe(3);
  });

  it("is identical whatever order the API returns the rows in", () => {
    const rows = many(1000);
    const shuffled = [...rows].reverse();
    const mixed = rows.filter((_, i) => i % 2).concat(rows.filter((_, i) => i % 2 === 0));
    const a = capGscRows(rows, DAY);
    expect(capGscRows(shuffled, DAY)).toEqual(a);
    expect(capGscRows(mixed, DAY)).toEqual(a);
  });

  it("breaks click and impression ties by query text, then page text", () => {
    const out = capGscRows(fixture<{ rows: GscRow[] }>("gsc-detail").rows, DAY);
    expect(out.map((r) => r.query_text)).toEqual([
      "emergency plumber", // 40 clicks, 1200 impressions
      "plumber near me", // 40 clicks, 900 impressions
      "water heater repair",
      "a drain cleaning", // 0 clicks, 50 impressions: text order
      "b drain cleaning",
    ]);
  });
});

describe("fetchDay", () => {
  it("returns detail and totals from two requests; totals are the date-only request, not the detail sum", async () => {
    const calls = mockFetch([
      { match: isTotals, json: fixture("gsc-totals") },
      { match: isDetail, json: fixture("gsc-detail") },
    ]);
    const res = await fetchDay(source("GOOGLE_GSC", SITE), DAY, googleLogin("tok-a"));

    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.method).toBe("POST");
      expect(c.url).toBe(queryUrl(SITE));
      expect(c.headers.Authorization).toBe("Bearer tok-a");
    }
    expect(calls.map((c) => c.body)).toEqual([gscRequests(DAY).totals, gscRequests(DAY).detail]);

    expect(res.table).toBe("gsc_query_page_day");
    expect(res.totals).toEqual([{ day: DAY, clicks: 412, impressions: 18350, position_x_impr: 11.82 * 18350 }]);
    const detailClicks = res.rows.reduce((a, r) => a + (r.clicks as number), 0);
    expect(detailClicks).toBe(92);
    expect(res.totals[0].clicks).not.toBe(detailClicks);
    expect(res.flags).toEqual({ dataFinal: true });
  });

  it("stores position as position × impressions", async () => {
    mockFetch([
      { match: isTotals, json: fixture("gsc-totals") },
      { match: isDetail, json: fixture("gsc-detail") },
    ]);
    const res = await fetchDay(source("GOOGLE_GSC", SITE), DAY, googleLogin("t"));
    const r = res.rows.find((x) => x.query_text === "emergency plumber")!;
    expect(r).toEqual({
      day: DAY,
      query_text: "emergency plumber",
      page_url: "https://example-plumbing.test/emergency/",
      clicks: 40,
      impressions: 1200,
      position_x_impr: 4.5 * 1200,
    });
    expect(r).not.toHaveProperty("position");
  });

  it("an empty day (Google answers with responseAggregationType and no rows) gives explicit zero totals and no rows", async () => {
    mockFetch([{ match: () => true, json: { responseAggregationType: "byProperty" } }]);
    const res = await fetchDay(source("GOOGLE_GSC", SITE), DAY, googleLogin("t"));
    expect(res.rows).toEqual([]);
    expect(res.totals).toEqual([{ day: DAY, clicks: 0, impressions: 0, position_x_impr: 0 }]);
  });

  it("a response with neither rows nor responseAggregationType is an unexpected shape, not a zero day", async () => {
    mockFetch([{ match: () => true, json: {} }]);
    await expect(fetchDay(source("GOOGLE_GSC", SITE), DAY, googleLogin("t"))).rejects.toThrow(/unexpected response shape/);
  });

  it("two GSC properties of one client are two sources, each fetched on its own site", async () => {
    const SITE2 = "sc-domain:example-plumbing.test";
    const calls = mockFetch([
      { match: (u, b) => u === queryUrl(SITE) && isTotals(u, b), json: { rows: [{ clicks: 10, impressions: 100, position: 2 }] } },
      { match: (u, b) => u === queryUrl(SITE2) && isTotals(u, b), json: { rows: [{ clicks: 30, impressions: 600, position: 7 }] } },
      { match: isDetail, json: { rows: [] } },
    ]);
    const a = await fetchDay(source("GOOGLE_GSC", SITE, { sourceId: 201 }), DAY, googleLogin("t"));
    const b = await fetchDay(source("GOOGLE_GSC", SITE2, { sourceId: 202 }), DAY, googleLogin("t"));
    expect(a.totals[0].clicks).toBe(10);
    expect(b.totals[0].clicks).toBe(30);
    expect(new Set(calls.map((c) => c.url))).toEqual(new Set([queryUrl(SITE), queryUrl(SITE2)]));
  });

  it("refuses a source of another kind", async () => {
    await expect(fetchDay(source("GOOGLE_GA", "123"), DAY, googleLogin("t"))).rejects.toThrow(/GOOGLE_GA/);
  });
});
