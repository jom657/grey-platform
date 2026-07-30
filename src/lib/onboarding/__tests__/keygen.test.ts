import { slugKey } from "@/lib/onboarding/keygen";

it("slugifies a label", () => {
  expect(slugKey("Local SEO", new Set())).toBe("local-seo");
  expect(slugKey("GBP Verification!", new Set())).toBe("gbp-verification");
});

it("suffixes to avoid collisions", () => {
  expect(slugKey("SEO", new Set(["seo"]))).toBe("seo-2");
  expect(slugKey("SEO", new Set(["seo", "seo-2"]))).toBe("seo-3");
});

it("falls back for empty slugs", () => {
  expect(slugKey("!!!", new Set())).toBe("item");
});
