// Title + description for a blog Short uploaded to the client's YouTube channel.
// Fooch pattern: caption, then name / phone / city, a link back to the post and
// the client's Google listing, then hashtags. YouTube rejects "<" and ">" in
// descriptions; house style drops em/en dashes.

export type YoutubeMetaInput = {
  title: string | null;
  postTitle: string;
  caption: string | null;
  metaDescription: string | null;
  businessName: string;
  phone: string | null;
  cityState: string | null;
  postUrl: string | null;
  mapsUri: string | null;
  hashtags: string[];
};

const TITLE_MAX = 100;
const DESCRIPTION_MAX = 5000;
const HASHTAG_MAX = 5;
const SHORTS = "#Shorts";

const bytes = (s: string) => Buffer.byteLength(s, "utf8");

export const clean = (s: string) =>
  s
    .replace(/[<>]/g, "")
    .replace(/(\d)\s*[–—]\s*(?=\d)/g, "$1-")
    .replace(/\s*[–—]\s*/g, ", ")
    .replace(/[ \t]+/g, " ")
    .trim();

export function trimToWords(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1);
  const at = cut.lastIndexOf(" ");
  return (at > 0 ? cut.slice(0, at) : s.slice(0, max)).trim();
}

function hashtagList(raw: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const h of raw) {
    const word = clean(h).replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "");
    const key = word.toLowerCase();
    if (!word || key === "shorts" || seen.has(key)) continue;
    seen.add(key);
    out.push(word);
  }
  return [...out.slice(0, HASHTAG_MAX - 1), "Shorts"];
}

export function buildYoutubeMeta(input: YoutubeMetaInput): { title: string; description: string; tags: string[] } {
  const titleBase = clean(input.title || input.postTitle);
  const title = `${trimToWords(titleBase, TITLE_MAX - SHORTS.length - 1)} ${SHORTS}`;

  const tags = hashtagList(input.hashtags);
  const nap = [input.businessName, input.phone, input.cityState].filter((s): s is string => !!s?.trim()).map(clean).join("\n");
  const tail = [
    nap,
    input.postUrl ? `Read the full guide: ${input.postUrl}` : "",
    input.mapsUri ? `Find us on Google: ${input.mapsUri}` : "",
    tags.map((t) => `#${t}`).join(" "),
  ].filter(Boolean);
  const tailText = tail.join("\n\n");

  // YouTube's limit is 5,000 bytes, not characters: measure in UTF-8.
  let caption = clean(input.caption || input.metaDescription || "");
  const room = DESCRIPTION_MAX - bytes(tailText) - 2;
  if (bytes(caption) > room) {
    const budget = room - bytes("…");
    let kept = "";
    let used = 0;
    for (const ch of caption) {
      used += bytes(ch);
      if (used > budget) break;
      kept += ch;
    }
    caption = kept ? `${kept.trimEnd()}…` : "";
  }
  const description = [caption, tailText].filter(Boolean).join("\n\n");

  return { title, description, tags };
}
