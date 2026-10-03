// MagnetOS' own check of an uploaded video's title / caption / hashtags. Mirrors
// the key rules of the shorts-titles-captions linter (the agent runs that one
// first); this is the server-side gate before anything reaches the client's Drive.
import { BANNED_WORDS } from "@/lib/blog/constants";

export type VideoMeta = {
  title: string;
  caption: string;
  hashtags: string[];
  template: string | null;
  contentType: string | null;
  notes: string | null;
  sources: string | null;
};

const BANNED_TAGS = new Set(["#fyp", "#foryou", "#foryoupage", "#viral", "#free", "#trending", "#explore", "#reels", "#shorts", "#instagood"]);
const CTA = /\b(comment|call|text|book|dm|message|tap|visit|schedule|get (a|your) (free )?(quote|estimate))\b/i;
const CONTENT_TYPES = ["FAQ", "How-To", "Tip", "Before/After", "Testimonial", "Founder Story", "Promo"];

export function parseVideoMeta(raw: unknown): VideoMeta {
  const o = (typeof raw === "string" ? JSON.parse(raw) : raw) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return {
    title: str(o?.title),
    caption: str(o?.caption),
    hashtags: Array.isArray(o?.hashtags) ? o.hashtags.map((t) => String(t).trim()).filter(Boolean) : [],
    template: str(o?.template) || null,
    contentType: CONTENT_TYPES.includes(str(o?.contentType)) ? str(o?.contentType) : null,
    notes: str(o?.notes).slice(0, 4000) || null,
    sources: str(o?.sources).slice(0, 4000) || null,
  };
}

/** Every problem with the title / caption / hashtags (empty = OK). */
export function lintVideoMeta(m: VideoMeta): string[] {
  const p: string[] = [];
  const text = `${m.title}\n${m.caption}`;
  if (!m.title) p.push("title is empty");
  if (m.title.length > 60) p.push(`title is ${m.title.length} characters (60 max)`);
  if (/[–—]/.test(text)) p.push("no em/en dashes in the title or caption");
  if (!m.caption) p.push("caption is empty");
  else if (!CTA.test(m.caption)) p.push("caption needs a CTA (comment keyword, call, book...)");
  if (/https?:\/\/|www\./i.test(m.caption)) p.push("caption can't contain a URL");
  if (m.hashtags.length < 3 || m.hashtags.length > 6) p.push(`${m.hashtags.length} hashtags (3-6)`);
  const bad = m.hashtags.filter((t) => BANNED_TAGS.has(t.toLowerCase()));
  if (bad.length) p.push(`banned generic hashtags: ${bad.join(" ")}`);
  if (m.hashtags.some((t) => !/^#[A-Za-z0-9_]+$/.test(t))) p.push("hashtags must look like #Word");
  const buzz = BANNED_WORDS.filter((w) => new RegExp(`\\b${w.replace(/[-\s]/g, "[-\\s]")}\\b`, "i").test(text));
  if (buzz.length) p.push(`remove AI buzzwords: ${buzz.join(", ")}`);
  return p;
}

/** "<Topic> - <Client>.mp4" (VIDEO-RULES house style), safe for Drive. */
export function videoFileName(title: string, client: string, ext: "mp4" | "jpg", thumbnail = false): string {
  const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  return `${safe(title)} - ${safe(client)}${thumbnail ? " (thumbnail)" : ""}.${ext}`;
}
