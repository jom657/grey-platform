jest.mock("node:dns/promises", () => ({ lookup: jest.fn(async () => [{ address: "93.184.216.34", family: 4 }]) }));
import { findLogo, detectBrandFromSite, type FetchFn } from "@/lib/video-editor/brand-detect";

const base = "https://acme-roofing.com";

test("JSON-LD Organization.logo wins", () => {
  const html = `<script type="application/ld+json">{"@type":"Organization","logo":"/wp-content/logo.png"}</script>
    <header><img class="custom-logo" src="/other.png"></header>`;
  expect(findLogo(html, base)).toBe("https://acme-roofing.com/wp-content/logo.png");
});

test("JSON-LD logo as an ImageObject inside @graph", () => {
  const html = `<script type="application/ld+json">{"@graph":[{"@type":"WebSite"},{"@type":"LocalBusiness","logo":{"@type":"ImageObject","url":"https://cdn.x/acme.png"}}]}</script>`;
  expect(findLogo(html, base)).toBe("https://cdn.x/acme.png");
});

test("custom-logo img in the header", () => {
  expect(findLogo(`<header><a><img class="custom-logo" src="https://cdn.x/acme.svg"></a></header>`, base)).toBe("https://cdn.x/acme.svg");
});

test("badge images are skipped", () => {
  const html = `<header><img class="site-logo" src="/google-guaranteed-badge.png" alt="Google Guaranteed"><img class="site-logo" src="/acme.png"></header>`;
  expect(findLogo(html, base)).toBe("https://acme-roofing.com/acme.png");
});

test("apple-touch-icon is the last resort; nothing → null", () => {
  expect(findLogo(`<link rel="apple-touch-icon" href="/icon-180.png">`, base)).toBe("https://acme-roofing.com/icon-180.png");
  expect(findLogo(`<p>hi</p>`, base)).toBeNull();
});

const res = (body: string, status = 200) => new Response(body, { status });

test("reads Elementor colours + logo from the home page", async () => {
  const fetchFn: FetchFn = jest.fn(async () =>
    res(`<style>:root{--e-global-color-primary:#0A2342;--e-global-color-accent:#C9A227}</style><header><img class="custom-logo" src="/l.png"></header>`)
  );
  expect(await detectBrandFromSite("acme-roofing.com", fetchFn)).toEqual({ colors: ["#0A2342", "#C9A227"], logoUrl: "https://acme-roofing.com/l.png" });
});

test("blocked home page falls back to Jina with HTML return format", async () => {
  const fetchFn = jest
    .fn()
    .mockResolvedValueOnce(res("<title>Just a moment...</title>", 403))
    .mockResolvedValueOnce(res(`<meta name="theme-color" content="#123456">`));
  const out = await detectBrandFromSite(base, fetchFn);
  expect(fetchFn.mock.calls[1][0]).toBe(`https://r.jina.ai/${base}`);
  expect((fetchFn.mock.calls[1][1]?.headers as Record<string, string>)["X-Return-Format"]).toBe("html");
  expect(out?.colors).toEqual(["#123456"]);
});

test("unreadable site → null, no throw", async () => {
  const fetchFn: FetchFn = jest.fn(async () => {
    throw new Error("ECONNRESET");
  });
  await expect(detectBrandFromSite(base, fetchFn)).resolves.toBeNull();
});

test("page read but nothing found → null", async () => {
  await expect(detectBrandFromSite(base, jest.fn(async () => res("<p>plain</p>")))).resolves.toBeNull();
});

test("WordPress's default palette is ignored; Elementor colours first, theme-color last", async () => {
  const core = [
    ["black", "#000000"], ["cyan-bluish-gray", "#abb8c3"], ["white", "#ffffff"], ["pale-pink", "#f78da7"],
    ["vivid-red", "#cf2e2e"], ["luminous-vivid-orange", "#ff6900"], ["luminous-vivid-amber", "#fcb900"],
    ["light-green-cyan", "#7bdcb5"], ["vivid-green-cyan", "#00d084"], ["pale-cyan-blue", "#8ed1fc"],
    ["vivid-cyan-blue", "#0693e3"], ["vivid-purple", "#9b51e0"],
  ].map(([n, h]) => `--wp--preset--color--${n}:${h};`).join("");
  const home = `<meta name="theme-color" content="#111111"><style>:root{${core}--wp--preset--color--brand-navy:#14213D}</style>
    <link rel="stylesheet" href="/wp-content/uploads/elementor/css/post-7.css">`;
  const fetchFn = jest.fn(async (url: string) =>
    res(url.endsWith("post-7.css") ? `:root{--e-global-color-primary:#0A2342;--e-global-color-accent:#C9A227;--e-global-color-text:#333333}` : home)
  );
  expect((await detectBrandFromSite(base, fetchFn))?.colors).toEqual(["#0A2342", "#C9A227", "#14213D", "#111111"]);
});

test("stylesheets are not fetched when colours aren't wanted, and never through Jina", async () => {
  const fetchFn = jest.fn(async (url: string) =>
    url.includes("r.jina.ai") ? res("") : url.endsWith(".css") ? res("", 404) : res(`<header><img class="custom-logo" src="/l.png"></header><link rel="stylesheet" href="/wp-content/themes/x/style.css">`)
  );
  const out = await detectBrandFromSite(base, fetchFn, { colors: false });
  expect(out?.logoUrl).toBe("https://acme-roofing.com/l.png");
  expect(fetchFn.mock.calls.map((c) => c[0])).toEqual([base]);
  fetchFn.mockClear();
  await detectBrandFromSite(base, fetchFn);
  expect(fetchFn.mock.calls.some((c) => String(c[0]).startsWith("https://r.jina.ai/") && String(c[0]).endsWith(".css"))).toBe(false);
});

test("Elementor's untouched starter-kit colours are not a brand", async () => {
  const kit = `:root{--e-global-color-primary:#6EC1E4;--e-global-color-secondary:#54595F;--e-global-color-text:#7A7A7A;--e-global-color-accent:#61CE70}`;
  const fetchFn = jest.fn(async () => res(`<style>${kit}</style><header><img class="custom-logo" src="/l.png"></header>`));
  const out = await detectBrandFromSite(base, fetchFn);
  expect(out?.colors).toEqual([]);
  expect(out?.logoUrl).toBe("https://acme-roofing.com/l.png");
});

test("a site that customised one kit colour keeps its own colours only", async () => {
  const kit = `:root{--e-global-color-primary:#0A2342;--e-global-color-secondary:#54595F;--e-global-color-accent:#61CE70}`;
  const out = await detectBrandFromSite(base, jest.fn(async () => res(`<style>${kit}</style>`)));
  expect(out?.colors).toEqual(["#0A2342"]);
});
