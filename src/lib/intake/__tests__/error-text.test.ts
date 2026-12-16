import { intakeErrorText, submitErrorMessage } from "../error-text";

describe("intakeErrorText", () => {
  it("maps the helper codes", () => {
    expect(intakeErrorText("not_found")).toBe("Not found.");
    expect(intakeErrorText("already_reviewed")).toBe("Already reviewed.");
  });
});

describe("submitErrorMessage (public start form)", () => {
  const shown = ["companyName", "businessEmail"];

  it("asks for the highlighted fields when every error is on a shown question", () => {
    expect(submitErrorMessage({ businessEmail: "Required" }, shown)).toBe("Please fill in the highlighted fields.");
  });

  it("asks for a reload when an error is on a question the page isn't showing", () => {
    expect(submitErrorMessage({ c_abcdefghij: "Required" }, shown)).toBe("This form was updated. Reload the page and try again.");
  });

  it("shows the whole-form error itself", () => {
    expect(submitErrorMessage({ _form: "Too long" }, shown)).toBe("Too long");
  });
});
