import { gridPoints } from "../geometry";
import { estimateScanCostUsd } from "../constants";

const r7 = (n: number) => Math.round(n * 1e7) / 1e7;

describe("gridPoints", () => {
  const pts = gridPoints(40, -75, 3, 1);
  it("builds a 3x3 grid centred on the point", () => {
    expect(pts).toHaveLength(9);
    expect(pts[4]).toEqual([40, -75]);
  });
  it("steps north/south by miles per degree of latitude", () => {
    expect(pts[1][0]).toBe(r7(40 + 1 / 69));
    expect(pts[1][1]).toBe(-75);
  });
  it("steps west/east by miles per degree of longitude at that latitude", () => {
    expect(pts[3][1]).toBe(r7(-75 - 1 / (69 * Math.cos((40 * Math.PI) / 180))));
    expect(pts[3][0]).toBe(40);
  });
  it("starts at the north-west corner", () => {
    expect(pts[0][0]).toBeGreaterThan(40);
    expect(pts[0][1]).toBeLessThan(-75);
    expect(pts[8][0]).toBeLessThan(40);
    expect(pts[8][1]).toBeGreaterThan(-75);
  });
  it("makes 49 points for 7x7 with the centre at index 24", () => {
    const p = gridPoints(40, -75, 7, 3);
    expect(p).toHaveLength(49);
    expect(p[24]).toEqual([40, -75]);
  });
});

describe("estimateScanCostUsd", () => {
  it("is size² x keywords x 0.002", () => {
    expect(estimateScanCostUsd(7, 3)).toBe(0.294);
  });
});
