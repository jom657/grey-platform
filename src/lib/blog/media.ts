// In-body media for blog posts. The writer never emits <img>/<iframe>: it puts
// <p>[media:N]</p> markers in the HTML and submits a `media` list (photo from
// the client's Drive, a branded graphic MagnetOS draws, or one of the client's
// own YouTube videos). MagnetOS checks the list here, renders graphics, uploads
// images to WordPress at publish time, and swaps each marker for HTML it builds
// itself, so the sanitizer stays strict.

export const MEDIA_LIMITS = { maxItems: 5, maxImages: 4, maxVideos: 1 } as const;
export const GRAPHIC_TEMPLATES = ["cost_range", "checklist", "steps", "comparison"] as const;
export type GraphicTemplate = (typeof GRAPHIC_TEMPLATES)[number];

export type GraphicSpec = {
  template: GraphicTemplate;
  title: string;
  /** checklist / steps */
  items?: string[];
  /** cost_range: [{ label, values: [range] }] · comparison: [{ label, values: [colA, colB] }] */
  rows?: { label: string; values: string[] }[];
  /** comparison: the two column headings */
  columns?: string[];
  note?: string;
};

export type MediaInput =
  | { kind: "photo"; driveFileId: string; alt: string; caption?: string }
  | ({ kind: "graphic"; alt: string; caption?: string } & GraphicSpec)
  | { kind: "video"; youtubeId: string; title?: string; caption?: string };

type Uploaded = { wpMediaId?: number; wpUrl?: string };
export type PhotoItem = { n: number; kind: "photo"; driveFileId: string; alt: string; caption: string | null } & Uploaded;
export type GraphicItem = {
  n: number;
  kind: "graphic";
  spec: GraphicSpec;
  alt: string;
  caption: string | null;
  /** The rendered JPEG in the project's AI-images Drive folder (null until rendered / if rendering failed). */
  driveFileId: string | null;
} & Uploaded;
export type VideoItem = { n: number; kind: "video"; youtubeId: string; title: string; caption: string | null };
export type MediaItem = PhotoItem | GraphicItem | VideoItem;

const clean = (s: string | undefined | null) => (s ?? "").replace(/\s*[–—]\s*/g, ", ").replace(/\s+/g, " ").trim();
const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const MARKER = /<p>\s*\[media:(\d+)\]\s*<\/p>/g;

/** Checks the media list against the HTML markers. Returns the cleaned items and every problem found. */
export function validateMedia(
  html: string,
  media: MediaInput[] | null | undefined,
  allowed: { photoIds: Set<string>; videoIds: Set<string> }
): { items: MediaItem[]; problems: string[] } {
  const list = media ?? [];
  const problems: string[] = [];
  const items: MediaItem[] = [];

  if (list.length > MEDIA_LIMITS.maxItems) problems.push(`media: at most ${MEDIA_LIMITS.maxItems} items (got ${list.length})`);
  const videos = list.filter((m) => m?.kind === "video").length;
  if (videos > MEDIA_LIMITS.maxVideos) problems.push(`media: at most ${MEDIA_LIMITS.maxVideos} video`);
  if (list.length - videos > MEDIA_LIMITS.maxImages) problems.push(`media: at most ${MEDIA_LIMITS.maxImages} photos + graphics`);

  const used = [...html.matchAll(MARKER)].map((m) => Number(m[1]));
  const stray = (html.replace(MARKER, "").match(/\[media:\d+\]/g) ?? []).length;
  if (stray) problems.push("each [media:N] marker must be alone in its own <p> (e.g. <p>[media:1]</p>)");
  for (const n of new Set(used)) {
    if (n < 1 || n > list.length) problems.push(`[media:${n}] has no item in media (media has ${list.length})`);
    if (used.filter((u) => u === n).length > 1) problems.push(`[media:${n}] is used more than once`);
  }

  list.forEach((m, i) => {
    const n = i + 1;
    const at = `media[${n}]`;
    if (!used.includes(n)) problems.push(`${at} is never placed: put <p>[media:${n}]</p> where it belongs`);
    const caption = clean("caption" in m ? m.caption : null).slice(0, 200) || null;
    if (m?.kind === "photo") {
      const alt = clean(m.alt);
      if (!allowed.photoIds.has(m.driveFileId)) problems.push(`${at}.driveFileId is not one of this client's photos (use photos from blog_run_context)`);
      if (alt.length < 5 || alt.length > 125) problems.push(`${at}.alt must be 5-125 characters`);
      items.push({ n, kind: "photo", driveFileId: m.driveFileId, alt, caption });
    } else if (m?.kind === "graphic") {
      const alt = clean(m.alt);
      if (alt.length < 5 || alt.length > 125) problems.push(`${at}.alt must be 5-125 characters`);
      const spec = cleanSpec(m, at, problems);
      items.push({ n, kind: "graphic", spec, alt, caption, driveFileId: null });
    } else if (m?.kind === "video") {
      if (!YT_ID.test(m.youtubeId ?? "") || !allowed.videoIds.has(m.youtubeId))
        problems.push(`${at}.youtubeId must be one of the client's videos from blog_run_context`);
      items.push({ n, kind: "video", youtubeId: m.youtubeId, title: clean(m.title).slice(0, 120) || "Video", caption });
    } else problems.push(`${at}.kind must be photo, graphic or video`);
  });
  return { items, problems };
}

function cleanSpec(m: GraphicSpec, at: string, problems: string[]): GraphicSpec {
  const title = clean(m.title);
  if (!GRAPHIC_TEMPLATES.includes(m.template)) problems.push(`${at}.template must be one of ${GRAPHIC_TEMPLATES.join(", ")}`);
  if (title.length < 3 || title.length > 70) problems.push(`${at}.title must be 3-70 characters`);
  const note = clean(m.note).slice(0, 120) || undefined;
  const short = (s: string, max: number, what: string) => {
    const v = clean(s);
    if (!v || v.length > max) problems.push(`${at}: each ${what} must be 1-${max} characters`);
    return v;
  };
  if (m.template === "checklist" || m.template === "steps") {
    const items = (m.items ?? []).map((s) => short(s, 80, "item"));
    if (items.length < 3 || items.length > 7) problems.push(`${at}.items needs 3-7 entries`);
    return { template: m.template, title, items, note };
  }
  if (m.template === "cost_range") {
    const rows = (m.rows ?? []).map((r) => ({ label: short(r.label, 40, "row label"), values: [short(r.values?.[0] ?? "", 30, "price range")] }));
    if (rows.length < 1 || rows.length > 6) problems.push(`${at}.rows needs 1-6 entries`);
    return { template: m.template, title, rows, note };
  }
  if (m.template === "comparison") {
    const columns = (m.columns ?? []).map((c) => short(c, 24, "column heading"));
    if (columns.length !== 2) problems.push(`${at}.columns needs exactly 2 headings`);
    const rows = (m.rows ?? []).map((r) => ({
      label: short(r.label, 30, "row label"),
      values: [short(r.values?.[0] ?? "", 40, "cell"), short(r.values?.[1] ?? "", 40, "cell")],
    }));
    if (rows.length < 2 || rows.length > 6) problems.push(`${at}.rows needs 2-6 entries`);
    return { template: m.template, title, columns, rows, note };
  }
  return { template: m.template, title, note };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const figcaption = (c: string | null) => (c ? `<figcaption>${esc(c)}</figcaption>` : "");

export type RenderMode =
  /** MagnetOS panels: images through the team/client preview route, video as an iframe. */
  | { mode: "preview"; imageUrl: (n: number) => string }
  /** WordPress body: uploaded images (items without wpUrl are dropped), video as an embed block. */
  | { mode: "wordpress" }
  /** Downloads: plain placeholders the Markdown / Word converters understand. */
  | { mode: "text" };

/** Replaces every <p>[media:N]</p> marker. Markers without a usable item are removed. */
export function renderBlogHtml(html: string, media: MediaItem[] | null | undefined, how: RenderMode): string {
  const byN = new Map((media ?? []).map((m) => [m.n, m]));
  return html
    .replace(MARKER, (_, raw: string) => {
      const m = byN.get(Number(raw));
      if (!m) return "";
      if (m.kind === "video") {
        const url = `https://www.youtube.com/watch?v=${m.youtubeId}`;
        if (how.mode === "text") return `<p>Video: <a href="${url}">${esc(m.title)}</a></p>`;
        if (how.mode === "wordpress")
          return `<!-- wp:embed {"url":"${url}","type":"video","providerNameSlug":"youtube","responsive":true} -->\n<figure class="wp-block-embed is-type-video is-provider-youtube wp-block-embed-youtube"><div class="wp-block-embed__wrapper">\n${url}\n</div>${figcaption(m.caption)}</figure>\n<!-- /wp:embed -->`;
        return `<figure><div style="position:relative;padding-top:56.25%"><iframe src="https://www.youtube-nocookie.com/embed/${m.youtubeId}" title="${esc(m.title)}" style="position:absolute;inset:0;width:100%;height:100%;border:0" allow="encrypted-media; picture-in-picture" allowfullscreen loading="lazy"></iframe></div>${figcaption(m.caption)}</figure>`;
      }
      if (how.mode === "text") return `<p><em>[${m.kind === "graphic" ? "Graphic" : "Image"}: ${esc(m.alt)}]</em></p>`;
      if (how.mode === "wordpress") {
        if (!m.wpUrl) return "";
        const cls = m.wpMediaId ? ` class="wp-image-${m.wpMediaId}"` : "";
        return `<figure class="wp-block-image size-large"><img src="${esc(m.wpUrl)}" alt="${esc(m.alt)}"${cls} />${figcaption(m.caption)}</figure>`;
      }
      if (m.kind === "graphic" && !m.driveFileId) return "";
      return `<figure><img src="${esc(how.imageUrl(m.n))}" alt="${esc(m.alt)}" loading="lazy" style="width:100%;height:auto;border-radius:8px" />${figcaption(m.caption)}</figure>`;
    })
    .replace(/\n{3,}/g, "\n\n");
}

/** The MagnetOS preview route for a post's body image (team, or the client on a shared draft). */
export const blogMediaUrl = (postId: string) => (n: number) => `/api/blog/posts/${postId}/media/${n}`;

/** The agency portal's media route (tenant-scoped); "featured" is the post's featured image. */
export const portalBlogMediaUrl = (postId: string) => (n: number | "featured") => `/portal/tools/content/media/${postId}/${n}`;

/** A post body ready for the MagnetOS panels (markers → images through the preview route, or `imageUrl`). */
export const previewBlogHtml = (post: { id: string; html: string; media: unknown }, imageUrl: (n: number) => string = blogMediaUrl(post.id)) =>
  renderBlogHtml(post.html, parseMedia(post.media), { mode: "preview", imageUrl });

/** Parses BlogPost.media (Json) defensively. */
export function parseMedia(raw: unknown): MediaItem[] {
  return Array.isArray(raw) ? (raw.filter((m) => m && typeof m === "object" && typeof (m as MediaItem).n === "number") as MediaItem[]) : [];
}
