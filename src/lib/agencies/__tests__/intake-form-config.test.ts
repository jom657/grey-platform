const agencyFindUnique = jest.fn();
const agencyUpdate = jest.fn();
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agency: { findUnique: agencyFindUnique, update: agencyUpdate } },
}));
jest.mock("@/lib/platform-health/after-fix", () => ({ reconcileAfterFix: jest.fn() }));
jest.mock("@/lib/agencies/playbook", () => ({ saveAgencyPlaybook: jest.fn() }));
jest.mock("@/lib/intake/links", () => ({ rotateIntakeLink: jest.fn() }));
jest.mock("@/lib/onboarding/load-catalog", () => ({
  loadCatalog: async () => ({
    commonSectionKeys: ["basics"],
    sectionsByKey: {
      basics: {
        fields: [
          { key: "companyName", label: "Business name", type: "text" },
          { key: "businessEmail", label: "Email", type: "text" },
          { key: "website", label: "Website", type: "text" },
          { key: "logo", label: "Logo", type: "file" },
        ],
      },
    },
  }),
}));

import { setIntakeFormConfig } from "../settings-writes";

const STORED_ID = "c_abcdefghij";

beforeEach(() => {
  jest.clearAllMocks();
  agencyFindUnique.mockResolvedValue({
    intakeForm: { hidden: [], required: [], custom: [{ id: STORED_ID, label: "Budget", type: "text" }] },
  });
  agencyUpdate.mockResolvedValue({});
});

const saved = () => agencyUpdate.mock.calls[0][0].data.intakeForm;

describe("setIntakeFormConfig", () => {
  it("replaces a client-sent id that is not stored with a new c_ id", async () => {
    const r = await setIntakeFormConfig("agA", {
      hidden: [],
      required: [],
      custom: [{ id: "c_zzzzzzzzzz", label: "Budget", type: "text" }],
    });
    expect(r).toEqual({ ok: true });
    expect(saved().custom[0].id).toMatch(/^c_[a-z0-9]{10}$/);
    expect(saved().custom[0].id).not.toBe("c_zzzzzzzzzz");
    expect(agencyUpdate.mock.calls[0][0].where).toEqual({ id: "agA" });
  });

  it("keeps an id that is in the stored config", async () => {
    await setIntakeFormConfig("agA", { hidden: [], required: [], custom: [{ id: STORED_ID, label: "Budget 2", type: "text" }] });
    expect(saved().custom[0].id).toBe(STORED_ID);
  });

  it("strips always-required keys from hidden and keys that are not common candidates", async () => {
    await setIntakeFormConfig("agA", {
      hidden: ["companyName", "website", "bogus", "logo"],
      required: ["website", "nope"],
      custom: [],
    });
    expect(saved().hidden).toEqual(["website"]);
    expect(saved().required).toEqual(["website"]);
  });

  it("refuses 16 custom questions", async () => {
    const custom = Array.from({ length: 16 }, (_, i) => ({ label: `Q${i}`, type: "text" }));
    const r = await setIntakeFormConfig("agA", { hidden: [], required: [], custom });
    expect(r).toEqual({ ok: false, error: "You can add up to 15 questions" });
    expect(agencyUpdate).not.toHaveBeenCalled();
  });

  it("trims text, drops empty and duplicate options, stores an empty intro as absent", async () => {
    await setIntakeFormConfig("agA", {
      hidden: [],
      required: [],
      intro: "   ",
      custom: [{ label: "  Size  ", type: "select", options: [" Small ", "small", "", "Large"], help: "  pick " }],
    });
    const q = saved().custom[0];
    expect(q.label).toBe("Size");
    expect(q.options).toEqual(["Small", "Large"]);
    expect(q.help).toBe("pick");
    expect(saved()).not.toHaveProperty("intro");
  });

  it("fails when a label is empty after trimming", async () => {
    const r = await setIntakeFormConfig("agA", { hidden: [], required: [], custom: [{ label: "   ", type: "text" }] });
    expect(r).toEqual({ ok: false, error: "Each question needs a label" });
    expect(agencyUpdate).not.toHaveBeenCalled();
  });

  it("fails a select with fewer than 2 options", async () => {
    const r = await setIntakeFormConfig("agA", { hidden: [], required: [], custom: [{ label: "A", type: "select", options: ["x"] }] });
    expect(r).toEqual({ ok: false, error: "A pick-one question needs at least 2 options" });
  });

  it("gives a plain fallback for other problems", async () => {
    const r = await setIntakeFormConfig("agA", { hidden: [], required: [], custom: [{ label: "A", type: "date" }] });
    expect(r).toEqual({ ok: false, error: "Check the form and try again" });
  });

  it("gives a second entry that repeats a stored id a new id", async () => {
    await setIntakeFormConfig("agA", {
      hidden: [],
      required: [],
      custom: [
        { id: STORED_ID, label: "Budget", type: "text" },
        { id: STORED_ID, label: "Copy", type: "text" },
      ],
    });
    const ids = saved().custom.map((q: { id: string }) => q.id);
    expect(ids[0]).toBe(STORED_ID);
    expect(ids[1]).toMatch(/^c_[a-z0-9]{10}$/);
    expect(ids[1]).not.toBe(STORED_ID);
  });

  it("drops options from a question that isn't pick-one instead of failing", async () => {
    const r = await setIntakeFormConfig("agA", {
      hidden: [],
      required: [],
      custom: [{ label: "Notes", type: "text", options: ["a", "b"] }],
    });
    expect(r).toEqual({ ok: true });
    expect(saved().custom[0]).not.toHaveProperty("options");
  });
});
