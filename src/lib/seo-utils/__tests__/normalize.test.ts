import { normalizeBusinessName, normalizeDomain } from "@/lib/seo-utils/normalize";

it("normalises a website to its bare host", () => {
  expect(normalizeDomain("https://www.CallBelieve.com/")).toBe("callbelieve.com");
  expect(normalizeDomain("callbelieve.com/contact?x=1")).toBe("callbelieve.com");
  expect(normalizeDomain("  ")).toBeNull();
  expect(normalizeDomain(null)).toBeNull();
});

it("normalises a business name for comparison", () => {
  expect(normalizeBusinessName("Founders Roofing & Construction, LLC")).toBe("founders roofing and construction");
  expect(normalizeBusinessName("Gideon Service Co.")).toBe("gideon service");
  expect(normalizeBusinessName("  Rodent Control Inc. ")).toBe("rodent control");
  expect(normalizeBusinessName(undefined)).toBe("");
});
