import { resolveRetiredAnsweredSteps, type Catalog, type StepDef } from "@/lib/onboarding/catalog";

// A minimal full (retired-inclusive) catalog: two sections, one of which is
// "retired" (present in fullCatalog but not in the active steps below).
const fullCatalog: Catalog = {
  groups: [],
  offeringsByGroup: {},
  commonSectionKeys: [],
  sectionsByKey: {
    basics: {
      key: "basics",
      title: "Business basics",
      alwaysInclude: true,
      position: 0,
      fields: [
        { key: "companyName", label: "Business name", type: "text" },
        { key: "oldField", label: "A retired question", type: "textarea" },
      ],
    },
    "retired-form": {
      key: "retired-form",
      title: "Retired form",
      alwaysInclude: false,
      position: 1,
      fields: [{ key: "legacyAsk", label: "Legacy ask", type: "text" }],
    },
  },
};

// Active steps: only "basics", and only its still-active field.
const activeSteps: StepDef[] = [
  { key: "basics", title: "Business basics", fields: [{ key: "companyName", label: "Business name", type: "text" }] },
];

it("surfaces a retired question answered inside a still-active section", () => {
  const res = resolveRetiredAnsweredSteps(activeSteps, fullCatalog, {
    basics: { companyName: "Acme", oldField: "kept answer" },
  });
  expect(res).toHaveLength(1);
  expect(res[0].key).toBe("basics");
  expect(res[0].fields.map((f) => f.field.key)).toEqual(["oldField"]);
  expect(res[0].fields[0].value).toBe("kept answer");
});

it("surfaces an entire retired section the client answered", () => {
  const res = resolveRetiredAnsweredSteps(activeSteps, fullCatalog, {
    "retired-form": { legacyAsk: "some value" },
  });
  expect(res).toHaveLength(1);
  expect(res[0].title).toBe("Retired form");
  expect(res[0].fields[0].field.label).toBe("Legacy ask");
});

it("ignores active fields and blank answers", () => {
  const res = resolveRetiredAnsweredSteps(activeSteps, fullCatalog, {
    basics: { companyName: "Acme", oldField: "" },
  });
  expect(res).toHaveLength(0);
});

it("falls back to a text field when the definition was hard-purged", () => {
  const res = resolveRetiredAnsweredSteps(activeSteps, fullCatalog, {
    "ghost-form": { ghostField: "orphan value" },
  });
  expect(res).toHaveLength(1);
  expect(res[0].title).toBe("ghost-form");
  expect(res[0].fields[0].field.type).toBe("text");
  expect(res[0].fields[0].field.label).toBe("ghostField");
});
