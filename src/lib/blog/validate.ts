import sanitizeHtml from "sanitize-html";
import type { SocialChannel } from "@prisma/client";
import { BANNED_HASHTAGS, BANNED_WORDS, BLOG_LIMITS, CHANNEL_LIMITS } from "@/lib/blog/constants";

export class BlogSubmitError extends Error {}

export type SubmitDraft = {
  keyword: string;
  title: string;
  slug: string;
  metaDescription: string;
  /** Legacy raw-HTML body. Template posts send `doc` instead and MagnetOS derives this. */
  html?: string;
  social: Partial<Record<SocialChannel, string>>;
  /** For the reviewer only, never published: cannibalization checks, facts used + sources, claims avoided, open items. */
  notes?: string | null;
};

// House copy rule: no em/en dashes in anything we publish.
const clean = (s: string) => s.replace(/\s*[–—]\s*/g, ", ").trim();

/** The only HTML that reaches WordPress (and the preview panel). */
export function sanitizeBlogHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: [
      "p", "h2", "h3", "ul", "ol", "li", "strong", "em", "a", "blockquote", "br",
      "table", "thead", "tbody", "tr", "th", "td",
    ],
    allowedAttributes: { a: ["href"] },
    allowedSchemes: ["http", "https", "mailto", "tel"],
  }).trim();
}

const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ");

export function countWords(html: string): number {
  return textOf(html).split(/\s+/).filter(Boolean).length;
}

export function slugifyBlog(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 70)
    .replace(/-+$/, "");
}

/** "/Services/Drain-Cleaning/?x=1" → "/services/drain-cleaning" (root stays "/"). */
export function normPath(p: string): string {
  const path = p.split(/[?#]/)[0].toLowerCase();
  const withSlash = path.startsWith("/") ? path : `/${path}`;
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, "") : "/";
}

/** Site path of an internal link, null for another site, "" for tel:/mailto:. */
function internalPath(href: string, domain: string): string | null {
  if (/^(tel|mailto):/i.test(href)) return "";
  if (href.startsWith("/") && !href.startsWith("//")) return normPath(href);
  try {
    const u = new URL(href.startsWith("//") ? `https:${href}` : href);
    return u.hostname.replace(/^www\./, "").toLowerCase() === domain ? normPath(u.pathname) : null;
  } catch {
    return null;
  }
}

const hostOf = (href: string) => {
  try {
    return new URL(href.startsWith("//") ? `https:${href}` : href).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
};

const bannedWordsIn = (text: string) =>
  BANNED_WORDS.filter((w) => new RegExp(`\\b${w.replace(/[-\s]/g, "[-\\s]")}\\b`, "i").test(text));

const PHONE = /\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/;
const hashtagsOf = (s: string) => s.match(/#[\p{L}\p{N}_]+/gu) ?? [];

/**
 * Clean + check one submission. Throws BlogSubmitError listing EVERY problem
 * (joined with "; ") so the agent can fix them all in one retry.
 * `knownPaths` (the site's published pages + posts) makes every internal link
 * point at a page that exists; skipped when the site list couldn't be read.
 */
export function validateDraft(
  draft: SubmitDraft,
  opts: {
    domain: string;
    channels: SocialChannel[];
    knownPaths?: string[];
    /**
     * false = a template post (BlogPost.doc): the body was checked by validateDoc, so
     * skip the legacy HTML rules (Short answer opener, FAQ, link counts).
     */
    bodyChecks?: boolean;
  }
) {
  const bodyChecks = opts.bodyChecks !== false;
  const problems: string[] = [];
  const L = BLOG_LIMITS;

  const title = clean(draft.title ?? "");
  if (!title || title.length > L.titleMax) problems.push(`title must be 1-${L.titleMax} characters (got ${title.length})`);

  const metaDescription = clean(draft.metaDescription ?? "");
  if (metaDescription.length < L.metaMin || metaDescription.length > L.metaMax)
    problems.push(`meta description must be ${L.metaMin}-${L.metaMax} characters (got ${metaDescription.length})`);

  const keyword = (draft.keyword ?? "").trim();
  if (!keyword) problems.push("keyword is required");

  const slug = slugifyBlog(draft.slug || title);
  if (!slug) problems.push("slug is empty");

  const html = sanitizeBlogHtml((draft.html ?? "").replace(/\s*[–—]\s*/g, ", "));
  if (bodyChecks) checkLegacyBody(html, opts, problems);

  const banned = bannedWordsIn(`${title} ${metaDescription}${bodyChecks ? ` ${textOf(html)}` : ""}`);
  if (banned.length) problems.push(`remove AI buzzwords from the post: ${banned.join(", ")}`);
  const social: Partial<Record<SocialChannel, string>> = {};
  validateSocial(draft, opts.channels, problems, social);

  const notes = (draft.notes ?? "").trim().slice(0, 6000) || null;

  if (problems.length) throw new BlogSubmitError(problems.join("; "));
  return { keyword, title, slug, metaDescription, html, social, notes };
}

/** The original raw-HTML body rules (posts written before the template). */
function checkLegacyBody(html: string, opts: { domain: string; knownPaths?: string[] }, problems: string[]) {
  const L = BLOG_LIMITS;
  const words = countWords(html);
  if (words < L.wordsMin || words > L.wordsMax) problems.push(`body must be ${L.wordsMin}-${L.wordsMax} words (got ${words})`);
  if (!/^<p>\s*<strong>\s*short answer:?\s*<\/strong>/i.test(html))
    problems.push('body must open with the short answer block: <p><strong>Short answer:</strong> ...</p>');
  const h2 = (html.match(/<h2>/g) ?? []).length;
  if (h2 < L.minH2) problems.push(`body needs at least ${L.minH2} H2 headings (got ${h2})`);
  const faq = [...html.matchAll(/<h3>([\s\S]*?)<\/h3>/g)].filter((m) => textOf(m[1]).trim().endsWith("?")).length;
  if (faq < L.minFaq) problems.push(`body needs an FAQ with at least ${L.minFaq} <h3> questions ending in "?" (got ${faq})`);

  const known = opts.knownPaths && opts.knownPaths.length >= 3 ? new Set(opts.knownPaths.map(normPath)) : null;
  const hrefs = [...html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
  let internal = 0;
  for (const href of hrefs) {
    const path = internalPath(href, opts.domain);
    if (path === "") continue;
    if (path === null) {
      problems.push(`link to ${hostOf(href) ?? href} is not on the client's site (${opts.domain})`);
      continue;
    }
    internal += 1;
    if (known && path !== "/" && !known.has(path))
      problems.push(`link ${path}/ is not a page on the site (use a URL from sitePages or recentPosts)`);
  }
  if (internal < L.minInternalLinks)
    problems.push(`body needs at least ${L.minInternalLinks} internal links to ${opts.domain} (got ${internal})`);
}

function validateSocial(
  draft: SubmitDraft,
  channels: SocialChannel[],
  problems: string[],
  social: Partial<Record<SocialChannel, string>>
) {
  for (const [ch, raw] of Object.entries(draft.social ?? {}) as [SocialChannel, string | undefined][]) {
    if (raw === undefined || raw === null) continue;
    if (!channels.includes(ch)) {
      problems.push(`${ch} is not enabled for this client`);
      continue;
    }
    const text = clean(raw);
    if (!text) problems.push(`${ch} text is empty`);
    if (text.length > CHANNEL_LIMITS[ch])
      problems.push(`${ch} text must be at most ${CHANNEL_LIMITS[ch]} characters (got ${text.length})`);
    const tags = hashtagsOf(text);
    const badTags = tags.filter((t) => (BANNED_HASHTAGS as readonly string[]).includes(t.toLowerCase()));
    if (badTags.length) problems.push(`${ch} text uses generic hashtags: ${badTags.join(" ")}`);
    if (tags.length > 6) problems.push(`${ch} text has ${tags.length} hashtags (max 6)`);
    if (ch === "INSTAGRAM" && /https?:\/\//i.test(text)) problems.push("INSTAGRAM text can't contain links");
    if (ch === "INSTAGRAM" && tags.length < 3) problems.push(`INSTAGRAM text needs 3-6 specific hashtags (got ${tags.length})`);
    if (ch === "GBP") {
      if (tags.length) problems.push("GBP text can't contain hashtags");
      if (/https?:\/\/|www\./i.test(text)) problems.push("GBP text can't contain links (the Learn more button carries it)");
      if (PHONE.test(text)) problems.push("GBP text can't contain a phone number (Google rejects it)");
    }
    const bw = bannedWordsIn(text);
    if (bw.length) problems.push(`${ch} text uses AI buzzwords: ${bw.join(", ")}`);
    social[ch] = text;
  }
  for (const ch of channels) if (social[ch] === undefined && !problems.some((p) => p.startsWith(`${ch} `))) problems.push(`missing ${ch} text`);
}
