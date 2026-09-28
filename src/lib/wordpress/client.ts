// Minimal WordPress REST client (application-password Basic auth). Used by the
// photo automation to add optimized photos to a client's media library and
// the first Gutenberg gallery on a chosen page. Never restructures a page:
// no modern gallery block → we leave the page alone and report it.

export type WpCreds = { siteUrl: string; username: string; appPassword: string };

function headers(creds: WpCreds, extra: Record<string, string> = {}): Record<string, string> {
  return {
    Authorization: `Basic ${Buffer.from(`${creds.username}:${creds.appPassword}`).toString("base64")}`,
    ...extra,
  };
}

async function wpFetch(
  creds: WpCreds,
  path: string,
  init: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {}
) {
  const res = await fetch(`${creds.siteUrl}/wp-json/wp/v2${path}`, {
    ...init,
    headers: headers(creds, init.headers ?? {}),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`WordPress ${res.status}: ${body.slice(0, 200)}`);
  }
  return res;
}

const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** Insert an image block as the last item of the page's first (WP 5.9+) gallery. null = no such gallery. */
export function insertImageIntoFirstGallery(raw: string, img: { id: number; url: string; alt: string }): string | null {
  const open = raw.indexOf("<!-- wp:gallery");
  if (open === -1) return null;
  const openEnd = raw.indexOf("-->", open);
  if (/"ids"\s*:/.test(raw.slice(open, openEnd))) return null; // legacy (pre-5.9) gallery
  const close = raw.indexOf("<!-- /wp:gallery -->", open);
  if (close === -1) return null;
  const figureClose = raw.lastIndexOf("</figure>", close);
  if (figureClose <= openEnd) return null;
  const block =
    `<!-- wp:image {"id":${img.id},"sizeSlug":"large","linkDestination":"none"} -->\n` +
    `<figure class="wp-block-image size-large"><img src="${escAttr(img.url)}" alt="${escAttr(img.alt)}" class="wp-image-${img.id}"/></figure>\n` +
    `<!-- /wp:image -->`;
  return raw.slice(0, figureClose) + block + raw.slice(figureClose);
}

export async function wpUploadMedia(
  creds: WpCreds,
  bytes: Buffer,
  filename: string,
  meta: { altText: string; caption: string; title: string }
): Promise<{ id: number; url: string }> {
  const res = await wpFetch(creds, "/media", {
    method: "POST",
    headers: { "Content-Type": "image/jpeg", "Content-Disposition": `attachment; filename="${filename}"` },
    body: new Uint8Array(bytes),
  });
  const j = (await res.json()) as { id: number; source_url: string };
  await wpFetch(creds, `/media/${j.id}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ alt_text: meta.altText, caption: meta.caption, title: meta.title }),
  });
  return { id: j.id, url: j.source_url };
}

export async function wpAddToGallery(
  creds: WpCreds,
  pageId: number,
  img: { id: number; url: string; alt: string }
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const page = (await (await wpFetch(creds, `/pages/${pageId}?context=edit`)).json()) as { content?: { raw?: string } };
  const next = insertImageIntoFirstGallery(page.content?.raw ?? "", img);
  if (!next) return { ok: false, reason: "No gallery block found on the page" };
  await wpFetch(creds, `/pages/${pageId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: next }),
  });
  return { ok: true };
}

export async function wpTestConnection(
  creds: WpCreds,
  pageId?: number | null
): Promise<{ ok: true; user: string; pageTitle?: string } | { ok: false; error: string }> {
  try {
    const me = (await (await wpFetch(creds, "/users/me?context=edit")).json()) as { name?: string };
    if (!pageId) return { ok: true, user: me.name ?? creds.username };
    const page = (await (await wpFetch(creds, `/pages/${pageId}?context=edit`)).json()) as {
      title?: { raw?: string };
      content?: { raw?: string };
    };
    if (!insertImageIntoFirstGallery(page.content?.raw ?? "", { id: 0, url: "", alt: "" }))
      return { ok: false, error: `Connected, but page ${pageId} has no gallery block` };
    return { ok: true, user: me.name ?? creds.username, pageTitle: page.title?.raw };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
