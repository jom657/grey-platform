// The post as the agency's wp-blog-template config: what the writer submits instead
// of raw HTML. MagnetOS checks it here (the freelancer blueprint + build.py guards),
// stores a resolved copy on BlogPost.doc, renders the designed body from it
// (template/render.ts) and keeps a plain semantic version in BlogPost.html for word
// counts, the in-body media checks and Markdown / Word downloads.
import sanitizeHtml from "sanitize-html";
import { BANNED_WORDS, BLOG_LIMITS } from "@/lib/blog/constants";
import { normPath } from "@/lib/blog/validate";
import { usEnglishHits } from "@/lib/blog/us-english";

export type DocBlock =
  | { type: "section"; heading: string; paragraphs?: string[] }
  | { type: "h3"; heading: string }
  | { type: "prose"; paragraphs: string[] }
  | { type: "list"; items: string[]; ordered?: boolean }
  | { type: "table"; head: string[]; rows: string[][]; note?: string }
  | { type: "callout"; kind: "key" | "note"; label: string; html: string }
  | { type: "steps"; heading: string; items: { title: string; body: string }[] }
  | { type: "faq"; heading?: string; items: { q: string; a: string }[] }
  | { type: "review"; reviewId: string }
  | { type: "media"; n: number }
  | { type: "also_read"; url: string };

export type BlogDoc = {
  promise: string;
  dek: string;
  blocks: DocBlock[];
  disclaimer: string;
  cta: { headline: string; body: string };
  /** Service pages for the "Related Services" list (from sitePages). */
  relatedServices?: string[];
  /** Existing posts for the "Related Reading" cards (from recentPosts). */
  relatedPosts?: string[];
};

/** What MagnetOS adds at submit so rendering never has to look anything up again. */
export type Resolved = {
  reviews: Record<string, { quote: string; name: string; source: string }>;
  posts: Record<string, { title: string; img: string | null }>;
  services: { url: string; text: string }[];
  /** The site's contact / estimate page, for the second CTA button. */
  contactUrl?: string | null;
};
export type ResolvedDoc = BlogDoc & { resolved: Resolved };

export type DocContext = {
  domain: string;
  sitePages: { title: string; url: string }[];
  recentPosts: { title: string; url: string; image?: string | null }[];
  reviews: { id: string; name: string; text: string; city?: string | null }[];
};

export const DOC_LIMITS = {
  minSections: 3,
  maxKeyCallouts: 1,
  maxNoteCallouts: 3,
  maxReviews: 2,
  alsoRead: 3,
  maxExternalLinks: 1,
  minServiceLinks: 2,
} as const;

/** Social, forum and directory sites are never the one outbound citation. */
const NOT_CITATIONS = /(^|\.)(facebook|instagram|twitter|x|tiktok|pinterest|linkedin|reddit|quora|yelp|angi|homeadvisor|thumbtack|yellowpages|nextdoor|youtube)\.com$/i;

const cleanText = (s: unknown) =>
  String(s ?? "")
    .replace(/\s*[–—]\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim();

/** Inline HTML allowed inside paragraphs, list items, callouts, answers: bold, italics, links. */
export function sanitizeInline(s: unknown): string {
  return sanitizeHtml(cleanText(s), {
    allowedTags: ["strong", "em", "a", "br"],
    allowedAttributes: { a: ["href"] },
    allowedSchemes: ["http", "https", "mailto", "tel"],
  }).trim();
}

const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ");
const words = (s: string) => textOf(s).split(/\s+/).filter(Boolean).length;
const sentences = (s: string) => (textOf(s).match(/[.!?](\s|$)/g) ?? []).length;

const hostOf = (href: string) => {
  try {
    return new URL(href.startsWith("//") ? `https:${href}` : href).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
};

/** Every inline string of the doc, for link / word / spelling checks. */
export function docStrings(d: BlogDoc): string[] {
  const out: string[] = [d.promise, d.dek, d.disclaimer, d.cta.headline, d.cta.body];
  for (const b of d.blocks) {
    if (b.type === "section") out.push(b.heading, ...(b.paragraphs ?? []));
    else if (b.type === "h3") out.push(b.heading);
    else if (b.type === "prose") out.push(...b.paragraphs);
    else if (b.type === "list") out.push(...b.items);
    else if (b.type === "table") out.push(...b.head, ...b.rows.flat(), b.note ?? "");
    else if (b.type === "callout") out.push(b.label, b.html);
    else if (b.type === "steps") out.push(b.heading, ...b.items.flatMap((i) => [i.title, i.body]));
    else if (b.type === "faq") out.push(b.heading ?? "", ...b.items.flatMap((i) => [i.q, i.a]));
  }
  return out.filter(Boolean);
}

/**
 * Clean + check a submitted doc. Returns the cleaned doc with what MagnetOS
 * resolved (review quotes, post titles and thumbnails, service names), and every
 * problem found (empty = OK).
 */
export function validateDoc(raw: unknown, ctx: DocContext): { doc: ResolvedDoc | null; problems: string[] } {
  const p: string[] = [];
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const cta = (o.cta && typeof o.cta === "object" ? o.cta : {}) as Record<string, unknown>;
  const doc: BlogDoc = {
    promise: cleanText(o.promise),
    dek: sanitizeInline(o.dek),
    blocks: [],
    disclaimer: sanitizeInline(o.disclaimer),
    cta: { headline: cleanText(cta.headline), body: sanitizeInline(cta.body) },
    relatedServices: Array.isArray(o.relatedServices) ? o.relatedServices.map(String).slice(0, 6) : [],
    relatedPosts: Array.isArray(o.relatedPosts) ? o.relatedPosts.map(String).slice(0, 8) : [],
  };
  if (doc.promise.length < 10 || doc.promise.length > 100) p.push("doc.promise must be 10-100 characters (the article's promise, as a heading)");
  const dekWords = words(doc.dek);
  if (dekWords < 25 || dekWords > 120 || sentences(doc.dek) < 2) p.push(`doc.dek must be 2-6 sentences, 25-120 words (got ${dekWords} words)`);
  if (doc.disclaimer.length < 60 || doc.disclaimer.length > 700) p.push("doc.disclaimer must be 60-700 characters, written to this topic (not boilerplate)");
  if (doc.cta.headline.length < 5 || doc.cta.headline.length > 60) p.push("doc.cta.headline must be 5-60 characters");
  if (words(doc.cta.body) < 8 || doc.cta.body.length > 320) p.push("doc.cta.body must be one or two sentences (8+ words, 320 characters max)");

  const blocksRaw = Array.isArray(o.blocks) ? o.blocks : [];
  if (!blocksRaw.length) p.push("doc.blocks is empty");
  const reviewIds = new Map(ctx.reviews.map((r) => [r.id, r]));
  const postByPath = new Map(ctx.recentPosts.filter((r) => r.url).map((r) => [pathOf(r.url), r]));
  const pageByPath = new Map(ctx.sitePages.map((r) => [pathOf(r.url), r]));
  const resolved: Resolved = { reviews: {}, posts: {}, services: [] };
  let keys = 0;
  let notes = 0;
  let faqs = 0;
  const alsoRead = new Set<string>();

  blocksRaw.forEach((b0, i) => {
    const b = (b0 ?? {}) as Record<string, unknown>;
    const at = `doc.blocks[${i}] (${String(b.type)})`;
    const para = (v: unknown) => (Array.isArray(v) ? v.map(sanitizeInline).filter(Boolean) : []);
    switch (b.type) {
      case "section": {
        const heading = cleanText(b.heading);
        if (!heading || heading.length > 110) p.push(`${at}: heading must be 1-110 characters (continuation text is a "prose" block, never an empty heading)`);
        doc.blocks.push({ type: "section", heading, paragraphs: para(b.paragraphs) });
        break;
      }
      case "h3": {
        const heading = cleanText(b.heading);
        if (!heading || heading.length > 110) p.push(`${at}: heading must be 1-110 characters`);
        doc.blocks.push({ type: "h3", heading });
        break;
      }
      case "prose": {
        const paragraphs = para(b.paragraphs);
        if (!paragraphs.length) p.push(`${at}: needs at least one paragraph`);
        doc.blocks.push({ type: "prose", paragraphs });
        break;
      }
      case "list": {
        const items = para(b.items);
        if (items.length < 2 || items.length > 10) p.push(`${at}: 2-10 items`);
        doc.blocks.push({ type: "list", items, ordered: b.ordered === true });
        break;
      }
      case "table": {
        const head = (Array.isArray(b.head) ? b.head : []).map(sanitizeInline);
        const rows = (Array.isArray(b.rows) ? b.rows : []).map((r) => (Array.isArray(r) ? r.map(sanitizeInline) : []));
        if (head.length < 2 || head.length > 5) p.push(`${at}: head needs 2-5 columns`);
        if (rows.length < 2 || rows.length > 12) p.push(`${at}: 2-12 rows`);
        if (rows.some((r) => r.length !== head.length)) p.push(`${at}: every row needs ${head.length} cells`);
        doc.blocks.push({ type: "table", head, rows, note: sanitizeInline(b.note) || undefined });
        break;
      }
      case "callout": {
        const kind = b.kind === "key" ? "key" : "note";
        const label = cleanText(b.label);
        const html = sanitizeInline(b.html);
        if (kind === "key") keys++;
        else notes++;
        if (!label || label.length > 40) p.push(`${at}: label must be 1-40 characters`);
        if (!html || words(html) > 80) p.push(`${at}: html must be 1-80 words`);
        doc.blocks.push({ type: "callout", kind, label, html });
        break;
      }
      case "steps": {
        const heading = cleanText(b.heading);
        const items = (Array.isArray(b.items) ? b.items : []).map((s) => {
          const it = (s ?? {}) as Record<string, unknown>;
          return { title: cleanText(it.title), body: sanitizeInline(it.body) };
        });
        if (!heading) p.push(`${at}: heading is required`);
        if (items.length < 2 || items.length > 8) p.push(`${at}: 2-8 steps`);
        if (items.some((s) => !s.title || s.title.length > 80 || !s.body)) p.push(`${at}: every step needs a title (max 80 characters) and a body`);
        doc.blocks.push({ type: "steps", heading, items });
        break;
      }
      case "faq": {
        faqs++;
        const items = (Array.isArray(b.items) ? b.items : []).map((s) => {
          const it = (s ?? {}) as Record<string, unknown>;
          return { q: cleanText(it.q), a: sanitizeInline(it.a) };
        });
        if (items.length < 3 || items.length > 6) p.push(`${at}: 3-6 questions`);
        if (items.some((q) => !q.q.endsWith("?") || !q.a)) p.push(`${at}: every question ends with "?" and has an answer`);
        doc.blocks.push({ type: "faq", heading: cleanText(b.heading) || undefined, items });
        break;
      }
      case "review": {
        const id = String(b.reviewId ?? "");
        const r = reviewIds.get(id);
        if (!r) p.push(`${at}: reviewId must be one of blog_run_context.reviews`);
        else if (resolved.reviews[id]) p.push(`${at}: review used twice`);
        else
          resolved.reviews[id] = { quote: cleanText(r.text), name: r.name, source: r.city ? `Google review, ${r.city}` : "Google review" };
        doc.blocks.push({ type: "review", reviewId: id });
        break;
      }
      case "media": {
        doc.blocks.push({ type: "media", n: Number(b.n) });
        break;
      }
      case "also_read": {
        const url = String(b.url ?? "");
        const post = postByPath.get(pathOf(url));
        if (!post) p.push(`${at}: url must be one of blog_run_context.recentPosts`);
        else if (alsoRead.has(pathOf(url))) p.push(`${at}: that post is already an Also read`);
        else {
          alsoRead.add(pathOf(url));
          resolved.posts[post.url] = { title: post.title, img: post.image ?? null };
        }
        doc.blocks.push({ type: "also_read", url: post?.url ?? url });
        break;
      }
      default:
        p.push(`${at}: unknown block type (use section, h3, prose, list, table, callout, steps, faq, review, media, also_read)`);
    }
  });

  // Structure: the freelancer blueprint.
  const sections = doc.blocks.filter((b) => b.type === "section") as Extract<DocBlock, { type: "section" }>[];
  if (sections.length < DOC_LIMITS.minSections) p.push(`at least ${DOC_LIMITS.minSections} section blocks (H2s)`);
  const last = sections.at(-1);
  if (!last || !/^bottom line\b/i.test(last.heading)) p.push('the last section must be "Bottom Line" (its first sentence restates the full answer)');
  if (keys > DOC_LIMITS.maxKeyCallouts) p.push(`at most ${DOC_LIMITS.maxKeyCallouts} "key" callout (the dark panel)`);
  if (notes > DOC_LIMITS.maxNoteCallouts) p.push(`at most ${DOC_LIMITS.maxNoteCallouts} "note" callouts`);
  if (faqs > 1) p.push("at most one faq block");
  if (Object.keys(resolved.reviews).length > DOC_LIMITS.maxReviews) p.push(`at most ${DOC_LIMITS.maxReviews} reviews`);
  const wantAlso = Math.min(DOC_LIMITS.alsoRead, ctx.recentPosts.length);
  if (alsoRead.size < wantAlso || alsoRead.size > DOC_LIMITS.alsoRead)
    p.push(`exactly ${wantAlso} "also_read" blocks to different existing posts (got ${alsoRead.size})`);

  // Related lists (rendered after the closing CTA).
  for (const u of doc.relatedServices ?? []) {
    const page = pageByPath.get(pathOf(u));
    if (!page) p.push(`relatedServices: ${u} is not one of blog_run_context.sitePages`);
    else resolved.services.push({ url: page.url, text: page.title });
  }
  for (const u of doc.relatedPosts ?? []) {
    const post = postByPath.get(pathOf(u));
    if (!post) p.push(`relatedPosts: ${u} is not one of blog_run_context.recentPosts`);
    else resolved.posts[post.url] = { title: post.title, img: post.image ?? null };
  }

  // Links inside the copy.
  const strings = docStrings(doc);
  const hrefs = strings.flatMap((s) => [...s.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&")));
  const known = new Set([...ctx.sitePages, ...ctx.recentPosts].map((x) => pathOf(x.url)));
  let serviceLinks = 0;
  let external = 0;
  for (const href of hrefs) {
    if (/^(tel|mailto):/i.test(href)) continue;
    const host = href.startsWith("/") && !href.startsWith("//") ? ctx.domain : hostOf(href);
    if (!host) {
      p.push(`link ${href} is not a valid URL`);
      continue;
    }
    if (host === ctx.domain) {
      const path = pathOf(href);
      if (known.size >= 3 && path !== "/" && !known.has(path)) p.push(`link ${path}/ is not a page on the site (use sitePages or recentPosts)`);
      if (pageByPath.has(path)) serviceLinks++;
    } else {
      external++;
      if (!/^https:\/\//i.test(href)) p.push(`outbound link ${href} must be https`);
      if (NOT_CITATIONS.test(host)) p.push(`outbound link to ${host}: cite a relevant authority (code, manufacturer, government, trade body), never social, forums or directories`);
    }
  }
  if (external > DOC_LIMITS.maxExternalLinks) p.push(`at most ${DOC_LIMITS.maxExternalLinks} outbound link (got ${external})`);
  if (ctx.sitePages.length >= 2 && serviceLinks < DOC_LIMITS.minServiceLinks)
    p.push(`link at least ${DOC_LIMITS.minServiceLinks} service pages (from sitePages) inside sentences (got ${serviceLinks})`);

  // Copy rules.
  const all = strings.join(" ");
  const banned = BANNED_WORDS.filter((w) => new RegExp(`\\b${w.replace(/[-\s]/g, "[-\\s]")}\\b`, "i").test(textOf(all)));
  if (banned.length) p.push(`remove AI buzzwords: ${banned.join(", ")}`);
  const uk = usEnglishHits(textOf(all));
  if (uk.length) p.push(`use US spelling: ${uk.map(([w, us]) => `${w} -> ${us}`).join(", ")}`);
  const total = words(docToSemanticHtml({ ...doc, resolved }));
  if (total < BLOG_LIMITS.wordsMin || total > BLOG_LIMITS.wordsMax)
    p.push(`the post must be ${BLOG_LIMITS.wordsMin}-${BLOG_LIMITS.wordsMax} words (got ${total})`);

  resolved.contactUrl = contactPage(ctx.sitePages);
  return { doc: { ...doc, resolved }, problems: p };
}

/** The site's contact / estimate page, by URL or title. */
export function contactPage(pages: { title: string; url: string }[]): string | null {
  const score = (x: { title: string; url: string }) =>
    /contact/i.test(x.url) ? 3 : /(free-)?(estimate|quote)|get-in-touch|book|schedule/i.test(x.url) ? 2 : /contact|estimate|quote/i.test(x.title) ? 1 : 0;
  return [...pages].sort((a, b) => score(b) - score(a)).find((x) => score(x) > 0)?.url ?? null;
}

function pathOf(url: string): string {
  try {
    return normPath(url.startsWith("/") ? url : new URL(url).pathname);
  } catch {
    return normPath(url);
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The plain semantic body: only the validator's allowed tags plus <p>[media:N]</p>
 * markers. Used for word counts, the media checks and Markdown / Word downloads.
 */
export function docToSemanticHtml(d: ResolvedDoc): string {
  const out: string[] = [`<h2>${esc(d.promise)}</h2>`, `<p>${d.dek}</p>`];
  for (const b of d.blocks) {
    switch (b.type) {
      case "section":
        out.push(`<h2>${esc(b.heading)}</h2>`, ...(b.paragraphs ?? []).map((x) => `<p>${x}</p>`));
        break;
      case "h3":
        out.push(`<h3>${esc(b.heading)}</h3>`);
        break;
      case "prose":
        out.push(...b.paragraphs.map((x) => `<p>${x}</p>`));
        break;
      case "list": {
        const tag = b.ordered ? "ol" : "ul";
        out.push(`<${tag}>${b.items.map((x) => `<li>${x}</li>`).join("")}</${tag}>`);
        break;
      }
      case "table":
        out.push(
          `<table><thead><tr>${b.head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${b.rows
            .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`)
            .join("")}</tbody></table>`
        );
        if (b.note) out.push(`<p><em>${b.note}</em></p>`);
        break;
      case "callout":
        out.push(`<blockquote><p><strong>${esc(b.label)}:</strong> ${b.html}</p></blockquote>`);
        break;
      case "steps":
        out.push(`<h2>${esc(b.heading)}</h2>`, `<ol>${b.items.map((s) => `<li><strong>${esc(s.title)}.</strong> ${s.body}</li>`).join("")}</ol>`);
        break;
      case "faq":
        out.push(`<h2>${esc(b.heading ?? "Frequently Asked Questions")}</h2>`, ...b.items.flatMap((q) => [`<h3>${esc(q.q)}</h3>`, `<p>${q.a}</p>`]));
        break;
      case "review": {
        const r = d.resolved.reviews[b.reviewId];
        if (r) out.push(`<blockquote><p>&ldquo;${esc(r.quote)}&rdquo; ${esc(r.name)}, ${esc(r.source)}</p></blockquote>`);
        break;
      }
      case "media":
        out.push(`<p>[media:${b.n}]</p>`);
        break;
      case "also_read": {
        const post = d.resolved.posts[b.url];
        if (post) out.push(`<p><strong>Also read:</strong> <a href="${esc(b.url)}">${esc(post.title)}</a></p>`);
        break;
      }
    }
  }
  if (d.disclaimer) out.push(`<p><em>Disclaimer: ${d.disclaimer}</em></p>`);
  return out.join("");
}

export function parseDoc(raw: unknown): ResolvedDoc | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as ResolvedDoc;
  return Array.isArray(d.blocks) && d.resolved && typeof d.promise === "string" ? d : null;
}

/** The section headings in order, with the ids the template gives them (s1, s2, …). */
export function sectionIds(d: BlogDoc): { id: string; heading: string }[] {
  return d.blocks.filter((b) => b.type === "section").map((b, i) => ({ id: `s${i + 1}`, heading: (b as { heading: string }).heading }));
}
