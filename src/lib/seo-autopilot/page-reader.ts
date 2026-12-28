// Reads a client's live page for SEO Autopilot: title, meta description,
// JSON-LD, robots/canonical, visible text. Client sites sometimes show our
// server a bot check (SiteGround / Cloudflare), so a blocked page falls back to
// the site's WordPress REST API when we hold its login, and otherwise reports
// "blocked" — a blocked page must never turn into a fix.
import { createHash } from "node:crypto";
import { parseDocument, DomUtils } from "htmlparser2";
import type { ChildNode, Element } from "domhandler";
import { looksBlocked } from "@/lib/video-editor/reference";
import type { WpCreds } from "@/lib/wordpress/client";
import { fetchPublicPage, fetchWpApi } from "@/lib/wordpress/site-guard";

export type SeoPlugin = "yoast" | "rankmath" | null;

export type PageHead = {
  title: string | null;
  metaDescription: string | null;
  jsonLd: unknown[];
  jsonLdErrors: string[];
  noindex: boolean;
  canonical: string | null;
  plugin: SeoPlugin;
  hasQa: boolean;
  contentHash: string;
  text: string;
};

/**
 * `source: "wp"` = read through the WordPress REST fallback: title/meta come
 * from the SEO plugin's head, but theme-added schema and the public page text
 * aren't there, so callers must not judge schema or hash content from it.
 */
export type PageRead =
  | { status: "ok"; httpStatus: number; head: PageHead; source: "page" | "wp" }
  | { status: "blocked" }
  | { status: "error"; httpStatus: number | null };

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const TEXT_MAX = 15_000;
const MAX_HTML = 2_000_000;

const isEl = (n: ChildNode): n is Element => n.type === "tag" || n.type === "script" || n.type === "style";
const squash = (s: string) => s.replace(/\s+/g, " ").trim();

export function detectSeoPluginFromHtml(html: string): SeoPlugin {
  if (/optimized with the Yoast/i.test(html)) return "yoast";
  if (/Rank Math|rank-math/i.test(html)) return "rankmath";
  return null;
}

function visibleText(nodes: ChildNode[], out: string[]) {
  for (const n of nodes) {
    if (n.type === "text") out.push(n.data);
    else if (isEl(n)) {
      if (["script", "style", "noscript", "head", "template", "svg"].includes(n.name)) continue;
      visibleText(n.children, out);
      if (/^(p|div|li|h[1-6]|br|tr|section|article)$/.test(n.name)) out.push("\n");
    }
  }
}

/** Pure: parse a page's (or a WP yoast_head + content) HTML. */
export function parsePageHead(html: string): PageHead {
  const doc = parseDocument(html, { decodeEntities: true });
  const all = DomUtils.findAll(() => true, doc.children);
  const titleEl = all.find((e) => e.name === "title");
  const metas = all.filter((e) => e.name === "meta");
  const metaContent = (name: string) => {
    const m = metas.find((e) => (e.attribs.name ?? "").toLowerCase() === name);
    const c = m?.attribs.content?.trim();
    return c ? c : null;
  };
  const robots = `${metaContent("robots") ?? ""} ${metaContent("googlebot") ?? ""}`.toLowerCase();
  const canonicalEl = all.find((e) => e.name === "link" && (e.attribs.rel ?? "").toLowerCase() === "canonical");

  const jsonLd: unknown[] = [];
  const jsonLdErrors: string[] = [];
  for (const s of all.filter((e) => e.name === "script" && (e.attribs.type ?? "").toLowerCase() === "application/ld+json")) {
    const raw = DomUtils.textContent(s).trim();
    if (!raw) continue;
    try {
      jsonLd.push(JSON.parse(raw));
    } catch (e) {
      jsonLdErrors.push(`Unreadable JSON-LD block: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200));
    }
  }

  const bodyEl = all.find((e) => e.name === "body");
  const parts: string[] = [];
  visibleText(bodyEl ? bodyEl.children : doc.children.filter((n) => !(isEl(n) && n.name === "head")), parts);
  const text = parts
    .join(" ")
    .split("\n")
    .map(squash)
    .filter(Boolean)
    .join("\n")
    .slice(0, TEXT_MAX);

  const headings = all.filter((e) => /^h[2-4]$/.test(e.name)).map((e) => DomUtils.textContent(e).toLowerCase());
  const hasQa =
    headings.some((h) => /faq|frequently asked|questions/.test(h)) || headings.filter((h) => h.trim().endsWith("?")).length >= 2;

  const title = titleEl ? squash(DomUtils.textContent(titleEl)) || null : null;
  return {
    title,
    metaDescription: metaContent("description"),
    jsonLd,
    jsonLdErrors,
    noindex: /noindex/.test(robots),
    canonical: canonicalEl?.attribs.href?.trim() || null,
    plugin: detectSeoPluginFromHtml(html),
    hasQa,
    contentHash: createHash("sha256").update(text).digest("hex"),
    text,
  };
}

const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};

/** Last path segment = the WordPress slug ("/services/water-heater/" → "water-heater"). */
const slugOf = (u: string) => {
  try {
    const segs = new URL(u).pathname.split("/").filter(Boolean);
    return segs[segs.length - 1] ?? "";
  } catch {
    return "";
  }
};

type WpItem = { yoast_head?: string; content?: { rendered?: string } };

async function readViaWordPress(url: string, wp: WpCreds): Promise<PageHead | null> {
  const slug = slugOf(url);
  // The front page has no slug and REST can't tell us which page it is: don't guess.
  if (!slug) return null;
  const auth = `Basic ${Buffer.from(`${wp.username}:${wp.appPassword}`).toString("base64")}`;
  for (const type of ["pages", "posts"]) {
    const res = await fetchWpApi(wp.siteUrl, `/wp-json/wp/v2/${type}?slug=${encodeURIComponent(slug)}&_fields=yoast_head,content`, {
      headers: { Authorization: auth },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) continue;
    const items = (await res.json()) as WpItem[];
    const item = items[0];
    // Without the SEO plugin's head there's no title/meta to read: treat as unreadable.
    if (!item?.yoast_head?.trim()) continue;
    const html = `<html><head>${item.yoast_head ?? ""}</head><body>${item.content?.rendered ?? ""}</body></html>`;
    return parsePageHead(html);
  }
  return null;
}

export async function readPage(url: string, opts: { wp?: WpCreds | null } = {}): Promise<PageRead> {
  let status: number;
  let html: string;
  try {
    const res = await fetchPublicPage(url, {
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(15_000),
    });
    status = res.status;
    const type = res.headers?.get?.("content-type") ?? "";
    if (type && !/html|xml/i.test(type)) return { status: "error", httpStatus: null };
    html = (await res.text()).slice(0, MAX_HTML);
  } catch {
    return { status: "error", httpStatus: null };
  }

  if (looksBlocked(status, html)) {
    const wp = opts.wp;
    if (wp && hostOf(wp.siteUrl) === hostOf(url)) {
      try {
        const head = await readViaWordPress(url, wp);
        if (head) return { status: "ok", httpStatus: 200, head, source: "wp" };
      } catch {
        /* fall through to blocked */
      }
    }
    return { status: "blocked" };
  }
  if (status < 200 || status >= 300) return { status: "error", httpStatus: status };
  return { status: "ok", httpStatus: status, head: parsePageHead(html), source: "page" };
}
