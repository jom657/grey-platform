import { assertOutboundAllowed } from "@/lib/platform/outbound";
import { fetchWpApi } from "@/lib/wordpress/site-guard";
// Minimal WordPress REST client (application-password Basic auth). Used by the
// photo automation (media library + the first Gutenberg gallery on a chosen
// page) and the blog automation (live posts). Never restructures a page:
// no modern gallery block → we leave the page alone and report it.
// Every request goes through fetchWpApi (public websites only, same-site redirects only):
// the site address is typed by agencies. Never call fetch here.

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
  if ((init.method ?? "GET").toUpperCase() !== "GET") assertOutboundAllowed("wordpress", creds.siteUrl);
  const res = await fetchWpApi(creds.siteUrl, `/wp-json/wp/v2${path}`, {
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
  meta: { altText: string; caption: string; title: string },
  contentType = "image/jpeg"
): Promise<{ id: number; url: string }> {
  const res = await wpFetch(creds, "/media", {
    method: "POST",
    headers: { "Content-Type": contentType, "Content-Disposition": `attachment; filename="${filename}"` },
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

const decodeEntities = (s: string) =>
  s
    .replace(/&#8217;/g, "'")
    .replace(/&#8211;|&#8212;/g, "-")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

export async function wpListPosts(
  creds: WpCreds,
  n = 20
): Promise<{ id: number; title: string; url: string; slug: string }[]> {
  const res = await wpFetch(creds, `/posts?per_page=${n}&orderby=date&order=desc&_fields=id,slug,link,title`);
  const rows = (await res.json()) as { id: number; slug: string; link: string; title?: { rendered?: string } }[];
  return rows.map((r) => ({ id: r.id, slug: r.slug, url: r.link, title: decodeEntities(r.title?.rendered ?? "") }));
}

type EmbeddedMedia = { source_url?: string; media_details?: { sizes?: Record<string, { source_url?: string }> } };

/**
 * The site's latest posts with their featured image (public REST API, no login),
 * for the blog template's "Related Reading" cards. Non-WordPress sites return [].
 */
export async function wpRecentPostCards(siteUrl: string, n = 30): Promise<{ title: string; url: string; image: string | null }[]> {
  const res = await fetchWpApi(
    siteUrl,
    `/wp-json/wp/v2/posts?per_page=${n}&orderby=date&order=desc&_embed=wp:featuredmedia&_fields=link,title,_links,_embedded`,
    { signal: AbortSignal.timeout(15_000) }
  );
  if (!res.ok) return [];
  const rows = (await res.json()) as {
    link?: string;
    title?: { rendered?: string };
    _embedded?: { "wp:featuredmedia"?: EmbeddedMedia[] };
  }[];
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((r) => r.link)
    .map((r) => {
      const m = r._embedded?.["wp:featuredmedia"]?.[0];
      const sizes = m?.media_details?.sizes ?? {};
      const image = sizes.medium_large?.source_url ?? sizes.large?.source_url ?? sizes.medium?.source_url ?? m?.source_url ?? null;
      return { url: r.link!, title: decodeEntities(r.title?.rendered ?? ""), image };
    });
}

/**
 * Published pages or posts from the site's PUBLIC REST API (no login needed), up
 * to 300. Lets the blog agent link to real URLs and spot a service page that
 * already owns a keyword. Non-WordPress sites just return [].
 */
export async function wpPublicList(siteUrl: string, type: "pages" | "posts"): Promise<{ title: string; url: string }[]> {
  const out: { title: string; url: string }[] = [];
  for (let page = 1; page <= 3; page++) {
    const res = await fetchWpApi(siteUrl, `/wp-json/wp/v2/${type}?per_page=100&page=${page}&_fields=link,title`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) break;
    const rows = (await res.json()) as { link?: string; title?: { rendered?: string } }[];
    if (!Array.isArray(rows)) break;
    for (const r of rows) if (r.link) out.push({ url: r.link, title: decodeEntities(r.title?.rendered ?? "") });
    if (rows.length < 100) break;
  }
  return out;
}

export async function wpSlugTaken(creds: WpCreds, slug: string): Promise<boolean> {
  const res = await wpFetch(
    creds,
    `/posts?slug=${encodeURIComponent(slug)}&status=publish,draft,pending,private,future&context=edit`
  );
  return ((await res.json()) as unknown[]).length > 0;
}

export async function wpListCategories(creds: WpCreds): Promise<{ id: number; name: string }[]> {
  const res = await wpFetch(creds, "/categories?per_page=100&_fields=id,name");
  return ((await res.json()) as { id: number; name: string }[]).map((c) => ({ id: c.id, name: decodeEntities(c.name) }));
}

/** Yoast / RankMath register REST namespaces; the root index lists them. */
export async function wpDetectSeoPlugin(creds: WpCreds): Promise<"yoast" | "rankmath" | null> {
  const res = await fetchWpApi(creds.siteUrl, "/wp-json/", { headers: headers(creds), signal: AbortSignal.timeout(15_000) });
  if (!res.ok) return null;
  const ns = ((await res.json()) as { namespaces?: string[] }).namespaces ?? [];
  if (ns.some((n) => n.startsWith("yoast/"))) return "yoast";
  if (ns.some((n) => n.startsWith("rankmath/"))) return "rankmath";
  return null;
}

const SEO_META_KEY = { yoast: "_yoast_wpseo_metadesc", rankmath: "rank_math_description" } as const;

/**
 * Create a live post. The meta description always goes in the excerpt; with an
 * SEO plugin it is also sent as that plugin's meta key. WordPress silently drops
 * meta keys that aren't REST-registered, so `metaSet` reports whether it stuck.
 */
export async function wpCreatePost(
  creds: WpCreds,
  input: {
    title: string;
    slug: string;
    html: string;
    excerpt: string;
    categoryId?: number | null;
    featuredMediaId?: number | null;
    seo: "yoast" | "rankmath" | null;
  }
): Promise<{ id: number; url: string; metaSet: boolean; content: string | null }> {
  const body: Record<string, unknown> = {
    status: "publish",
    title: input.title,
    slug: input.slug,
    content: input.html,
    excerpt: input.excerpt,
  };
  if (input.categoryId) body.categories = [input.categoryId];
  if (input.featuredMediaId) body.featured_media = input.featuredMediaId;
  const metaKey = input.seo ? SEO_META_KEY[input.seo] : null;
  if (metaKey) body.meta = { [metaKey]: input.excerpt };
  const res = await wpFetch(creds, "/posts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = (await res.json()) as {
    id: number;
    link: string;
    meta?: Record<string, unknown>;
    content?: { raw?: string; rendered?: string };
  };
  const metaSet = !metaKey || j.meta?.[metaKey] === input.excerpt;
  // What WordPress actually stored (a create responds in edit context): lets callers
  // notice markup the site stripped, e.g. iframes for users without unfiltered_html.
  return { id: j.id, url: j.link, metaSet, content: j.content?.raw ?? j.content?.rendered ?? null };
}

/**
 * Create a draft post or page (agency agent deliverables). Nothing is published: the agency
 * reviews it in WordPress. Goes through wpFetch, so the outbound guard applies (refused under
 * `off`, allowlist-only under `test`; WordPress has no agent carve-out).
 */
export async function wpCreateDraft(
  creds: WpCreds,
  input: { type: "post" | "page"; title: string; html: string }
): Promise<{ id: number; editUrl: string }> {
  const res = await wpFetch(creds, input.type === "page" ? "/pages" : "/posts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "draft", title: input.title, content: input.html }),
  });
  const j = (await res.json()) as { id?: unknown };
  // Without a numeric id the caller would store "undefined" as the post id.
  if (typeof j.id !== "number" || !Number.isInteger(j.id)) throw new Error("WordPress returned no post id");
  return { id: j.id, editUrl: wpEditUrl(creds.siteUrl, j.id) };
}

/** The wp-admin edit screen of a post or page. */
export function wpEditUrl(siteUrl: string, id: number | string): string {
  return `${siteUrl.replace(/\/+$/, "")}/wp-admin/post.php?post=${encodeURIComponent(String(id))}&action=edit`;
}

/** The post or page is not a draft any more (published, scheduled, private or trashed): it is left alone. */
export class WpNotDraftError extends Error {
  constructor(public readonly status: string) {
    super(`WordPress post is ${status}, not a draft`);
    this.name = "WpNotDraftError";
  }
}

const DRAFT_STATUSES = new Set(["draft", "pending", "auto-draft"]);

/**
 * Change the title and/or body of a post or page that is still a draft. Reads the current status
 * first and refuses (WpNotDraftError) anything else, then writes with `status: "draft"`, so the
 * update can never publish. The guard is checked on the first line, before the read.
 */
export async function wpUpdateDraft(
  creds: WpCreds,
  input: { type: "post" | "page"; id: string; title?: string; html?: string }
): Promise<{ id: number; editUrl: string }> {
  assertOutboundAllowed("wordpress", creds.siteUrl);
  const path = `/${input.type === "page" ? "pages" : "posts"}/${encodeURIComponent(input.id)}`;
  const current = (await (await wpFetch(creds, `${path}?context=edit`)).json()) as { status?: unknown };
  const status = typeof current.status === "string" ? current.status : "unknown";
  if (!DRAFT_STATUSES.has(status)) throw new WpNotDraftError(status);
  const res = await wpFetch(creds, path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      status: "draft",
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.html !== undefined ? { content: input.html } : {}),
    }),
  });
  const j = (await res.json()) as { id?: unknown };
  if (typeof j.id !== "number" || !Number.isInteger(j.id)) throw new Error("WordPress returned no post id");
  return { id: j.id, editUrl: wpEditUrl(creds.siteUrl, j.id) };
}
