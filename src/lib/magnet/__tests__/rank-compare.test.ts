import { buildRankCompareRows } from "../rank-compare";
import type { RankCompareFlatRow } from "../detailed-types";

function flat(overrides: Partial<RankCompareFlatRow> = {}): RankCompareFlatRow {
  return {
    query: "plumber mesa az",
    device: "DESKTOP",
    impressions: 100,
    impressionsPrior: 100,
    position: 5,
    positionPrior: 5,
    ...overrides,
  };
}

describe("buildRankCompareRows", () => {
  it("reports a POSITIVE delta when the keyword moved up (position got smaller)", () => {
    const rows = buildRankCompareRows([flat({ position: 4, positionPrior: 10 })]);
    expect(rows[0].desktop.delta).toBe(6);
  });

  it("reports a NEGATIVE delta when the keyword dropped", () => {
    const rows = buildRankCompareRows([flat({ position: 10, positionPrior: 4 })]);
    expect(rows[0].desktop.delta).toBe(-6);
  });

  it("returns a null delta for a new keyword (no prior position)", () => {
    const rows = buildRankCompareRows([
      flat({ position: 8, positionPrior: null, impressionsPrior: 0 }),
    ]);
    expect(rows[0].desktop.delta).toBeNull();
    expect(rows[0].desktop.positionPrior).toBeNull();
  });

  it("returns a null delta for a lost keyword (no current position)", () => {
    const rows = buildRankCompareRows([
      flat({ position: null, positionPrior: 8, impressions: 0 }),
    ]);
    expect(rows[0].desktop.delta).toBeNull();
    expect(rows[0].desktop.position).toBeNull();
  });

  it("pivots desktop and mobile rows for the same query into one row", () => {
    const rows = buildRankCompareRows([
      flat({ device: "DESKTOP", position: 3, positionPrior: 5 }),
      flat({ device: "MOBILE", position: 7, positionPrior: 6 }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].desktop.position).toBe(3);
    expect(rows[0].desktop.delta).toBe(2);
    expect(rows[0].mobile.position).toBe(7);
    expect(rows[0].mobile.delta).toBe(-1);
  });

  it("matches device values case-insensitively", () => {
    const rows = buildRankCompareRows([flat({ device: "mobile", position: 2 })]);
    expect(rows[0].mobile.position).toBe(2);
  });

  it("ignores tablet rows", () => {
    const rows = buildRankCompareRows([
      flat({ device: "DESKTOP", position: 3 }),
      flat({ device: "TABLET", position: 9 }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].desktop.position).toBe(3);
    expect(rows[0].mobile.position).toBeNull();
  });

  it("leaves the mobile cell empty when the query has no mobile row", () => {
    const rows = buildRankCompareRows([flat({ device: "DESKTOP" })]);
    expect(rows[0].mobile).toEqual({
      position: null,
      positionPrior: null,
      delta: null,
    });
  });

  it("excludes queries below the combined impressions floor", () => {
    const rows = buildRankCompareRows([
      flat({ query: "loud", impressions: 50, impressionsPrior: 0 }),
      flat({ query: "quiet", impressions: 4, impressionsPrior: 5 }),
    ]);
    expect(rows.map((r) => r.keyword)).toEqual(["loud"]);
  });

  it("sums current impressions across devices and sorts by them descending", () => {
    const rows = buildRankCompareRows([
      flat({ query: "small", device: "DESKTOP", impressions: 30 }),
      flat({ query: "big", device: "DESKTOP", impressions: 40 }),
      flat({ query: "big", device: "MOBILE", impressions: 60 }),
    ]);
    expect(rows.map((r) => r.keyword)).toEqual(["big", "small"]);
    expect(rows[0].impressions).toBe(100);
  });

  it("caps the result at 25 rows", () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      flat({ query: `kw-${i}`, impressions: i + 1 })
    );
    expect(buildRankCompareRows(many)).toHaveLength(25);
  });

  it("drops a query whose every cell is empty", () => {
    const rows = buildRankCompareRows([flat({ position: null, positionPrior: null })]);
    expect(rows).toEqual([]);
  });
});
