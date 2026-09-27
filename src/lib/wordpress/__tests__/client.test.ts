import { insertImageIntoFirstGallery, wpUploadMedia, wpAddToGallery } from "@/lib/wordpress/client";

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
