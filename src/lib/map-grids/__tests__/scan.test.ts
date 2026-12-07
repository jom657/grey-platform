import { scanGrid, ScanError, type ScanGrid } from "../scan";
import type { MapsItem } from "../types";

const grid: ScanGrid = {
  centerLat: 40, centerLng: -75, gridSize: 3, radiusMiles: 2,
  keywords: ["a", "b"], placeId: "me", cid: null, businessName: "Me",
};
const items: MapsItem[] = [
  { type: "maps_search", rank_group: 1, place_id: "other", title: "Other" },
  { type: "maps_search", rank_group: 2, place_id: "me", title: "Me" },
];

describe("scanGrid", () => {
  it("runs size² × keywords calls, bounded to 8 in flight", async () => {
    let inflight = 0, max = 0, n = 0;
    const fake = async () => {
      n++; inflight++; max = Math.max(max, inflight);
      await new Promise((r) => setTimeout(r, 2));
      inflight--;
      return items;
    };
    const r = await scanGrid(grid, fake);
    expect(n).toBe(18);
    expect(r.calls).toBe(18);
    expect(r.points).toHaveLength(9);
    expect(r.keywords).toHaveLength(2);
    expect(r.keywords[0].ranks).toHaveLength(9);
    expect(r.keywords[0].ranks.every((x) => x === 2)).toBe(true);
    expect(r.competitors[0]).toMatchObject({ placeId: "other" });
    expect(max).toBeLessThanOrEqual(8);
    expect(max).toBeGreaterThan(1);
  });

  it("retries a failed call once and counts both attempts", async () => {
    let n = 0;
    const fake = async () => { n++; if (n === 3) throw new Error("boom"); return items; };
    const r = await scanGrid(grid, fake);
    expect(r.calls).toBe(19);
  });

  it("rejects with ScanError counting every attempt when a call fails twice", async () => {
    const fake = jest.fn(async (kw: string, lat: number, lng: number) => {
      void kw; void lat; void lng;
      throw new Error("down");
    });
    const err = await scanGrid(grid, fake).catch((e) => e);
    expect(err).toBeInstanceOf(ScanError);
    expect(err.calls).toBe(fake.mock.calls.length);
    expect(err.calls).toBeGreaterThanOrEqual(2);
  });
});
