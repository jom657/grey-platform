// The address guard every server call to a typed website goes through: public hosts on ports
// 80/443 only, checked again on the resolved addresses before each hop, and a WordPress login
// that never leaves its own site.
const lookup = jest.fn();
jest.mock("node:dns/promises", () => ({ lookup: (...a: unknown[]) => lookup(...a) }));

import {
  NOT_PUBLIC_SITE,
  SITE_NOT_FOUND,
  SITE_REDIRECTS,
  SiteAddressError,
  assertNotPrivateSite,
  fetchPublicPage,
  fetchWpApi,
} from "@/lib/wordpress/site-guard";

const PUBLIC = [{ address: "93.184.216.34", family: 4 }];
const AUTH = { Authorization: "Basic dTpw" };
const API = "/wp-json/wp/v2/posts?per_page=5";
const ok = (body: unknown = {}) => new Response(JSON.stringify(body), { status: 200 });
const redirect = (location: string, status = 301) => new Response(null, { status, headers: { location } });
const calls = () => fetchMock.mock.calls.map(([url, init]) => [String(url), (init as RequestInit).method ?? "GET"]);
const sentAuth = (n: number) => new Headers((fetchMock.mock.calls[n][1] as RequestInit).headers).get("authorization");

const fetchMock = jest.fn();
const realFetch = global.fetch;
beforeEach(() => {
  jest.resetAllMocks();
  lookup.mockResolvedValue(PUBLIC);
  global.fetch = fetchMock as unknown as typeof fetch;
});
afterAll(() => {
  global.fetch = realFetch;
});

const INSIDE = [
  "https://127.0.0.1",
  "https://2130706433", // 127.0.0.1 as one number
  "https://localhost",
  "https://localhost.",
  "https://[::1]",
  "https://[::ffff:127.0.0.1]",
  "https://10.0.0.5",
  "https://172.16.3.4",
  "https://192.168.1.1",
  "https://169.254.169.254",
  "https://redis.railway.internal",
  "https://redis",
  "https://acme.com:6379",
  "https://user:pass@acme.com",
  "ftp://acme.com",
  "not a url",
];

describe("fetchWpApi", () => {
  it.each(INSIDE)("refuses %s before any request", async (site) => {
    await expect(fetchWpApi(site, API, { headers: AUTH })).rejects.toThrow(NOT_PUBLIC_SITE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["127.0.0.1", "10.0.0.5", "169.254.169.254", "::1", "fd12::1", "fe80::1", "::ffff:10.0.0.1"])(
    "refuses a public name that resolves to %s",
    async (address) => {
      lookup.mockResolvedValue([...PUBLIC, { address, family: 4 }]);
      await expect(fetchWpApi("https://acme.com", API)).rejects.toThrow(NOT_PUBLIC_SITE);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("a name that doesn't resolve says so", async () => {
    lookup.mockRejectedValue(new Error("getaddrinfo ENOTFOUND nope.example"));
    await expect(fetchWpApi("https://nope.example", API)).rejects.toThrow(SITE_NOT_FOUND);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks fetch not to follow redirects itself, and keeps the request as given", async () => {
    fetchMock.mockResolvedValue(ok([1]));
    const res = await fetchWpApi("https://acme.com/blog/", API, { headers: AUTH });
    expect(await res.json()).toEqual([1]);
    expect(calls()).toEqual([["https://acme.com/blog/wp-json/wp/v2/posts?per_page=5", "GET"]]);
    expect((fetchMock.mock.calls[0][1] as RequestInit).redirect).toBe("manual");
    expect(sentAuth(0)).toBe(AUTH.Authorization);
  });

  it("a login is never sent over http", async () => {
    await expect(fetchWpApi("http://acme.com", API, { headers: AUTH })).rejects.toThrow(SiteAddressError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("follows one www redirect with the login", async () => {
    fetchMock.mockResolvedValueOnce(redirect(`https://www.acme.com${API}`)).mockResolvedValueOnce(ok());
    expect((await fetchWpApi("https://acme.com", API, { headers: AUTH })).status).toBe(200);
    expect(calls().map((c) => c[0])).toEqual([`https://acme.com${API}`, `https://www.acme.com${API}`]);
    expect(sentAuth(1)).toBe(AUTH.Authorization);
  });

  it("http to https still works without a login", async () => {
    fetchMock.mockResolvedValueOnce(redirect(`https://acme.com${API}`)).mockResolvedValueOnce(ok());
    expect((await fetchWpApi("http://acme.com", API)).status).toBe(200);
    expect(calls().map((c) => c[0])).toEqual([`http://acme.com${API}`, `https://acme.com${API}`]);
  });

  it("with a login, a redirect to http goes to https instead", async () => {
    fetchMock.mockResolvedValueOnce(redirect(`http://www.acme.com${API}`)).mockResolvedValueOnce(ok());
    await fetchWpApi("https://acme.com", API, { headers: AUTH });
    expect(calls()[1][0]).toBe(`https://www.acme.com${API}`);
  });

  it.each([
    "https://evil.example/collect",
    "https://acme.com.evil.example/x",
    "https://www.acme.com:8443/wp-json",
    "https://127.0.0.1/admin",
    "http://169.254.169.254/latest",
    "//evil.example/x",
    "http://[bad",
  ])("never goes on to %s", async (to) => {
    fetchMock.mockResolvedValueOnce(redirect(to));
    await expect(fetchWpApi("https://acme.com", API, { headers: AUTH })).rejects.toThrow(SiteAddressError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("checks the redirect target's addresses too", async () => {
    lookup.mockResolvedValueOnce(PUBLIC).mockResolvedValueOnce([{ address: "10.0.0.5", family: 4 }]);
    fetchMock.mockResolvedValueOnce(redirect(`https://www.acme.com${API}`));
    await expect(fetchWpApi("https://acme.com", API, { headers: AUTH })).rejects.toThrow(NOT_PUBLIC_SITE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("one hop at most, and a redirect to itself isn't retried", async () => {
    fetchMock.mockResolvedValueOnce(redirect(`https://www.acme.com${API}`)).mockResolvedValueOnce(redirect(`https://acme.com${API}`));
    await expect(fetchWpApi("https://acme.com", API)).rejects.toThrow(SITE_REDIRECTS);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(redirect(`https://acme.com${API}`));
    await expect(fetchWpApi("https://acme.com", API)).rejects.toThrow(SITE_REDIRECTS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  describe("a write", () => {
    const POSTS = "/wp-json/wp/v2/posts";
    const write = { method: "POST", headers: AUTH, body: '{"title":"T"}' };

    it.each([301, 302, 307, 308])("%i to the same API address on the site's other name: sent there once, as a POST", async (status) => {
      fetchMock.mockResolvedValueOnce(redirect(`https://www.acme.com${POSTS}`, status)).mockResolvedValueOnce(ok({ id: 1 }));
      await fetchWpApi("https://acme.com", POSTS, write);
      expect(calls()).toEqual([[`https://acme.com${POSTS}`, "POST"], [`https://www.acme.com${POSTS}`, "POST"]]);
      expect((fetchMock.mock.calls[1][1] as RequestInit).body).toBe(write.body);
    });

    it.each([
      ["another path", `https://www.acme.com/wp-login.php`, 302],
      ["another query", `https://www.acme.com${POSTS}?x=1`, 301],
      ["303, which can mean it was handled", `https://www.acme.com${POSTS}`, 303],
      ["another host", `https://evil.example${POSTS}`, 307],
    ])("is never sent again after a redirect to %s", async (_why, to, status) => {
      fetchMock.mockResolvedValueOnce(redirect(to, status));
      await expect(fetchWpApi("https://acme.com", POSTS, write)).rejects.toThrow(SITE_REDIRECTS);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});

describe("fetchPublicPage", () => {
  it.each(INSIDE)("refuses %s before any request", async (url) => {
    await expect(fetchPublicPage(url)).rejects.toThrow(NOT_PUBLIC_SITE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a plain http page loads, and its redirects are followed across public hosts", async () => {
    fetchMock
      .mockResolvedValueOnce(redirect("https://acme.com/"))
      .mockResolvedValueOnce(redirect("https://new-name.example/home"))
      .mockResolvedValueOnce(ok("page"));
    expect((await fetchPublicPage("http://acme.com/")).status).toBe(200);
    expect(calls().map((c) => c[0])).toEqual(["http://acme.com/", "https://acme.com/", "https://new-name.example/home"]);
    expect((fetchMock.mock.calls[0][1] as RequestInit).redirect).toBe("manual");
  });

  it("a redirect to an inside address is refused", async () => {
    fetchMock.mockResolvedValueOnce(redirect("http://169.254.169.254/latest/meta-data"));
    await expect(fetchPublicPage("https://acme.com/")).rejects.toThrow(NOT_PUBLIC_SITE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops after 5 redirects", async () => {
    fetchMock.mockImplementation(async () => redirect("https://acme.com/again"));
    await expect(fetchPublicPage("https://acme.com/")).rejects.toThrow(SITE_REDIRECTS);
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("a login header stays on its own host", async () => {
    fetchMock.mockResolvedValueOnce(redirect("/next")).mockResolvedValueOnce(redirect("https://other.example/")).mockResolvedValueOnce(ok());
    await fetchPublicPage("https://acme.com/", { headers: { ...AUTH, Accept: "text/html" } });
    expect([sentAuth(0), sentAuth(1), sentAuth(2)]).toEqual([AUTH.Authorization, AUTH.Authorization, null]);
    expect(new Headers((fetchMock.mock.calls[2][1] as RequestInit).headers).get("accept")).toBe("text/html");
  });
});

describe("assertNotPrivateSite (on save)", () => {
  it("refuses inside addresses and names that resolve inside", async () => {
    await expect(assertNotPrivateSite("https://10.0.0.5")).rejects.toThrow(NOT_PUBLIC_SITE);
    lookup.mockResolvedValue([{ address: "192.168.0.9", family: 4 }]);
    await expect(assertNotPrivateSite("https://acme.com")).rejects.toThrow(NOT_PUBLIC_SITE);
  });

  it("a site that isn't up yet can still be saved", async () => {
    lookup.mockRejectedValue(new Error("ENOTFOUND"));
    await expect(assertNotPrivateSite("https://soon.example")).resolves.toBeUndefined();
  });
});
