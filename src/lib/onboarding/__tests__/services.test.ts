import { parseServiceSelections } from "@/lib/onboarding/services";
import { buildCatalogFromConstants } from "@/lib/onboarding/catalog";

const catalog = buildCatalogFromConstants();

describe("parseServiceSelections", () => {
  it("accepts bare code strings (package null)", () => {
    expect(parseServiceSelections(catalog, ["SEO"])).toEqual({
      valid: [{ code: "SEO", packageKey: null }],
      invalid: [],
    });
  });

  it("accepts {code, package} objects + validates the package", () => {
    expect(parseServiceSelections(catalog, [{ code: "seo", package: "local-seo" }])).toEqual({
      valid: [{ code: "SEO", packageKey: "local-seo" }],
      invalid: [],
    });
    // Marketing-package bundles live under the PACKAGES group now.
    expect(parseServiceSelections(catalog, [{ code: "PACKAGES", package: "omni-presence" }])).toEqual({
      valid: [{ code: "PACKAGES", packageKey: "omni-presence" }],
      invalid: [],
    });
  });

  it("rejects an unknown package for a known code", () => {
    const r = parseServiceSelections(catalog, [{ code: "SEO", package: "nope" }]);
    expect(r.valid).toEqual([]);
    expect(r.invalid).toContain("SEO:nope");
  });

  it("rejects an unknown code", () => {
    expect(parseServiceSelections(catalog, ["BOGUS"]).invalid).toContain("BOGUS");
  });

  it("à-la-carte: keeps distinct offerings in one group, dedups identical ones", () => {
    const r = parseServiceSelections(catalog, [
      { code: "SEO", package: "website-seo" },
      { code: "SEO", package: "gbp-verification" },
      { code: "SEO", package: "website-seo" }, // duplicate → collapses
    ]);
    expect(r.valid).toEqual([
      { code: "SEO", packageKey: "website-seo" },
      { code: "SEO", packageKey: "gbp-verification" },
    ]);
  });

  it("returns empty for non-array input", () => {
    expect(parseServiceSelections(catalog, null)).toEqual({ valid: [], invalid: [] });
  });
});
