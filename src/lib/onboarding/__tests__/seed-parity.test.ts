import { buildCatalogFromConstants } from "@/lib/onboarding/catalog";

it("every offering references only known section keys", () => {
  const c = buildCatalogFromConstants();
  const known = new Set(Object.keys(c.sectionsByKey));
  for (const list of Object.values(c.offeringsByGroup)) {
    for (const off of list) {
      for (const k of off.sectionKeys) expect(known.has(k)).toBe(true);
    }
  }
});

it("common section keys all resolve to alwaysInclude sections", () => {
  const c = buildCatalogFromConstants();
  for (const k of c.commonSectionKeys) {
    expect(c.sectionsByKey[k]?.alwaysInclude).toBe(true);
  }
});
