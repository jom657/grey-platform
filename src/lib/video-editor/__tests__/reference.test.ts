jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { blogPost: { findFirst: jest.fn(), findUnique: jest.fn() }, blogAutomationConfig: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/blog/config", () => ({ getBlogWpCreds: jest.fn(() => null) }));

import prisma from "@/lib/prisma";
import { getBlogWpCreds } from "@/lib/blog/config";
import { htmlToText, looksBlocked, readBlogPostReference, readReferencePage, urlVariants } from "@/lib/video-editor/reference";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const URL_ = "https://prestigegaragedoorservices.com/garage-door-sensor-not-working/";
const ARTICLE = `<h2>Why sensors fail</h2><p>Dirt &amp; sun glare.</p><ul><li>Clean the lens</li><li>Align them</li></ul>
<img src="https://prestigegaragedoorservices.com/wp-content/uploads/sensor.jpg"><img src="data:image/gif;base64,xx"><script>evil()</script>`;
const res = (status: number, body: string | object) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": typeof body === "string" ? "text/html" : "application/json" } });

beforeEach(() => {
  jest.clearAllMocks();
  db.blogPost.findFirst.mockResolvedValue(null);
  db.blogAutomationConfig.findUnique.mockResolvedValue(null);
});

it("turns article HTML into readable text with headings and bullets, no scripts", () => {
  expect(htmlToText(ARTICLE)).toBe("## Why sensors fail\n\nDirt & sun glare.\n\n- Clean the lens\n- Align them");
});

it("recognises captcha and bot-check pages", () => {
  expect(looksBlocked(200, '<html><script src="/.well-known/sgcaptcha/?r=x"></script></html>')).toBe(true);
  expect(looksBlocked(202, "<html></html>")).toBe(true);
  expect(looksBlocked(403, "Forbidden")).toBe(true);
  expect(looksBlocked(200, "<title>Just a moment...</title>")).toBe(true);
  expect(looksBlocked(200, `<article>${ARTICLE}</article>`)).toBe(false);
});

it("matches a URL with or without www, trailing slash or https", () => {
  expect(urlVariants("https://www.acme.com/post/")).toEqual(
    expect.arrayContaining(["https://www.acme.com/post/", "https://acme.com/post", "http://acme.com/post/", "https://www.acme.com/post"])
  );
});

it("uses our own blog post first, with no network call", async () => {
  db.blogPost.findFirst.mockResolvedValue({ title: "Sensors", html: ARTICLE, wpUrl: URL_ });
  const fetchFn = jest.fn();
  const page = await readReferencePage(URL_, "c1", fetchFn);
  expect(page).toMatchObject({ via: "blog-post", title: "Sensors" });
  expect(page!.text).toContain("## Why sensors fail");
  expect(page!.images).toEqual(["https://prestigegaragedoorservices.com/wp-content/uploads/sensor.jpg"]);
  expect(fetchFn).not.toHaveBeenCalled();
});

it("then the site's WordPress API by slug", async () => {
  const fetchFn = jest.fn(async (u: string) =>
    u.includes("/wp-json/wp/v2/posts?slug=garage-door-sensor-not-working")
      ? res(200, [{ title: { rendered: "Garage Door Sensors Not Working?" }, content: { rendered: ARTICLE }, link: URL_ }])
      : res(403, "nope")
  );
  const page = await readReferencePage(URL_, null, fetchFn);
  expect(page).toMatchObject({ via: "wordpress", title: "Garage Door Sensors Not Working?" });
});

it("sends the client's WordPress login when its site matches", async () => {
  db.blogAutomationConfig.findUnique.mockResolvedValue({ wpSiteUrl: "https://prestigegaragedoorservices.com" });
  (getBlogWpCreds as jest.Mock).mockReturnValue({ siteUrl: "https://prestigegaragedoorservices.com", username: "u", appPassword: "p" });
  const fetchFn = jest.fn(async () => res(200, [{ title: { rendered: "T" }, content: { rendered: ARTICLE }, link: URL_ }]));
  await readReferencePage(URL_, "c1", fetchFn);
  const init = (fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1];
  expect((init.headers as Record<string, string>).Authorization).toMatch(/^Basic /);
});

it("then the page itself, unless it's a bot check", async () => {
  const page = `<html><head><title>Sensor guide</title></head><body><nav>Menu</nav><article>${ARTICLE}</article></body></html>`;
  const ok = jest.fn(async (u: string) => (u.includes("/wp-json/") ? res(404, "{}") : res(200, page)));
  expect(await readReferencePage(URL_, null, ok)).toMatchObject({ via: "page", title: "Sensor guide" });
});

const JINA = `Title: Garage Door Sensors Not Working?

URL Source: ${URL_}

Markdown Content:
## Why sensors fail

Dirt and sun glare block the beam. ![Sensor](https://prestigegaragedoorservices.com/wp-content/uploads/sensor.jpg)

*   Clean the lens
*   Align them`;

it("finally a reader service (its own servers) when the site blocks ours", async () => {
  const fetchFn = jest.fn(async (u: string) => {
    if (u.startsWith("https://r.jina.ai/")) return res(200, JINA);
    return u.includes("/wp-json/") ? res(403, "{}") : res(202, "<script>sgcaptcha</script>");
  });
  const page = await readReferencePage(URL_, null, fetchFn);
  expect(fetchFn).toHaveBeenCalledWith(`https://r.jina.ai/${URL_}`, expect.anything());
  expect(page).toMatchObject({ via: "reader", title: "Garage Door Sensors Not Working?" });
  expect(page!.text).toContain("## Why sensors fail");
  expect(page!.text).toContain("Clean the lens");
  expect(page!.text).not.toContain("![");
  expect(page!.images).toEqual(["https://prestigegaragedoorservices.com/wp-content/uploads/sensor.jpg"]);
});

it("returns null when even the reader gets a bot check", async () => {
  const blocked = jest.fn(async (u: string) =>
    u.startsWith("https://r.jina.ai/") ? res(200, "Title: Just a moment...\n\nMarkdown Content:\nsgcaptcha challenge") : res(202, "<script>sgcaptcha</script>")
  );
  expect(await readReferencePage(URL_, null, blocked)).toBeNull();
});

it("survives network errors and caps the text", async () => {
  expect(await readReferencePage(URL_, null, jest.fn(async () => Promise.reject(new Error("ECONNRESET"))))).toBeNull();
  db.blogPost.findFirst.mockResolvedValue({ title: "Long", html: `<p>${"word ".repeat(10_000)}</p>`, wpUrl: URL_ });
  expect((await readReferencePage(URL_, "c1", jest.fn()))!.text.length).toBeLessThanOrEqual(15_001);
});

describe("readBlogPostReference", () => {
  it("reads a linked post that isn't on WordPress yet", async () => {
    db.blogPost.findUnique.mockResolvedValue({ title: "Toilet keeps running", html: "<h2>Check the flapper</h2><p>A worn flapper lets water leak into the bowl all day long.</p>" });
    const p = await readBlogPostReference("post1");
    expect(p).toMatchObject({ title: "Toilet keeps running", via: "blog-post", url: "" });
    expect(p!.text).toContain("Check the flapper");
  });
  it("returns null for an unknown post", async () => {
    db.blogPost.findUnique.mockResolvedValue(null);
    expect(await readBlogPostReference("nope")).toBeNull();
  });
});
