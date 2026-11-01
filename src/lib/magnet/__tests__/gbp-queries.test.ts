jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn() }));

import {
  alignGbpWindow,
  findStaleLocations,
  gbpLocationIdsOf,
} from "../gbp-queries";
import type { WindowRange } from "../types";

const win7: WindowRange = {
  currentStart: "2026-10-24",
  currentEnd: "2026-10-31",
  priorStart: "2026-10-17",
  priorEnd: "2026-10-24",
  days: 7,
} as WindowRange;

describe("gbpLocationIdsOf", () => {
  it("normalizes and dedupes", () => {
    expect(
      gbpLocationIdsOf({ gbp_location_ids: "accounts/1/locations/9, 9 ,locations/7" })
    ).toEqual(["9", "7"]);
    expect(gbpLocationIdsOf({ gbp_location_ids: null })).toEqual([]);
  });
});

describe("findStaleLocations", () => {
  it("flags locations more than 7 days behind the max", () => {
    const m = new Map([
      ["a", "2026-10-27"],
      ["b", "2026-10-19"],
      ["c", "2026-10-20"],
    ]);
    expect(findStaleLocations(m)).toEqual(new Set(["b"]));
  });
  it("uses referenceDate when given", () => {
    expect(findStaleLocations(new Map([["a", "2026-10-10"]]), "2026-10-27")).toEqual(
      new Set(["a"])
    );
  });
});

describe("alignGbpWindow", () => {
  it("shifts the window to end at the latest data day", () => {
    const r = alignGbpWindow(win7, new Map([["a", "2026-10-27"]]), new Set());
    expect(r.win.currentEnd).toBe("2026-10-28");
    expect(r.win.currentStart).toBe("2026-10-21");
    expect(r.win.priorEnd).toBe("2026-10-21");
    expect(r.win.priorStart).toBe("2026-10-14");
    expect(r.dataThrough).toBe("2026-10-27");
  });
  it("leaves the window when data is after currentEnd", () => {
    const r = alignGbpWindow(win7, new Map([["a", "2026-11-05"]]), new Set());
    expect(r.win).toEqual(win7);
  });
  it("handles an empty map", () => {
    const r = alignGbpWindow(win7, new Map(), new Set());
    expect(r.dataThrough).toBeNull();
    expect(r.win).toEqual(win7);
  });
});

describe("gbpSection (mocked db)", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { magnetQuery } = require("@/lib/magnet/db") as { magnetQuery: jest.Mock };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { gbpSection } = require("../gbp-queries");
  const latest: Record<string, string> = {
    shared: "2026-10-27",
    solo: "2026-10-27",
    old: "2026-10-10",
  };
  const totalsRow = (id: string) => ({
    location_id: id, dm: 1, ds: 2, mm: 3, ms: 4, calls: 5, web: 6, dirs: 7, convs: 8, books: 9,
  });

  beforeEach(() => {
    magnetQuery.mockReset();
    magnetQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
      const ids = (params[0] as string[] | undefined) ?? [];
      if (sql.includes("max(date), 'YYYY-MM-DD') AS latest") && sql.includes("GROUP BY location_id")) {
        return ids.filter((i) => latest[i]).map((i) => ({ location_id: i, latest: latest[i] }));
      }
      if (sql.includes("AS latest FROM gbp_daily_metrics")) return [{ latest: "2026-10-27" }];
      if (sql.includes("GROUP BY location_id")) {
        return params[1] === "2026-10-21" ? ids.filter((i) => latest[i]).map(totalsRow) : [];
      }
      return [];
    });
  });

  const client = (id: number, locs: string) =>
    ({ id, business_name: `C${id}`, client_name: null, gbp_location_ids: locs }) as never;

  it("client with ids but no rows has no data", async () => {
    const r = await gbpSection([client(1, "nodata")], win7);
    expect(r.connected).toBe(true);
    expect(r.hasData).toBe(false);
    expect(r.dataThrough).toBeNull();
    expect(r.byClient[0].hasData).toBe(false);
  });

  it("excludes stale locations from the summary and lists them", async () => {
    const r = await gbpSection([client(1, "solo,old")], win7);
    expect(r.stale).toEqual([{ locationId: "old", businessName: "C1", lastDate: "2026-10-10" }]);
    expect(r.summary.current.views).toBe(10);
  });

  it("counts a shared location once in summary and once per client", async () => {
    const r = await gbpSection([client(1, "shared"), client(2, "shared")], win7);
    expect(r.summary.current.views).toBe(10);
    expect(r.byClient.map((b: { current: { views: number } }) => b.current.views)).toEqual([10, 10]);
    expect(r.byClient.every((b: { hasData: boolean }) => b.hasData)).toBe(true);
  });
});

describe("gbpPortfolioTotals (mocked db)", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { magnetQuery } = require("@/lib/magnet/db") as { magnetQuery: jest.Mock };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { gbpPortfolioTotals } = require("../gbp-queries");
  const latest: Record<string, string> = { solo: "2026-10-27", old: "2026-10-10" };
  const row = (id: string) => ({
    location_id: id, dm: 1, ds: 2, mm: 3, ms: 4, calls: 5, web: 6, dirs: 7, convs: 8, books: 9,
  });
  const client = (locs: string | null) =>
    ({ id: 1, business_name: "C", client_name: null, gbp_location_ids: locs }) as never;

  beforeEach(() => {
    magnetQuery.mockReset();
    magnetQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
      const ids = (params[0] as string[] | undefined) ?? [];
      if (sql.includes("max(date), 'YYYY-MM-DD') AS latest") && sql.includes("GROUP BY location_id")) {
        return ids.filter((i) => latest[i]).map((i) => ({ location_id: i, latest: latest[i] }));
      }
      if (sql.includes("AS latest FROM gbp_daily_metrics")) return [{ latest: "2026-10-27" }];
      if (sql.includes("GROUP BY location_id")) {
        return params[1] === "2026-10-21" ? ids.filter((i) => latest[i]).map(row) : [];
      }
      return [];
    });
  });

  it("no ids: hasData false, no queries", async () => {
    const r = await gbpPortfolioTotals([client(null)], win7);
    expect(r.hasData).toBe(false);
    expect(magnetQuery).not.toHaveBeenCalled();
  });

  it("ids but no rows: hasData false", async () => {
    const r = await gbpPortfolioTotals([client("nodata")], win7);
    expect(r.hasData).toBe(false);
    expect(r.current.calls).toBe(0);
  });

  it("excludes stale locations from totals", async () => {
    const r = await gbpPortfolioTotals([client("solo,old")], win7);
    expect(r.hasData).toBe(true);
    expect(r.current.calls).toBe(5);
    expect(r.current.websiteClicks).toBe(6);
    expect(r.current.directions).toBe(7);
  });

  it("only stale locations: hasData false", async () => {
    const r = await gbpPortfolioTotals([client("old")], win7);
    expect(r.hasData).toBe(false);
  });
});
