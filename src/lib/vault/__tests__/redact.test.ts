import { redactRow, redactSectionData, redactSectionDataString, redactCredential, CREDENTIAL_SECTIONS } from "@/lib/vault/redact";

describe("redact", () => {
  it("knows the credential sections", () => {
    expect([...CREDENTIAL_SECTIONS].sort()).toEqual(["allLogins", "social", "socialMediaAudit", "web20"]);
  });

  it("strips the password and flags that one exists", () => {
    expect(redactRow({ _id: "a", platform: "GoDaddy", password: "hunter2" })).toEqual({
      _id: "a",
      platform: "GoDaddy",
      password: "",
      passwordSet: "1",
    });
    expect(redactRow({ _id: "b", password: "", vaultItemId: "v1" })).toEqual({ _id: "b", password: "", vaultItemId: "v1", passwordSet: "1" });
    expect(redactRow({ _id: "c", password: "" })).toEqual({ _id: "c", password: "", passwordSet: "" });
  });

  it("only touches credential sections and leaves other sections alone", () => {
    const sd = { frontPage: { password: "keep?" }, allLogins: [{ _id: "a", password: "x" }], keywords: [{ password: "y" }] };
    const out = redactSectionData(sd);
    expect(out.frontPage).toEqual({ password: "keep?" });
    expect(out.keywords).toEqual([{ password: "y" }]);
    expect(out.allLogins).toEqual([{ _id: "a", password: "", passwordSet: "1" }]);
  });

  it("round-trips the JSON string form and tolerates bad JSON", () => {
    const s = JSON.stringify({ socialMediaAudit: [{ platform: "FB", password: "p" }] });
    expect(JSON.parse(redactSectionDataString(s)!)).toEqual({ socialMediaAudit: [{ platform: "FB", password: "", passwordSet: "1" }] });
    expect(redactSectionDataString("{oops")).toBe("{}");
    expect(redactSectionDataString(null)).toBeNull();
  });

  it("redacts OverviewCredential rows", () => {
    expect(redactCredential({ id: "c", label: "WP", password: "p" })).toEqual({ id: "c", label: "WP", passwordSet: true });
    expect(redactCredential({ id: "d", password: null, vaultItemId: "v" })).toEqual({ id: "d", vaultItemId: "v", passwordSet: true });
    expect(redactCredential({ id: "e", password: null, vaultItemId: null })).toEqual({ id: "e", vaultItemId: null, passwordSet: false });
  });
});
