import { DEAD_LINK_MESSAGE, TRY_AGAIN_MESSAGE, joinErrorMessage } from "../join-error";

describe("joinErrorMessage", () => {
  it("a refused token is the dead-link line", () => {
    expect(joinErrorMessage({ error: "CredentialsSignin" })).toBe(DEAD_LINK_MESSAGE);
  });
  it("a network or unknown failure is a different line", () => {
    expect(joinErrorMessage({ error: "Configuration" })).toBe(TRY_AGAIN_MESSAGE);
    expect(joinErrorMessage(undefined)).toBe(TRY_AGAIN_MESSAGE);
    expect(TRY_AGAIN_MESSAGE).not.toBe(DEAD_LINK_MESSAGE);
  });
  it("success is null", () => {
    expect(joinErrorMessage({ error: null })).toBeNull();
  });
});
