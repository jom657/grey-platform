const lookup: jest.Mock = jest.fn(async () => [{ address: "93.184.216.34", family: 4 }]);
jest.mock("node:dns/promises", () => ({ lookup: (...a: unknown[]) => lookup(...a) }));

import {
  insertImageIntoFirstGallery,
  wpUploadMedia,
  wpAddToGallery,
  wpCreatePost,
  wpDetectSeoPlugin,
  wpSlugTaken,
  wpListPosts,
  wpListCategories,
  wpPublicList,
  wpRecentPostCards,
  wpTestConnection,
} from "@/lib/wordpress/client";

const GALLERY = `<!-- wp:paragraph --><p>Hi</p><!-- /wp:paragraph -->
<!-- wp:gallery {"linkTo":"none"} -->
<figure class="wp-block-gallery has-nested-images columns-default is-cropped"><!-- wp:image {"id":1} -->
<figure class="wp-block-image"><img src="https://x/1.jpg" alt="" class="wp-image-1"/></figure>
<!-- /wp:image --></figure>
<!-- /wp:gallery -->`;

const creds = { siteUrl: "https://site.com", username: "u", appPassword: "p w" };

describe("wordpress", () => {
  it("appends an image block inside the first gallery", () => {
    const out = insertImageIntoFirstGallery(GALLERY, { id: 9, url: "https://x/9.jpg", alt: 'Repair in "Plano"' })!;
    const gallery = out.slice(out.indexOf("<!-- wp:gallery"));
    expect(gallery.indexOf('"id":9')).toBeGreaterThan(gallery.indexOf('"id":1'));
    expect(gallery.indexOf('"id":9')).toBeLessThan(gallery.indexOf("<!-- /wp:gallery -->"));
    expect(out).toContain('alt="Repair in &quot;Plano&quot;"');
    expect(out.trimEnd().endsWith("</figure>\n<!-- /wp:gallery -->")).toBe(true);
  });

  it("returns null without a gallery block or with a legacy gallery", () => {
    expect(insertImageIntoFirstGallery("<p>none</p>", { id: 1, url: "u", alt: "" })).toBeNull();
    expect(
      insertImageIntoFirstGallery('<!-- wp:gallery {"ids":[1,2]} --><ul></ul><!-- /wp:gallery -->', { id: 1, url: "u", alt: "" })
    ).toBeNull();
  });

  it("uploads media then sets alt/caption/title with basic auth", async () => {
    const f = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 42, source_url: "https://site.com/a.jpg" }), { status: 201 }))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    const out = await wpUploadMedia(creds, Buffer.from("x"), "a.jpg", { altText: "Alt", caption: "Cap", title: "a" });
    expect(out).toEqual({ id: 42, url: "https://site.com/a.jpg" });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://site.com/wp-json/wp/v2/media");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("u:p w").toString("base64")}`);
    expect(JSON.parse(f.mock.calls[1][1]!.body as string)).toEqual({ alt_text: "Alt", caption: "Cap", title: "a" });
    f.mockRestore();
  });

  it("reports no gallery block without touching the page", async () => {
    const f = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ content: { raw: "<p>none</p>" } }), { status: 200 }));
    expect(await wpAddToGallery(creds, 5, { id: 1, url: "u", alt: "" })).toEqual({
      ok: false,
      reason: "No gallery block found on the page",
    });
    expect(f).toHaveBeenCalledTimes(1);
    f.mockRestore();
  });
});

describe("blog helpers", () => {
  const creds = { siteUrl: "https://acme.com", username: "u", appPassword: "p" };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  afterEach(() => jest.restoreAllMocks());

  it("wpCreatePost sends a published post with SEO meta and reports whether meta stuck", async () => {
    const f = jest
      .spyOn(global, "fetch")
      .mockResolvedValue(json({ id: 42, link: "https://acme.com/spring-ac/", meta: { _yoast_wpseo_metadesc: "Meta" } }));
    const out = await wpCreatePost(creds, {
      title: "T",
      slug: "spring-ac",
      html: "<p>x</p>",
      excerpt: "Meta",
      categoryId: 3,
      featuredMediaId: 9,
      seo: "yoast",
    });
    expect(out).toEqual({ id: 42, url: "https://acme.com/spring-ac/", metaSet: true, content: null });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://acme.com/wp-json/wp/v2/posts");
    expect(JSON.parse(init.body as string)).toEqual({
      status: "publish",
      title: "T",
      slug: "spring-ac",
      content: "<p>x</p>",
      excerpt: "Meta",
      categories: [3],
      featured_media: 9,
      meta: { _yoast_wpseo_metadesc: "Meta" },
    });
  });

  it("wpCreatePost returns what WordPress stored, so stripped markup can be noticed", async () => {
    jest
      .spyOn(global, "fetch")
      .mockResolvedValue(json({ id: 7, link: "https://acme.com/x/", content: { raw: "<p>no iframe</p>", rendered: "<p>r</p>" } }));
    const out = await wpCreatePost(creds, { title: "T", slug: "x", html: "<iframe></iframe>", excerpt: "M", seo: null });
    expect(out.content).toBe("<p>no iframe</p>");
  });

  it("wpCreatePost reports metaSet=false when WordPress drops the meta key", async () => {
    jest.spyOn(global, "fetch").mockResolvedValue(json({ id: 1, link: "https://acme.com/a/", meta: {} }));
    const out = await wpCreatePost(creds, { title: "T", slug: "a", html: "", excerpt: "M", seo: "rankmath" });
    expect(out.metaSet).toBe(false);
  });

  it("wpCreatePost without an SEO plugin counts the excerpt as the meta", async () => {
    jest.spyOn(global, "fetch").mockResolvedValue(json({ id: 1, link: "https://acme.com/a/" }));
    expect((await wpCreatePost(creds, { title: "T", slug: "a", html: "", excerpt: "M", seo: null })).metaSet).toBe(true);
  });

  it("wpDetectSeoPlugin reads the REST namespaces", async () => {
    jest.spyOn(global, "fetch").mockResolvedValue(json({ namespaces: ["wp/v2", "yoast/v1"] }));
    expect(await wpDetectSeoPlugin(creds)).toBe("yoast");
  });

  it("wpSlugTaken checks any status", async () => {
    const f = jest.spyOn(global, "fetch").mockResolvedValue(json([{ id: 1 }]));
    expect(await wpSlugTaken(creds, "a b")).toBe(true);
    expect((f.mock.calls[0] as [string])[0]).toBe(
      "https://acme.com/wp-json/wp/v2/posts?slug=a%20b&status=publish,draft,pending,private,future&context=edit"
    );
  });

  it("wpListPosts maps title + link", async () => {
    jest
      .spyOn(global, "fetch")
      .mockResolvedValue(json([{ id: 1, slug: "a", link: "https://acme.com/a/", title: { rendered: "A &amp; B" } }]));
    expect(await wpListPosts(creds, 5)).toEqual([{ id: 1, slug: "a", url: "https://acme.com/a/", title: "A & B" }]);
  });
});

// Every call goes through the address guard (site-guard.test.ts covers the guard itself).
describe("only public websites", () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const redirect = (location: string) => new Response(null, { status: 301, headers: { location } });
  const at = (siteUrl: string) => ({ siteUrl, username: "u", appPassword: "p" });
  const CALLS: [string, (site: string) => Promise<unknown>][] = [
    ["wpListPosts", (s) => wpListPosts(at(s))],
    ["wpListCategories", (s) => wpListCategories(at(s))],
    ["wpSlugTaken", (s) => wpSlugTaken(at(s), "a")],
    ["wpDetectSeoPlugin", (s) => wpDetectSeoPlugin(at(s))],
    ["wpCreatePost", (s) => wpCreatePost(at(s), { title: "T", slug: "a", html: "", excerpt: "", seo: null })],
    ["wpUploadMedia", (s) => wpUploadMedia(at(s), Buffer.from("x"), "a.jpg", { altText: "", caption: "", title: "" })],
    ["wpRecentPostCards", (s) => wpRecentPostCards(s)],
    ["wpPublicList", (s) => wpPublicList(s, "pages")],
  ];
  let f: jest.SpyInstance;
  beforeEach(() => {
    f = jest.spyOn(global, "fetch").mockImplementation(async () => json([]));
  });
  afterEach(() => jest.restoreAllMocks());

  it.each(CALLS)("%s refuses an inside address without a request", async (_name, call) => {
    await expect(call("https://10.0.0.5")).rejects.toThrow(/can't be used/);
    lookup.mockResolvedValueOnce([{ address: "127.0.0.1", family: 4 }]);
    await expect(call("https://acme.com")).rejects.toThrow(/can't be used/);
    expect(f).not.toHaveBeenCalled();
  });

  it.each(CALLS)("%s never goes on to another host", async (_name, call) => {
    f.mockImplementation(async () => redirect("https://evil.example/collect"));
    await expect(call("https://acme.com")).rejects.toThrow(/different address/);
    expect(f.mock.calls.map(([url]) => new URL(String(url)).host)).toEqual(["acme.com"]);
  });

  it("the login follows a www redirect, so the connection test works there", async () => {
    f.mockResolvedValueOnce(redirect("https://www.acme.com/wp-json/wp/v2/users/me?context=edit")).mockResolvedValueOnce(json({ name: "Ed" }));
    expect(await wpTestConnection(at("https://acme.com"))).toEqual({ ok: true, user: "Ed" });
    expect((f.mock.calls[1][1].headers as Record<string, string>).Authorization).toMatch(/^Basic /);
  });

  it("a failed connection test says what is wrong with the address in plain words", async () => {
    expect(await wpTestConnection(at("https://169.254.169.254"))).toEqual({
      ok: false,
      error: "That address can't be used. Enter the website's public address, like https://example.com",
    });
  });
});
