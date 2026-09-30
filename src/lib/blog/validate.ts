import sanitizeHtml from "sanitize-html";
import type { SocialChannel } from "@prisma/client";
import { BLOG_LIMITS, CHANNEL_LIMITS } from "@/lib/blog/constants";

export class BlogSubmitError extends Error {}

export type SubmitDraft = {
  keyword: string;
  title: string;
  slug: string;
  metaDescription: string;
  html: string;
  social: Partial<Record<SocialChannel, string>>;
};

// House copy rule: no em/en dashes in anything we publish.
const clean = (s: string) => s.replace(/\s*[–—]\s*/g, ", ").trim();

/** The only HTML that reaches WordPress (and the preview panel). */
export function sanitizeBlogHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ["p", "h2", "h3", "ul", "ol", "li", "strong", "em", "a", "blockquote", "br"],
    allowedAttributes: { a: ["href"] },
    allowedSchemes: ["http", "https", "mailto", "tel"],
  }).trim();
}

export function countWords(html: string): number {
  const text = html.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ");
  return text.split(/\s+/).filter(Boolean).length;
}

export function slugifyBlog(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 70)
    .replace(/-+$/, "");
}

const hostOf = (href: string) => {
  try {
    return new URL(href).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
};

/**
 * Clean + check one submission. Throws BlogSubmitError listing EVERY problem
 * (joined with "; ") so the agent can fix them all in one retry.
 */
export function validateDraft(draft: SubmitDraft, opts: { domain: string; channels: SocialChannel[] }) {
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
  const words = countWords(html);
  if (words < L.wordsMin || words > L.wordsMax) problems.push(`body must be ${L.wordsMin}-${L.wordsMax} words (got ${words})`);
  const h2 = (html.match(/<h2>/g) ?? []).length;
  if (h2 < L.minH2) problems.push(`body needs at least ${L.minH2} H2 headings (got ${h2})`);

  const hrefs = [...html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
  let internal = 0;
  for (const href of hrefs) {
    const host = hostOf(href);
    if (host === opts.domain) internal += 1;
    else if (host) problems.push(`link to ${host} is not on the client's site (${opts.domain})`);
  }
  if (internal < L.minInternalLinks)
    problems.push(`body needs at least ${L.minInternalLinks} internal links to ${opts.domain} (got ${internal})`);

  const social: Partial<Record<SocialChannel, string>> = {};
  for (const [ch, raw] of Object.entries(draft.social ?? {}) as [SocialChannel, string | undefined][]) {
    if (raw === undefined || raw === null) continue;
    if (!opts.channels.includes(ch)) {
      problems.push(`${ch} is not enabled for this client`);
      continue;
    }
    const text = clean(raw);
    if (!text) problems.push(`${ch} text is empty`);
    if (text.length > CHANNEL_LIMITS[ch])
      problems.push(`${ch} text must be at most ${CHANNEL_LIMITS[ch]} characters (got ${text.length})`);
    if (ch === "INSTAGRAM" && /https?:\/\//i.test(text)) problems.push("INSTAGRAM text can't contain links");
    social[ch] = text;
  }
  for (const ch of opts.channels) if (social[ch] === undefined && !problems.some((p) => p.startsWith(`${ch} `))) problems.push(`missing ${ch} text`);

  if (problems.length) throw new BlogSubmitError(problems.join("; "));
  return { keyword, title, slug, metaDescription, html, social };
}
