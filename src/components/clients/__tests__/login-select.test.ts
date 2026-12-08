import { loginIdOf, loginSelect } from "../login-select";

const one = { id: "agl1", email: "one@agency.test", working: true };
const two = { id: "agl2", email: "two@agency.test", working: true };
const broken = { id: "agl3", email: "three@agency.test", working: false };

describe("loginSelect", () => {
  it("one reporting login: no per-login entries ('Agency's' uses it)", () => {
    expect(loginSelect({ pinned: "AGENCY", reportingLogin: null, agencyLogins: [one] })).toEqual({ value: "AGENCY", logins: [] });
  });

  it("several: one entry each; a login needing sign-in can't be picked", () => {
    const r = loginSelect({ pinned: null, reportingLogin: null, agencyLogins: [one, two, broken] });
    expect(r.value).toBe("");
    expect(r.logins.map((l) => [l.value, l.disabled])).toEqual([
      ["login:agl1", false],
      ["login:agl2", false],
      ["login:agl3", true],
    ]);
  });

  it("a tied login is the value, and stays shown (even when broken, or with one login)", () => {
    expect(loginSelect({ pinned: null, reportingLogin: { id: "agl3", email: "three@agency.test" }, agencyLogins: [one, broken] }).logins).toEqual([
      { ...one, value: "login:agl1", disabled: false },
      { ...broken, value: "login:agl3", disabled: false },
    ]);
    const single = loginSelect({ pinned: null, reportingLogin: { id: "agl1", email: "one@agency.test" }, agencyLogins: [one] });
    expect(single.value).toBe("login:agl1");
    expect(single.logins.map((l) => l.id)).toEqual(["agl1"]);
  });

  it("GBP / Ads tied by Add clients (no list): the tied login alone", () => {
    const r = loginSelect({ pinned: null, reportingLogin: { id: "agl1", email: null }, agencyLogins: [] });
    expect(r).toEqual({ value: "login:agl1", logins: [{ id: "agl1", email: "(address unknown)", working: true, value: "login:agl1", disabled: false }] });
  });
});

describe("loginIdOf", () => {
  it("reads a login value; pins and junk are null", () => {
    expect(loginIdOf("login:agl1")).toBe("agl1");
    expect(loginIdOf("AGENCY")).toBeNull();
    expect(loginIdOf("")).toBeNull();
    expect(loginIdOf("login:")).toBeNull();
  });
});
