jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn(), isMagnetConfigured: () => true }));

import { magnetQuery } from "@/lib/magnet/db";
import { groupCtrRows, pickDecayPages, fetchDecayPages, fetchPageMetrics } from "@/lib/seo-autopilot/gsc";

const mq = magnetQuery as jest.Mock;
beforeEach(() => mq.mockReset());

const row = (page: string, query: string, impressions: number, clicks: number, position: number) => ({
  page,
  query,
  impressions,
  clicks,
  position,
});

describe("groupCtrRows", () => {
  test("merges URL variants of one page and ranks pages by click upside", () => {
    const pages = groupCtrRows([
      row("https://acme.com/a/", "q1", 1000, 10, 3),
      row("http://www.acme.com/a", "q2", 500, 5, 4),
      row("https://acme.com/b", "q3", 300, 3, 2),
    ]);
    expect(pages.map((p) => p.pageUrl)).toEqual(["https://acme.com/a", "https://acme.com/b"]);
    expect(pages[0].queries).toHaveLength(2);
    expect(pages[0].topQuery).toBe("q1");
    // q1: 1000 × (0.10 − 0.01) = 90; q2: 500 × (0.07 − 0.01) = 30
    expect(pages[0].clickUpside).toBe(120);
  });
  test("drops rows that aren't outliers, rank past 10, or are under the impressions floor", () => {
    const pages = groupCtrRows([
      row("https://acme.com/ok", "fine", 1000, 120, 3), // 12% CTR at pos 3 → not an outlier
      row("https://acme.com/deep", "deep", 1000, 0, 14),
      row("https://acme.com/small", "small", 50, 0, 2),
    ]);
    expect(pages).toEqual([]);
  });
});

describe("pickDecayPages", () => {
  test("keeps ≥ 20% drops over the 50-click floor, biggest loss first", () => {
    const out = pickDecayPages(
      [
        { page: "https://a.com/x", clicksNow: 70, clicksPrior: 100 },
        { page: "https://a.com/y", clicksNow: 85, clicksPrior: 100 },
        { page: "https://a.com/z", clicksNow: 10, clicksPrior: 40 },
        { page: "https://a.com/w", clicksNow: 100, clicksPrior: 300 },
      ],
      false
    );
    expect(out.map((p) => p.pageUrl)).toEqual(["https://a.com/w", "https://a.com/x"]);
    expect(out[1].dropPct).toBeCloseTo(0.3);
    expect(out[0].noYearAgoData).toBe(false);
  });
  test("merges URL variants before applying the threshold", () => {
    const out = pickDecayPages(
      [
        { page: "https://a.com/x", clicksNow: 20, clicksPrior: 40 },
        { page: "http://www.a.com/x/", clicksNow: 10, clicksPrior: 30 },
      ],
      true
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ clicksNow: 30, clicksPrior: 70, noYearAgoData: true });
  });
});

describe("fetchDecayPages", () => {
  test("uses year-over-year windows with ≥ 15 months of data", async () => {
    const now = new Date("2026-10-27T00:00:00Z");
    mq.mockResolvedValueOnce([{ first: "2024-01-01" }]) // history
      .mockResolvedValueOnce([{ page: "https://a.com/x", clicks_now: 50, clicks_prior: 100 }])
      .mockResolvedValueOnce([]); // lost queries
    const out = await fetchDecayPages(7, now);
    expect(out[0].noYearAgoData).toBe(false);
    const params = mq.mock.calls[1][1];
    expect(params[3]).toBe("2025-07-27"); // prior start = a year before the current start
  });
  test("falls back to the previous 3 months with less history", async () => {
    const now = new Date("2026-10-27T00:00:00Z");
    mq.mockResolvedValueOnce([{ first: "2026-01-01" }])
      .mockResolvedValueOnce([{ page: "https://a.com/x", clicks_now: 50, clicks_prior: 100 }])
      .mockResolvedValueOnce([]);
    const out = await fetchDecayPages(7, now);
    expect(out[0].noYearAgoData).toBe(true);
    expect(mq.mock.calls[1][1][3]).toBe("2026-04-27");
  });
  test("no GSC rows → empty", async () => {
    mq.mockResolvedValueOnce([{ first: null }]);
    expect(await fetchDecayPages(7)).toEqual([]);
  });
});

describe("fetchPageMetrics", () => {
  test("sums only rows whose URL normalizes to the page", async () => {
    mq.mockResolvedValueOnce([
      { page: "https://acme.com/a/", clicks: 10, impressions: 100, position_x_impr: 300 },
      { page: "http://www.acme.com/a", clicks: 5, impressions: 100, position_x_impr: 500 },
      { page: "https://acme.com/a-other", clicks: 99, impressions: 999, position_x_impr: 999 },
    ]);
    const m = await fetchPageMetrics(7, "https://acme.com/a", new Date("2026-01-01"), new Date("2026-01-29"));
    expect(m).toEqual({ clicks: 15, impressions: 200, ctr: 0.075, position: 4 });
  });
});
