import { partitionFieldsByStep } from "@/lib/onboarding/field-map";
import type { StepDef } from "@/lib/onboarding/catalog";

const steps: StepDef[] = [
  {
    key: "business-basics",
    title: "Business basics",
    fields: [
      { key: "companyName", label: "Business name", type: "text" },
      { key: "website", label: "Website", type: "url" },
    ],
  },
  {
    key: "seo-profile",
    title: "Business profile",
    fields: [
      { key: "seoAnnualRevenue", label: "Annual revenue", type: "select" },
      { key: "seoCurrentCrm", label: "Current CRM", type: "text" },
    ],
  },
];

describe("partitionFieldsByStep", () => {
  it("routes each field to the step that defines it", () => {
    const { byStep, unknown } = partitionFieldsByStep(steps, {
      companyName: "Acme",
      website: "https://acme.com",
      seoCurrentCrm: "HighLevel",
    });
    expect(unknown).toEqual([]);
    expect(byStep).toEqual({
      "business-basics": { companyName: "Acme", website: "https://acme.com" },
      "seo-profile": { seoCurrentCrm: "HighLevel" },
    });
  });

  it("collects field keys that match no step as unknown", () => {
    const { byStep, unknown } = partitionFieldsByStep(steps, {
      companyName: "Acme",
      notAField: "x",
      alsoBogus: 1,
    });
    expect(unknown).toEqual(["notAField", "alsoBogus"]);
    expect(byStep).toEqual({ "business-basics": { companyName: "Acme" } });
  });

  it("preserves non-string values (booleans, arrays, numbers)", () => {
    const withBool: StepDef[] = [
      {
        key: "seo-marketing",
        title: "Marketing",
        fields: [
          { key: "seoCollectsContacts", label: "Collects contacts?", type: "boolean" },
          { key: "tags", label: "Tags", type: "multiselect" },
        ],
      },
    ];
    const { byStep } = partitionFieldsByStep(withBool, {
      seoCollectsContacts: false,
      tags: ["a", "b"],
    });
    expect(byStep["seo-marketing"]).toEqual({
      seoCollectsContacts: false,
      tags: ["a", "b"],
    });
  });

  it("returns empty structures for an empty input", () => {
    expect(partitionFieldsByStep(steps, {})).toEqual({ byStep: {}, unknown: [] });
  });

  it("attributes a shared field key to the first step (dedup order)", () => {
    const dup: StepDef[] = [
      { key: "first", title: "First", fields: [{ key: "shared", label: "S", type: "text" }] },
      { key: "second", title: "Second", fields: [{ key: "shared", label: "S", type: "text" }] },
    ];
    const { byStep } = partitionFieldsByStep(dup, { shared: "v" });
    expect(byStep).toEqual({ first: { shared: "v" } });
  });
});
