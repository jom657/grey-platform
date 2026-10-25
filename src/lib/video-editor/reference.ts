// Reads a project's reference page (a blog post or website) on the MagnetOS side and
// hands its text to the agent in the prompt. Many client sites (SiteGround, Cloudflare)
// show a bot check to the sidecar's datacenter IP, so the agent can't fetch them itself.
// Order: our own BlogPost (no network) → the site's WordPress API by slug (with the
// client's WordPress login when its site matches) → the page itself (unless a bot check)
// → Jina Reader, which fetches from its own servers (Railway can get the bot check too).
import prisma from "@/lib/prisma";
import { getBlogWpCreds } from "@/lib/blog/config";

export type ReferencePage = { url: string; title: string; text: string; images: string[]; via: "blog-post" | "wordpress" | "page" | "reader" };
type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

const MAX_TEXT = 15_000;
const MAX_IMAGES = 12;
const TIMEOUT_MS = 12_000;
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", ndash: "–", mdash: "—" };
const decode = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
const stripTags = (s: string) => decode(s.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();

/** Article HTML → plain text: "## " headings, "- " bullets, blank lines between blocks. */
export function htmlToText(html: string): string {
  return decode(
    html
      .replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, "")
      .replace(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/gi, (_m, inner: string) => `\n\n## ${stripTags(inner)}\n\n`)
      .replace(/<li[^>]*>/gi, "\n- ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|ul|ol|table|tr|blockquote|section|figure)>/gi, "\n\n")
      .replace(/<[^>]+>/g, "")
  )
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A bot check / captcha / block page instead of the real page. */
export function looksBlocked(status: number, html: string): boolean {
  if (status === 202 || status === 403 || status === 429 || status === 503) return true;
  return /sgcaptcha|sg-captcha|cf-chl|challenge-platform|<title>\s*(just a moment|attention required|access denied)/i.test(html);
}

/** The same URL with/without https, www and a trailing slash (how wpUrl may be stored). */
export function urlVariants(url: string): string[] {
  try {
    const u = new URL(url);
    const host = u.host.replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "");
    const out = new Set<string>();
    for (const proto of ["https:", "http:"]) for (const h of [host, `www.${host}`]) for (const end of ["", "/"]) out.add(`${proto}//${h}${path}${end}`);
    return [...out];
  } catch {
    return [url];
  }
}

function imagesIn(html: string, base: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<img\b[^>]*?(?:data-src|data-lazy-src|src)=["']([^"']+)["']/gi)) {
    try {
      const abs = new URL(decode(m[1]), base).toString();
      if (/^https?:/.test(abs) && !/\.svg(\?|$)/i.test(abs) && !out.includes(abs)) out.push(abs);
    } catch {
      /* bad src */
    }
    if (out.length >= MAX_IMAGES) break;
  }
  return out;
}

const cap = (t: string) => (t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}…` : t);
const page = (url: string, title: string, html: string, via: ReferencePage["via"]): ReferencePage | null => {
  const text = htmlToText(html);
  return text.length < 40 ? null : { url, title: stripTags(title), text: cap(text), images: imagesIn(html, url), via };
};

async function tryFetch(fetchFn: FetchFn, url: string, init: RequestInit = {}): Promise<Response | null> {
  try {
    return await fetchFn(url, { ...init, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return null;
  }
}

async function fromWordPress(fetchFn: FetchFn, url: string, clientAccountId: string | null): Promise<ReferencePage | null> {
  const u = new URL(url);
  const slug = u.pathname.split("/").filter(Boolean).pop();
  if (!slug) return null;
  const headers: Record<string, string> = { "User-Agent": BROWSER_UA, Accept: "application/json" };
  if (clientAccountId) {
    const config = await prisma.blogAutomationConfig.findUnique({ where: { clientAccountId } }).catch(() => null);
    const creds = config ? getBlogWpCreds(config) : null;
    if (creds && new URL(creds.siteUrl).host.replace(/^www\./, "") === u.host.replace(/^www\./, ""))
      headers.Authorization = `Basic ${Buffer.from(`${creds.username}:${creds.appPassword}`).toString("base64")}`;
  }
  for (const type of ["posts", "pages"]) {
    const res = await tryFetch(fetchFn, `${u.origin}/wp-json/wp/v2/${type}?slug=${encodeURIComponent(slug)}&_fields=title,content,link`, { headers });
    if (!res?.ok) continue;
    const rows = (await res.json().catch(() => null)) as { title?: { rendered?: string }; content?: { rendered?: string } }[] | null;
    const row = Array.isArray(rows) ? rows[0] : null;
    if (row?.content?.rendered) {
      const p = page(url, row.title?.rendered ?? "", row.content.rendered, "wordpress");
      if (p) return p;
    }
  }
  return null;
}

async function fromPage(fetchFn: FetchFn, url: string): Promise<ReferencePage | null> {
  const res = await tryFetch(fetchFn, url, { headers: { "User-Agent": BROWSER_UA, Accept: "text/html" } });
  if (!res) return null;
  const html = await res.text().catch(() => "");
  if (!res.ok || looksBlocked(res.status, html)) return null;
  const title = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)?.[1] ?? html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  const body =
    html.match(/<article\b[\s\S]*?<\/article>/i)?.[0] ??
    html.match(/<main\b[\s\S]*?<\/main>/i)?.[0] ??
    html.match(/<body\b[\s\S]*?<\/body>/i)?.[0] ??
    html;
  return page(url, title, body.replace(/<(nav|header|footer|aside|form)\b[\s\S]*?<\/\1>/gi, ""), "page");
}

/**
 * Jina Reader (r.jina.ai) fetches the page from its own servers and answers Markdown,
 * so it works when the site shows our server (Railway or the sidecar) a bot check.
 * Free without a key (rate-limited); JINA_API_KEY raises the limit. Public pages only.
 */
async function fromReader(fetchFn: FetchFn, url: string): Promise<ReferencePage | null> {
  const headers: Record<string, string> = { Accept: "text/plain" };
  if (process.env.JINA_API_KEY) headers.Authorization = `Bearer ${process.env.JINA_API_KEY}`;
  const res = await tryFetch(fetchFn, `https://r.jina.ai/${url}`, { headers });
  if (!res?.ok) return null;
  const raw = await res.text().catch(() => "");
  if (looksBlocked(200, raw) || /^Title:\s*(just a moment|attention required|access denied)/im.test(raw)) return null;
  const title = raw.match(/^Title:\s*(.+)$/m)?.[1]?.trim() ?? "";
  const body = raw.includes("Markdown Content:") ? raw.slice(raw.indexOf("Markdown Content:") + "Markdown Content:".length) : raw;
  const images: string[] = [];
  const text = body
    .replace(/!\[[^\]]*\]\(([^)\s]+)[^)]*\)/g, (_m, src: string) => {
      if (/^https?:/.test(src) && !/\.svg(\?|$)/i.test(src) && !images.includes(src) && images.length < MAX_IMAGES) images.push(src);
      return "";
    })
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*[*+]\s+/gm, "- ")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length < 40 ? null : { url, title, text: cap(text), images, via: "reader" };
}

/** A linked blog post (Tools → Content → Make Q&A video), read from our own row: it may not be on WordPress yet. */
export async function readBlogPostReference(postId: string): Promise<ReferencePage | null> {
  const post = await prisma.blogPost.findUnique({ where: { id: postId }, select: { title: true, html: true } }).catch(() => null);
  return post?.html ? page("", post.title, post.html, "blog-post") : null;
}

/** The reference page's text for the prompt, or null when nothing could read it. */
export async function readReferencePage(url: string, clientAccountId: string | null, fetchFn: FetchFn = fetch): Promise<ReferencePage | null> {
  try {
    new URL(url);
  } catch {
    return null;
  }
  const own = await prisma.blogPost
    .findFirst({ where: { wpUrl: { in: urlVariants(url) } }, select: { title: true, html: true }, orderBy: { createdAt: "desc" } })
    .catch(() => null);
  if (own?.html) {
    const p = page(url, own.title, own.html, "blog-post");
    if (p) return p;
  }
  return (await fromWordPress(fetchFn, url, clientAccountId)) ?? (await fromPage(fetchFn, url)) ?? (await fromReader(fetchFn, url));
}
