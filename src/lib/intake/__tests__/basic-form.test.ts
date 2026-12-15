jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));
jest.mock("@/lib/onboarding/load-catalog", () => ({ loadCatalog: jest.fn() }));

import { buildCatalogFromConstants } from "@/lib/onboarding/catalog";
import {
  DEFAULT_COMMON_FIELDS,
  EMPTY_INTAKE_FORM,
  agencyIntakeFormSchema,
  buildBasicForm,
  commonCandidates,
  formIsUsable,
  parseAgencyIntakeForm,
} from "../basic-form";

const catalog = buildCatalogFromConstants();

describe("buildBasicForm", () => {
  it("uses the default list when the platform list is empty", () => {
    const f = buildBasicForm(catalog, [], EMPTY_INTAKE_FORM);
    expect(f.fields.map((x) => x.key)).toEqual([...DEFAULT_COMMON_FIELDS]);
  });

  it("skips unknown keys and still has the two required fields", () => {
    const f = buildBasicForm(catalog, ["nope", "website"], EMPTY_INTAKE_FORM);
    expect(f.fields.map((x) => x.key)).toEqual(["companyName", "businessEmail", "website"]);
    expect(f.fields.filter((x) => x.required).map((x) => x.key)).toEqual(["companyName", "businessEmail"]);
  });

  it("hides optional fields but never the required two", () => {
    const f = buildBasicForm(catalog, [], { ...EMPTY_INTAKE_FORM, hidden: ["website", "companyName", "businessEmail"] });
    const keys = f.fields.map((x) => x.key);
    expect(keys).not.toContain("website");
    expect(keys).toEqual(expect.arrayContaining(["companyName", "businessEmail"]));
  });

  it("marks agency-required fields and appends custom questions", () => {
    const custom = [{ id: "c_abcdefghij", label: "How did you hear about us?", type: "select" as const, options: ["Google", "Friend"] }];
    const f = buildBasicForm(catalog, [], { hidden: [], required: ["businessPhone"], custom, intro: "Hi" });
    expect(f.fields.find((x) => x.key === "businessPhone")?.required).toBe(true);
    expect(f.fields.at(-1)).toMatchObject({ key: "c_abcdefghij", custom: true, type: "select" });
    expect(f.intro).toBe("Hi");
  });
});

describe("formIsUsable", () => {
  it("is false for a form built from an empty catalog (not seeded or a read error)", () => {
    const empty = { groups: [], offeringsByGroup: {}, commonSectionKeys: [], sectionsByKey: {} } as unknown as typeof catalog;
    expect(formIsUsable(buildBasicForm(empty, [], EMPTY_INTAKE_FORM))).toBe(false);
    expect(formIsUsable({ intro: null, fields: [{ key: "companyName", label: "x", type: "text", custom: false }] })).toBe(false);
  });

  it("is true when both always-asked fields are on the form", () => {
    expect(formIsUsable(buildBasicForm(catalog, [], EMPTY_INTAKE_FORM))).toBe(true);
  });
});

describe("commonCandidates", () => {
  it("never offers file or grant-access fields", () => {
    expect(commonCandidates(catalog).some((x) => x.type === "file" || x.type === "grant-access")).toBe(false);
  });
});

describe("agency form parsing", () => {
  it("reads bad stored data as no customisation", () => {
    expect(parseAgencyIntakeForm({ custom: "x" })).toEqual(EMPTY_INTAKE_FORM);
    expect(parseAgencyIntakeForm(null)).toEqual(EMPTY_INTAKE_FORM);
  });

  it("refuses a 16th question, a 1-option select and an unknown type", () => {
    const q = (i: number) => ({ id: `c_${String(i).padStart(10, "a")}`, label: "Q", type: "text" as const });
    const base = { hidden: [], required: [] };
    const fifteen = Array.from({ length: 15 }, (_, i) => q(i));
    expect(agencyIntakeFormSchema.safeParse({ ...base, custom: fifteen }).success).toBe(true);
    expect(agencyIntakeFormSchema.safeParse({ ...base, custom: [...fifteen, q(15)] }).success).toBe(false);
    expect(
      agencyIntakeFormSchema.safeParse({ ...base, custom: [{ id: "c_abcdefghij", label: "Q", type: "select", options: ["Only"] }] }).success,
    ).toBe(false);
    expect(
      agencyIntakeFormSchema.safeParse({ ...base, custom: [{ id: "c_abcdefghij", label: "Q", type: "date" }] }).success,
    ).toBe(false);
  });
});
