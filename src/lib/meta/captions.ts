// Captions for a blog Short shared as a Facebook / Instagram Reel. Same Fooch
// pattern as the YouTube description (caption, name / phone / city, links,
// hashtags), but Instagram captions can't hold clickable links, so no URL ever
// goes into the Instagram one.
import { clean, trimToWords } from "@/lib/youtube/meta";
import { BANNED_HASHTAGS } from "@/lib/blog/constants";

export type ReelCaptionInput = {
  caption: string | null;
  metaDescription: string | null;
  businessName: string;
  phone: string | null;
  cityState: string | null;
  postUrl: string | null;
  mapsUri: string | null;
  hashtags: string[];
};

const FACEBOOK_MAX = 2000;
const INSTAGRAM_MAX = 2200;
const HASHTAG_MAX = 5;
const URL_RE = /https?:\/\/\S+/g;

function hashtagLine(raw: string[]): string {
  const banned = new Set((BANNED_HASHTAGS as readonly string[]).map((t) => t.toLowerCase()));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const h of raw) {
    const word = clean(h).replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "");
    const key = word.toLowerCase();
    if (!word || key === "shorts" || banned.has(`#${key}`) || seen.has(key)) continue;
    seen.add(key);
    out.push(`#${word}`);
    if (out.length === HASHTAG_MAX) break;
  }
  return out.join(" ");
}

/** Caption first, cut on a word boundary so the tail (contact, links, tags) always fits. */
function assemble(caption: string, tail: string[], max: number): string {
  const tailText = tail.filter(Boolean).join("\n\n");
  const room = max - tailText.length - (tailText ? 2 : 0);
  let body = caption;
  if (body.length > room) body = room > 1 ? `${trimToWords(body, room - 1)}…` : "";
  return [body, tailText].filter(Boolean).join("\n\n");
}

export function buildReelCaptions(input: ReelCaptionInput): { facebook: string; instagram: string } {
  const raw = input.caption || input.metaDescription || "";
  const nap = [input.businessName, input.phone, input.cityState]
    .filter((s): s is string => !!s?.trim())
    .map(clean)
    .join("\n");
  const tags = hashtagLine(input.hashtags);

  const facebook = assemble(
    clean(raw),
    [
      nap,
      input.postUrl ? `Read the full guide: ${input.postUrl}` : "",
      input.mapsUri ? `Find us on Google: ${input.mapsUri}` : "",
      tags,
    ],
    FACEBOOK_MAX
  );
  const instagram = assemble(
    clean(raw.replace(URL_RE, "")),
    [clean(nap.replace(URL_RE, "")), input.postUrl ? "Full guide on our website" : "", tags],
    INSTAGRAM_MAX
  );
  return { facebook, instagram };
}
