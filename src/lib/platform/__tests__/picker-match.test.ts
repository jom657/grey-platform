import { pickerMatch, sortByMatch } from "../picker-match";

const barger = { website: "https://www.bargerroofing.com/", businessName: "Barger Roofing LLC" };

describe("pickerMatch", () => {
  it("Search Console: the client's own domain matches, in either form; another site doesn't", () => {
    expect(pickerMatch("GOOGLE_GSC", { id: "https://bargerroofing.com/", label: "https://bargerroofing.com/" }, barger)).toBe("website");
    expect(pickerMatch("GOOGLE_GSC", { id: "sc-domain:bargerroofing.com", label: "sc-domain:bargerroofing.com" }, barger)).toBe("website");
    expect(pickerMatch("GOOGLE_GSC", { id: "https://tilereset.com/", label: "https://tilereset.com/" }, barger)).toBeNull();
    // A lookalike domain isn't the client's.
    expect(pickerMatch("GOOGLE_GSC", { id: "https://notbargerroofing.net/", label: "x" }, { ...barger, businessName: "Zz" })).toBeNull();
  });

  it("Business Profile, Ads and GA4: the business name (legal suffix ignored) or the website's name", () => {
    expect(pickerMatch("GOOGLE_GBP", { id: "1302548979", label: "Barger Roofing · 12 Main St, Mesa, AZ" }, barger)).toBe("name");
    expect(pickerMatch("GOOGLE_ADS", { id: "1234567890", label: "BargerRoofing - Search" }, barger)).toBe("name");
    expect(pickerMatch("GOOGLE_GA", { id: "4567", label: "Agency · bargerroofing.com - GA4" }, barger)).toBe("name");
    expect(pickerMatch("GOOGLE_GBP", { id: "9", label: "Mighty Moose Gutter Services LLC" }, barger)).toBeNull();
  });

  it("very short names and a client with no website don't match everything", () => {
    expect(pickerMatch("GOOGLE_GBP", { id: "1", label: "Ace Plumbing Pros" }, { website: null, businessName: "Ace" })).toBeNull();
    expect(pickerMatch("GOOGLE_GSC", { id: "https://a.com/", label: "https://a.com/" }, { website: null, businessName: "Barger Roofing" })).toBeNull();
  });
});

describe("sortByMatch", () => {
  it("website matches, then name matches, then the rest in their original order", () => {
    const items = [
      { id: "a", match: null },
      { id: "b", match: "name" as const },
      { id: "c", match: null },
      { id: "d", match: "website" as const },
    ];
    expect(sortByMatch(items).map((i) => i.id)).toEqual(["d", "b", "a", "c"]);
  });
});
