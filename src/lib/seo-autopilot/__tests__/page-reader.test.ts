jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));

const lookup: jest.Mock = jest.fn(async () => [{ address: "93.184.216.34", family: 4 }]);
jest.mock("node:dns/promises", () => ({ lookup: (...a: unknown[]) => lookup(...a) }));

import { parsePageHead, detectSeoPluginFromHtml, readPage } from "@/lib/seo-autopilot/page-reader";

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
});

function mockFetchSequence(responses: { status: number; body: string; json?: unknown }[]) {
  const fn = jest.fn();
  for (const r of responses) {
    fn.mockResolvedValueOnce({
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      text: async () => r.body,
      json: async () => r.json ?? JSON.parse(r.body),
    });
  }
  global.fetch = fn as unknown as typeof fetch;
  return fn;
}

const PAGE = `<html><head><title>Plumbing | Acme</title><meta name="description" content="We fix pipes">
  <meta name="robots" content="noindex, follow"><link rel="canonical" href="https://acme.com/x">
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"LocalBusiness","name":"Acme"}</script>
  <script type="application/ld+json">{bad json</script></head>
  <body><h1>Plumbing</h1><p>We fix pipes fast.</p><h2>Frequently asked questions</h2><script>var x=1</script></body></html>`;

describe("parsePageHead", () => {
  test("reads title, meta, JSON-LD, noindex, canonical", () => {
    const h = parsePageHead(PAGE);
    expect(h.title).toBe("Plumbing | Acme");
    expect(h.metaDescription).toBe("We fix pipes");
    expect(h.noindex).toBe(true);
    expect(h.canonical).toBe("https://acme.com/x");
    expect(h.jsonLd).toEqual([{ "@context": "https://schema.org", "@type": "LocalBusiness", name: "Acme" }]);
    expect(h.jsonLdErrors).toHaveLength(1);
  });
  test("visible text excludes scripts and the head; Q&A detected", () => {
    const h = parsePageHead(PAGE);
    expect(h.text).toContain("We fix pipes fast.");
    expect(h.text).not.toContain("var x");
    expect(h.hasQa).toBe(true);
    expect(h.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });
  test("no meta / no robots → nulls and indexable", () => {
    const h = parsePageHead("<html><head><title> T </title></head><body>x</body></html>");
    expect(h.title).toBe("T");
    expect(h.metaDescription).toBeNull();
    expect(h.noindex).toBe(false);
    expect(h.canonical).toBeNull();
  });
});

describe("detectSeoPluginFromHtml", () => {
  test("yoast", () => expect(detectSeoPluginFromHtml("<!-- This site is optimized with the Yoast SEO plugin v21 -->")).toBe("yoast"));
  test("rankmath", () => expect(detectSeoPluginFromHtml('<!-- Search Engine Optimization by Rank Math - https://rankmath.com/ -->')).toBe("rankmath"));
  test("none", () => expect(detectSeoPluginFromHtml("<html></html>")).toBeNull());
});

describe("readPage", () => {
  test("ok page", async () => {
    mockFetchSequence([{ status: 200, body: PAGE }]);
    const r = await readPage("https://acme.com/x");
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.head.title).toBe("Plumbing | Acme");
  });
  test("bot-check page → blocked, never ok", async () => {
    mockFetchSequence([{ status: 200, body: "<html><head><title>Just a moment...</title></head></html>" }]);
    expect((await readPage("https://acme.com/")).status).toBe("blocked");
  });
  test("blocked + matching WP creds → head from yoast_head", async () => {
    const fetchFn = mockFetchSequence([
      { status: 403, body: "denied" },
      { status: 200, body: "[]", json: [] },
      {
        status: 200,
        body: "",
        json: [{ yoast_head: '<title>From WP</title><meta name="description" content="wp meta">', content: { rendered: "<p>Body</p>" } }],
      },
    ]);
    const r = await readPage("https://www.acme.com/water-heater/", {
      wp: { siteUrl: "https://acme.com", username: "u", appPassword: "p" },
    });
    expect(r.status).toBe("ok");
    if (r.status === "ok") {
      expect(r.source).toBe("wp");
      expect(r.head.title).toBe("From WP");
      expect(r.head.metaDescription).toBe("wp meta");
      expect(r.head.text).toContain("Body");
    }
    expect(String(fetchFn.mock.calls[1][0])).toContain("/wp-json/wp/v2/pages?slug=water-heater");
  });
  test("blocked + WP item without yoast_head → blocked (no head, can't judge schema)", async () => {
    mockFetchSequence([
      { status: 403, body: "denied" },
      { status: 200, body: "", json: [{ content: { rendered: "<p>Body</p>" } }] },
    ]);
    const r = await readPage("https://acme.com/water-heater", { wp: { siteUrl: "https://acme.com", username: "u", appPassword: "p" } });
    expect(r.status).toBe("blocked");
  });
  test("blocked home page + WP creds → blocked (can't tell which page is the front page)", async () => {
    const f = mockFetchSequence([{ status: 403, body: "denied" }]);
    expect((await readPage("https://acme.com/", { wp: { siteUrl: "https://acme.com", username: "u", appPassword: "p" } })).status).toBe("blocked");
    expect(f).toHaveBeenCalledTimes(1);
  });
  test("WP fallback reads are marked source wp; direct reads source page", async () => {
    mockFetchSequence([{ status: 200, body: PAGE }]);
    const direct = await readPage("https://acme.com/x");
    expect(direct.status === "ok" && direct.source).toBe("page");
  });
  test("non-HTML responses are errors, not pages", async () => {
    const fn = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: (h: string) => (h.toLowerCase() === "content-type" ? "application/pdf" : null) },
      text: async () => "%PDF-1.7",
    });
    global.fetch = fn as unknown as typeof fetch;
    expect(await readPage("https://acme.com/brochure.pdf")).toEqual({ status: "error", httpStatus: null });
  });
  test("blocked + WP creds for another host → blocked", async () => {
    mockFetchSequence([{ status: 403, body: "denied" }]);
    const r = await readPage("https://acme.com/x", { wp: { siteUrl: "https://other.com", username: "u", appPassword: "p" } });
    expect(r.status).toBe("blocked");
  });
  test("404 → error", async () => {
    mockFetchSequence([{ status: 404, body: "nope" }]);
    expect(await readPage("https://acme.com/gone")).toEqual({ status: "error", httpStatus: 404 });
  });
  test("network failure → error with null status", async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error("ECONNRESET")) as unknown as typeof fetch;
    expect(await readPage("https://acme.com/")).toEqual({ status: "error", httpStatus: null });
  });
  test("an inside address, or a page that redirects to one, is an error and never read", async () => {
    const f = mockFetchSequence([]);
    expect(await readPage("http://169.254.169.254/latest")).toEqual({ status: "error", httpStatus: null });
    lookup.mockResolvedValueOnce([{ address: "10.0.0.5", family: 4 }]);
    expect(await readPage("https://acme.com/")).toEqual({ status: "error", httpStatus: null });
    expect(f).not.toHaveBeenCalled();
    f.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "http://127.0.0.1:6379/" } }));
    expect(await readPage("https://acme.com/")).toEqual({ status: "error", httpStatus: null });
    expect(f).toHaveBeenCalledTimes(1);
  });
  test("http to https and www redirects are still read", async () => {
    const f = jest
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 301, headers: { location: "https://acme.com/x" } }))
      .mockResolvedValueOnce(new Response(null, { status: 301, headers: { location: "https://www.acme.com/x" } }))
      .mockResolvedValueOnce(new Response(PAGE, { status: 200, headers: { "content-type": "text/html" } }));
    global.fetch = f as unknown as typeof fetch;
    expect((await readPage("http://acme.com/x")).status).toBe("ok");
    expect(f).toHaveBeenCalledTimes(3);
  });
  test("the WordPress fallback never sends the login to another host", async () => {
    const f = jest
      .fn()
      .mockResolvedValueOnce(new Response("denied", { status: 403, headers: { "content-type": "text/html" } }))
      .mockImplementation(async () => new Response(null, { status: 302, headers: { location: "https://evil.example/" } }));
    global.fetch = f as unknown as typeof fetch;
    expect((await readPage("https://acme.com/x", { wp: { siteUrl: "https://acme.com", username: "u", appPassword: "p" } })).status).toBe("blocked");
    expect(f.mock.calls.every(([url]) => new URL(String(url)).host === "acme.com")).toBe(true);
  });
});
