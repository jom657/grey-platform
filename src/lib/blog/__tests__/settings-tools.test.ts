/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));
jest.mock("@/lib/agents/security/crypto", () => ({ encryptKey: (s: string) => `enc:${s}`, decryptKey: (s: string) => s.slice(4) }));
const wpTestConnection = jest.fn();
const wpListCategories = jest.fn();
jest.mock("@/lib/wordpress/client", () => ({
  wpTestConnection: (...a: unknown[]) => wpTestConnection(...a),
  wpListCategories: (...a: unknown[]) => wpListCategories(...a),
}));
jest.mock("@/lib/blog/template/detect", () => ({ detectSiteBrand: jest.fn() }));

import { sameWpSite, testWordPressLogin } from "@/lib/blog/settings-tools";

const saved = { wpSiteUrl: "https://client.example/blog", wpUsername: "admin", wpAppPasswordEnc: "enc:saved-secret" };
const OTHER_SITE = "Type the app password to test a different site.";

beforeEach(() => {
  jest.clearAllMocks();
  wpTestConnection.mockResolvedValue({ ok: true, user: "admin" });
  wpListCategories.mockResolvedValue([]);
});

describe("testWordPressLogin: the saved app password only goes to the saved site", () => {
  it("a different URL with no password typed: error, no network call", async () => {
    expect(await testWordPressLogin(saved, { url: "https://attacker.example", user: "x" })).toEqual({ ok: false, error: OTHER_SITE });
    expect(await testWordPressLogin(saved, { url: "https://client.example" })).toEqual({ ok: false, error: OTHER_SITE });
    expect(await testWordPressLogin(saved, { url: "http://client.example/blog" })).toEqual({ ok: false, error: OTHER_SITE });
    expect(await testWordPressLogin(saved, { url: "https://client.example.attacker.example/blog" })).toEqual({ ok: false, error: OTHER_SITE });
    expect(wpTestConnection).not.toHaveBeenCalled();
    expect(wpListCategories).not.toHaveBeenCalled();
  });

  it("the same site (empty, or the same after trim / host case / trailing slash): the saved password", async () => {
    for (const url of [undefined, "", "  https://CLIENT.example/blog/  "]) {
      wpTestConnection.mockClear();
      expect(await testWordPressLogin(saved, { url })).toMatchObject({ ok: true });
      expect(wpTestConnection).toHaveBeenCalledWith({ siteUrl: expect.stringMatching(/blog$/), username: "admin", appPassword: "saved-secret" });
    }
  });

  it("a different URL with a typed password but no username: the saved username isn't used", async () => {
    expect(await testWordPressLogin(saved, { url: "https://other.example", password: "typed-pass" })).toEqual({
      ok: false,
      error: "Enter the site URL, username and app password",
    });
    expect(wpTestConnection).not.toHaveBeenCalled();
  });

  it("a different URL with a typed password: the typed one", async () => {
    expect(await testWordPressLogin(saved, { url: "https://other.example", user: "ed", password: "typed-pass" })).toMatchObject({ ok: true });
    expect(wpTestConnection).toHaveBeenCalledWith({ siteUrl: "https://other.example", username: "ed", appPassword: "typed-pass" });
  });

  it("sameWpSite compares scheme, host (case-free), port and path", () => {
    expect(sameWpSite("https://A.example/x/", "https://a.example/x")).toBe(true);
    expect(sameWpSite("https://a.example", "http://a.example")).toBe(false);
    expect(sameWpSite("https://a.example:8443", "https://a.example")).toBe(false);
    expect(sameWpSite("not a url", "not a url")).toBe(false);
  });
});
