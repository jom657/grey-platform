import { parseServiceSelections } from "@/lib/onboarding/services";

describe("parseServiceSelections", () => {
  it("accepts bare code strings (package null)", () => {
    expect(parseServiceSelections(["SEO"])).toEqual({
      valid: [{ code: "SEO", packageKey: null }],
      invalid: [],
    });
  });

  it("accepts {code, package} objects + validates the package", () => {
    expect(parseServiceSelections([{ code: "seo", package: "omni-presence" }])).toEqual({
      valid: [{ code: "SEO", packageKey: "omni-presence" }],
      invalid: [],
    });
  });

  it("rejects an unknown package for a known code", () => {
    const r = parseServiceSelections([{ code: "SEO", package: "nope" }]);
    expect(r.valid).toEqual([]);
    expect(r.invalid).toContain("SEO:nope");
  });

  it("rejects an unknown code", () => {
    expect(parseServiceSelections(["BOGUS"]).invalid).toContain("BOGUS");
  });

  it("de-dupes repeated codes (first wins)", () => {
    const r = parseServiceSelections([
      { code: "SEO", package: "foundation" },
      { code: "SEO", package: "omni-presence" },
    ]);
    expect(r.valid).toEqual([{ code: "SEO", packageKey: "foundation" }]);
  });

  it("returns empty for non-array input", () => {
    expect(parseServiceSelections(null)).toEqual({ valid: [], invalid: [] });
  });
});
