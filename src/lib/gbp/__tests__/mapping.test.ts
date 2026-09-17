import { suggestLocationMatches } from "@/lib/gbp/mapping";

describe("suggestLocationMatches", () => {
  const clients = [
    { id: "c1", businessName: "Founders Roofing" },
    { id: "c2", businessName: "Bighorn Plumbing" },
  ];

  it("matches on normalized business name", () => {
    const locs = [{ name: "accounts/1/locations/9", title: "Founders Roofing - San Angelo" }];
    expect(suggestLocationMatches(locs, clients)).toEqual([
      { locationName: "accounts/1/locations/9", clientAccountId: "c1", confidence: 0.8 },
    ]);
  });

  it("returns nothing when no confident match", () => {
    const locs = [{ name: "accounts/1/locations/5", title: "Totally Unrelated LLC" }];
    expect(suggestLocationMatches(locs, clients)).toEqual([]);
  });

  it("skips ambiguous matches (2+ clients)", () => {
    const dupe = [
      { id: "a", businessName: "Acme" },
      { id: "b", businessName: "Acme" },
    ];
    const locs = [{ name: "accounts/1/locations/7", title: "Acme" }];
    expect(suggestLocationMatches(locs, dupe)).toEqual([]);
  });
});
