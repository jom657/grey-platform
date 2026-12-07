import { BAND_CELL, rankBand, rankLabel, snapshotChange } from "../bands";

describe("rankBand", () => {
  it.each([
    [1, "top3"],
    [3, "top3"],
    [4, "top10"],
    [10, "top10"],
    [11, "top20"],
    [20, "top20"],
    [null, "none"],
  ] as const)("%s → %s", (rank, band) => {
    expect(rankBand(rank)).toBe(band);
  });
});

describe("rankLabel", () => {
  it("shows the rank, or 20+ when not in the top 20", () => {
    expect(rankLabel(4)).toBe("4");
    expect(rankLabel(null)).toBe("20+");
  });
});

describe("snapshotChange", () => {
  it("is null without a Before", () => {
    expect(snapshotChange({ avgRank: 5, top3: 10 }, null)).toBeNull();
  });
  it("lower rank is better: older − latest, top-3 latest − older", () => {
    expect(snapshotChange({ avgRank: 4.2, top3: 20 }, { avgRank: 9.5, top3: 6 })).toEqual({ avgRank: 5.3, top3: 14 });
  });
});

describe("BAND_CELL", () => {
  it("uses solid fills with a fixed text colour, so numbers read the same in light and dark", () => {
    for (const cls of Object.values(BAND_CELL)) {
      expect(cls).toMatch(/^bg-[a-z]+-\d{3} text-(white|[a-z]+-950)$/);
      expect(cls).not.toMatch(/\/\d+|dark:/);
    }
  });
});
