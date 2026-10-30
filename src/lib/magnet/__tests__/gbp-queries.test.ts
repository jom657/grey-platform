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
