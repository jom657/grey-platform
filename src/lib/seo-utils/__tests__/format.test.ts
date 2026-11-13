import { formatGridChange } from "@/lib/seo-utils/format";

it("shows rank and top-3 change together, better = up", () => {
  expect(formatGridChange({ avgRank: 0.8, top3: 5 })).toEqual({ rank: "▲ 0.8", top3: "+5 in top 3", tone: "good" });
});

it("worse rank reads down and red", () => {
  expect(formatGridChange({ avgRank: -1.2, top3: -3 })).toEqual({ rank: "▼ 1.2", top3: "-3 in top 3", tone: "bad" });
});

it("a flat rank takes its tone from the top-3 change", () => {
  expect(formatGridChange({ avgRank: 0, top3: 4 })).toEqual({ rank: "same", top3: "+4 in top 3", tone: "good" });
  expect(formatGridChange({ avgRank: 0.02, top3: 0 })).toEqual({ rank: "same", top3: "±0 in top 3", tone: "flat" });
});
