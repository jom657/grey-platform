import { assembleCatalog } from "@/lib/onboarding/assemble-catalog";

it("assembles groups/offerings/sections ordered by position", () => {
  const catalog = assembleCatalog({
    groups: [
      { key: "SEO", label: "SEO", blurb: "", defaultCadence: "MONTHLY", internalOnly: false, position: 0 },
    ],
    sections: [
      {
        key: "s1",
        title: "S1",
        description: null,
        alwaysInclude: true,
        position: 0,
        questions: [
          {
            key: "q1",
            label: "Q1",
            type: "text",
            help: null,
            placeholder: null,
            required: false,
            options: [],
            link: null,
            frontPageKey: null,
            instructions: [],
            grantTo: null,
            position: 0,
          },
        ],
      },
    ],
    offerings: [
      {
        code: "SEO",
        key: "local-seo",
        label: "Local SEO",
        blurb: null,
        priceCents: null,
        priceLabel: "Custom",
        cadence: null,
        position: 0,
        sectionKeys: ["s1"],
      },
    ],
    commonSectionKeys: ["s1"],
  });
  expect(catalog.groups[0].key).toBe("SEO");
  expect(catalog.offeringsByGroup["SEO"][0].sectionKeys).toEqual(["s1"]);
  expect(catalog.sectionsByKey["s1"].fields[0].key).toBe("q1");
  expect(catalog.sectionsByKey["s1"].alwaysInclude).toBe(true);
});

it("sorts questions and offerings by position", () => {
  const catalog = assembleCatalog({
    groups: [{ key: "G", label: "G", blurb: "", defaultCadence: "ONE_TIME", internalOnly: false, position: 0 }],
    sections: [
      {
        key: "s",
        title: "S",
        description: null,
        alwaysInclude: false,
        position: 0,
        questions: [
          { key: "b", label: "B", type: "text", help: null, placeholder: null, required: false, options: [], link: null, frontPageKey: null, instructions: [], grantTo: null, position: 1 },
          { key: "a", label: "A", type: "text", help: null, placeholder: null, required: false, options: [], link: null, frontPageKey: null, instructions: [], grantTo: null, position: 0 },
        ],
      },
    ],
    offerings: [
      { code: "G", key: "second", label: "2", blurb: null, priceCents: null, priceLabel: null, cadence: null, position: 1, sectionKeys: ["s"] },
      { code: "G", key: "first", label: "1", blurb: null, priceCents: null, priceLabel: null, cadence: null, position: 0, sectionKeys: ["s"] },
    ],
    commonSectionKeys: [],
  });
  expect(catalog.sectionsByKey["s"].fields.map((f) => f.key)).toEqual(["a", "b"]);
  expect(catalog.offeringsByGroup["G"].map((o) => o.key)).toEqual(["first", "second"]);
});
