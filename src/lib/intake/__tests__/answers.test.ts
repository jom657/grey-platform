import { checkAnswers, questionSnapshot } from "../answers";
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

describe("questionSnapshot", () => {
  it("returns only the custom questions", () => {
    expect(questionSnapshot(form)).toEqual([
      { id: "c_abcdefghij", label: "Budget" },
      { id: "c_klmnopqrst", label: "Urgent?" },
    ]);
  });
});
