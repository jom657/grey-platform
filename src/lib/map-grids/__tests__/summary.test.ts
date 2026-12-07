import { findRank, summariseKeyword, topCompetitors, shareOfLocalVoice } from "../summary";
import type { GridTarget, MapsItem } from "../types";

const it_ = (o: Partial<MapsItem> & { rank_group: number }): MapsItem => ({ type: "maps_search", ...o });
const target = (o: Partial<GridTarget> = {}): GridTarget => ({ placeId: "P1", cid: null, businessName: "Acme Plumbing", ...o });

describe("findRank", () => {
  it("place_id match wins over a different item with the same title", () => {
    const items = [it_({ rank_group: 1, place_id: "OTHER", title: "Acme Plumbing" }), it_({ rank_group: 4, place_id: "P1", title: "Acme" })];
    expect(findRank(items, target())).toBe(4);
  });
  it("uses cid when placeId is null", () => {
    const items = [it_({ rank_group: 2, cid: "other", title: "Acme Plumbing" }), it_({ rank_group: 5, cid: "C1" })];
    expect(findRank(items, target({ placeId: null, cid: "C1" }))).toBe(5);
  });
  it("matches the title (case/punctuation-insensitive) only when both ids are null", () => {
    const items = [it_({ rank_group: 3, title: "ACME  Plumbing!" })];
    expect(findRank(items, target({ placeId: null }))).toBe(3);
    expect(findRank(items, target({ placeId: "P9" }))).toBeNull();
    expect(findRank(items, target({ placeId: null, cid: "C9" }))).toBeNull();
  });
  it("ignores items that are not maps_search and returns null when absent", () => {
    expect(findRank([{ type: "paid", rank_group: 1, place_id: "P1" }], target())).toBeNull();
    expect(findRank([it_({ rank_group: 1, place_id: "X" })], target())).toBeNull();
  });
});

describe("summariseKeyword", () => {
  it("counts missing as 21", () => {
    expect(summariseKeyword("k", [1, 2, null, 12])).toMatchObject({ avgRank: 9, top3: 2, top10: 2, found: 3 });
  });
  it("handles all missing", () => {
    expect(summariseKeyword("k", Array(49).fill(null))).toMatchObject({ avgRank: 21, top3: 0, top10: 0, found: 0 });
  });
});

describe("topCompetitors", () => {
  const rival = (rank: number) => it_({ rank_group: rank, place_id: "R", title: "Rival", rating: { value: 4.5, votes_count: 80 } });
  it("counts only top-3 points ahead of the client, treats null as behind", () => {
    const results = [
      { items: [rival(1), it_({ rank_group: 2, place_id: "P1" })], clientRank: 2 }, // ahead
      { items: [rival(3), it_({ rank_group: 1, place_id: "P1" })], clientRank: 1 }, // behind
      { items: [rival(2)], clientRank: null }, // client absent
      { items: [rival(8)], clientRank: null }, // not top 3
    ];
    const out = topCompetitors(results, target());
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ placeId: "R", title: "Rival", rating: 4.5, reviews: 80, beatsInTop3: 2, avgRank: 3.5 });
  });
  it("sorts by count, caps at 5 and excludes the target", () => {
    const results = Array.from({ length: 7 }, (_, i) => ({
      items: [
        it_({ rank_group: 1, place_id: "P1" }),
        ...Array.from({ length: 7 }, (_, c) => it_({ rank_group: 2, place_id: `C${c}`, title: `C${c}` })).slice(0, i < 3 ? 7 : 2),
      ],
      clientRank: null,
    }));
    const out = topCompetitors(results, target());
    expect(out).toHaveLength(5);
    expect(out.find((c) => c.placeId === "P1")).toBeUndefined();
    expect(out[0].beatsInTop3).toBeGreaterThanOrEqual(out[4].beatsInTop3);
  });
});

describe("shareOfLocalVoice", () => {
  it("is a one-decimal percentage", () => expect(shareOfLocalVoice(28, 49)).toBe(57.1));
});
