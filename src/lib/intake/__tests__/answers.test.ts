import { checkAnswers, questionSnapshot, splitApprovedAnswers } from "../answers";
import type { BasicForm } from "../basic-form";

const form: BasicForm = {
  intro: null,
  fields: [
    { key: "companyName", label: "Business name", type: "text", required: true, custom: false },
    { key: "businessEmail", label: "Email", type: "text", required: true, custom: false },
    { key: "clientName", label: "Your name", type: "text", custom: false },
    { key: "c_abcdefghij", label: "Budget", type: "select", options: ["Low", "High"], custom: true },
    { key: "c_klmnopqrst", label: "Urgent?", type: "boolean", custom: true },
  ],
};

const base = { companyName: "Joe's Roofing", businessEmail: "joe@roof.test" };

describe("checkAnswers", () => {
  it("drops keys that are not on the form (a hidden field posted anyway)", () => {
    const r = checkAnswers(form, { ...base, businessPhone: "555", agencyId: "x" });
    expect(r).toEqual({ ok: true, answers: base });
  });

  it("requires companyName", () => {
    const r = checkAnswers(form, { businessEmail: "joe@roof.test" });
    expect(r).toEqual({ ok: false, fieldErrors: { companyName: "Required" } });
  });

  it("rejects an invalid email", () => {
    const r = checkAnswers(form, { ...base, businessEmail: "x" });
    expect(r).toEqual({ ok: false, fieldErrors: { businessEmail: "Enter a valid email" } });
  });

  it("rejects a select value outside its options and accepts one inside", () => {
    expect(checkAnswers(form, { ...base, c_abcdefghij: "Medium" })).toEqual({
      ok: false,
      fieldErrors: { c_abcdefghij: "Pick one of the options" },
    });
    expect(checkAnswers(form, { ...base, c_abcdefghij: "High" })).toMatchObject({ ok: true });
  });

  it("needs a real boolean for a boolean question", () => {
    expect(checkAnswers(form, { ...base, c_klmnopqrst: "yes" })).toMatchObject({ ok: false });
    expect(checkAnswers(form, { ...base, c_klmnopqrst: false })).toEqual({
      ok: true,
      answers: { ...base, c_klmnopqrst: false },
    });
  });

  it("trims strings and flags too-long answers", () => {
    expect(checkAnswers(form, { ...base, companyName: "  Joe  " })).toMatchObject({ answers: { companyName: "Joe" } });
    expect(checkAnswers(form, { ...base, clientName: "a".repeat(5_001) })).toEqual({
      ok: false,
      fieldErrors: { clientName: "Too long" },
    });
  });
});

describe("checkAnswers text types", () => {
  const textForm: BasicForm = {
    intro: null,
    fields: [
      { key: "companyName", label: "Business name", type: "text", required: true, custom: false },
      { key: "businessDescription", label: "About", type: "textarea", custom: false },
      { key: "website", label: "Website", type: "url", custom: false },
    ],
  };

  it("refuses a non-string value for text, textarea and url fields", () => {
    expect(checkAnswers(textForm, { companyName: { a: 1 }, businessDescription: ["x"], website: 42 })).toEqual({
      ok: false,
      fieldErrors: { companyName: "Enter text", businessDescription: "Enter text", website: "Enter text" },
    });
  });

  it("still accepts strings", () => {
    expect(checkAnswers(textForm, { companyName: "Acme", website: "acme.test" })).toEqual({
      ok: true,
      answers: { companyName: "Acme", website: "acme.test" },
    });
  });
});

describe("splitApprovedAnswers", () => {
  const labels = {
    companyName: "Business name",
    primaryGoal: "Main goal for working with us",
    c_x: "Has a website?",
    c_y: "Services wanted",
  };

  it("maps the seven client fields and puts businessDescription in the snapshot", () => {
    const r = splitApprovedAnswers(
      {
        companyName: "Acme",
        clientName: "Ann",
        businessEmail: "ann@acme.test",
        businessPhone: "555",
        website: "acme.test",
        businessAddress: "1 Main St",
        serviceArea: "Austin",
        businessDescription: "We fix roofs.",
      },
      labels
    );
    expect(r).toEqual({
      client: {
        businessName: "Acme",
        contactName: "Ann",
        contactEmail: "ann@acme.test",
        phone: "555",
        website: "acme.test",
        address: "1 Main St",
        serviceArea: "Austin",
      },
      snapshot: "We fix roofs.",
      lines: [],
    });
  });

  it("renders every other answer as a labelled line in form order, whatever the stored key order", () => {
    // jsonb hands keys back sorted (shorter first), not in form order.
    const r = splitApprovedAnswers(
      { c_x: true, c_y: ["SEO", "Ads"], c_z: false, mystery: "?", companyName: "Acme", primaryGoal: "More calls" },
      labels,
      ["companyName", "primaryGoal", "c_y", "c_x", "c_z"]
    );
    expect(r.snapshot).toBeNull();
    expect(r.lines).toEqual([
      "Main goal for working with us: More calls",
      "Services wanted: SEO, Ads",
      "Has a website?: Yes",
      "c_z: No",
      "mystery: ?",
    ]);
  });

  it("puts keys missing from the order last, alphabetically", () => {
    const r = splitApprovedAnswers({ zeta: "z", alpha: "a", primaryGoal: "More calls", beta: "b" }, labels, ["primaryGoal"]);
    expect(r.lines).toEqual(["Main goal for working with us: More calls", "alpha: a", "beta: b", "zeta: z"]);
  });
});

describe("questionSnapshot", () => {
  it("returns only the custom questions", () => {
    expect(questionSnapshot(form)).toEqual([
      { id: "c_abcdefghij", label: "Budget" },
      { id: "c_klmnopqrst", label: "Urgent?" },
    ]);
  });
});

describe("checkAnswers value shapes", () => {
  const shapes: BasicForm = {
    intro: null,
    fields: [
      { key: "companyName", label: "Business name", type: "text", required: true, custom: false },
      { key: "businessEmail", label: "Email", type: "text", required: true, custom: false },
      { key: "website", label: "Website", type: "url", custom: false },
      { key: "businessPhone", label: "Start date", type: "date", custom: false },
      { key: "c_abcdefghij", label: "Budget", type: "select", options: ["Low", "High"], custom: true },
      { key: "channels", label: "Channels", type: "multiselect", options: ["A", "B"], custom: false },
    ],
  };
  const ok = { companyName: "Acme", businessEmail: "a@b.test" };

  it("treats every type but boolean and multiselect as text", () => {
    expect(checkAnswers(shapes, { ...ok, businessPhone: { n: 5 } })).toEqual({ ok: false, fieldErrors: { businessPhone: "Enter text" } });
    expect(checkAnswers(shapes, { ...ok, website: ["x.test"] })).toEqual({ ok: false, fieldErrors: { website: "Enter text" } });
    expect(checkAnswers(shapes, { ...ok, c_abcdefghij: 3 })).toEqual({ ok: false, fieldErrors: { c_abcdefghij: "Enter text" } });
    expect(checkAnswers(shapes, { ...ok, businessPhone: "2026-12-15" })).toMatchObject({ ok: true });
  });

  it("needs a multiselect answer to be a list of strings", () => {
    expect(checkAnswers(shapes, { ...ok, channels: "A" })).toEqual({ ok: false, fieldErrors: { channels: "Pick from the list" } });
    expect(checkAnswers(shapes, { ...ok, channels: ["A", 2] })).toEqual({ ok: false, fieldErrors: { channels: "Pick from the list" } });
    expect(checkAnswers(shapes, { ...ok, channels: ["A", "B"] })).toEqual({ ok: true, answers: { ...ok, channels: ["A", "B"] } });
  });
});
