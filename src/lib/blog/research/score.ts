// kw-weakness-finder Steps 4-6, deterministic so every run scores the same way.

export type SerpRow = { position: number; title: string; url: string; domain: string };
export type Signals = { forum: number; social: number; directory: number; weakTitle: number; nonAuth: number };
export type Tier = "TIER_1" | "TIER_2" | "SKIP";
export type Angle = "cost guide" | "how-to" | "comparison" | "local service" | "problem-solution";
export type ResearchRow = {
  keyword: string;
  workingTitle: string;
  /** The client's service this keyword supports (absent on lists made before the relevance check). */
  service?: string;
  score: number;
  signals: Signals;
  tier: Tier;
  angle: Angle | null;
  currentRank: number | null;
  paa: string[];
  aiOverview: { detected: boolean; citations: string[] } | null;
  serpTop: { domain: string; title: string }[];
  skipped?: string;
};
export type ResearchSummary = { tier1: number; tier2: number; skip: number; top3: string[]; patterns: string[] };

export const FORUM_DOMAINS = ["reddit.com", "quora.com", "stackexchange.com", "answers.yahoo.com"];
// yelp is listed under both social and directory in the skill; counted once, as social.
export const SOCIAL_DOMAINS = ["facebook.com", "twitter.com", "x.com", "instagram.com", "pinterest.com", "linkedin.com", "yelp.com"];
export const DIRECTORY_DOMAINS = ["yellowpages.com", "angi.com", "thumbtack.com", "homeadvisor.com", "bbb.org"];
/** National brands / major publications: NOT "non-authoritative". */
export const AUTHORITY_DOMAINS = [
  "wikipedia.org", "youtube.com", "google.com", "amazon.com", "homedepot.com", "lowes.com", "forbes.com",
  "nerdwallet.com", "thisoldhouse.com", "bobvila.com", "cnet.com", "consumerreports.org", "bankrate.com",
  "nytimes.com", "familyhandyman.com", "hgtv.com", "realtor.com", "zillow.com", "investopedia.com",
  "energy.gov", "epa.gov", "webmd.com", "mayoclinic.org", "apple.com", "microsoft.com",
];

const POINTS = { forum: 20, social: 15, directory: 10, weakTitle: 10, nonAuth: 5 } as const;
/** A result's best: forum + weak title. */
const MAX_PER_RESULT = POINTS.forum + POINTS.weakTitle;
/** Positions 1-3 count double: a weak top 3 is the real opening. */
const weightAt = (i: number) => (i < 3 ? 2 : 1);
const MAX_WEIGHT = Array.from({ length: 10 }, (_, i) => weightAt(i)).reduce((a, b) => a + b, 0);
const STOP = new Set(["a", "an", "the", "and", "or", "for", "in", "on", "of", "to", "my", "your", "is", "do", "does", "near", "me", "with", "at"]);

const onList = (domain: string, list: string[]) => {
  const d = domain.toLowerCase().replace(/^www\./, "");
  return list.some((x) => d === x || d.endsWith(`.${x}`));
};
const isAuthority = (domain: string) => onList(domain, AUTHORITY_DOMAINS) || /\.(gov|edu)$/i.test(domain);

const norm = (w: string) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w && !STOP.has(w))
    .map(norm);

/**
 * Weak = the title misses more than a third of the keyword's significant words
 * (plural-insensitive). Requiring every word made nearly every long-tail title weak.
 */
function isWeakTitle(keyword: string, title: string): boolean {
  const want = words(keyword);
  const have = new Set(words(title));
  const missing = want.filter((w) => !have.has(w)).length;
  return missing * 3 > want.length;
}

/**
 * 0-100: each result earns its site signal (forum / social / directory / small
 * site, at most one) plus the weak-title points, top 3 weighted double, as a share
 * of the best possible top 10. A plain sum capped at 100 put every keyword at 100.
 */
export function scoreSerp(keyword: string, serp: SerpRow[]): { score: number; signals: Signals } {
  const signals: Signals = { forum: 0, social: 0, directory: 0, weakTitle: 0, nonAuth: 0 };
  let earned = 0;
  serp.slice(0, 10).forEach((r, i) => {
    const site: keyof Signals | null = onList(r.domain, FORUM_DOMAINS)
      ? "forum"
      : onList(r.domain, SOCIAL_DOMAINS)
        ? "social"
        : onList(r.domain, DIRECTORY_DOMAINS)
          ? "directory"
          : isAuthority(r.domain)
            ? null
            : "nonAuth";
    const weak = isWeakTitle(keyword, r.title);
    if (site) signals[site] += 1;
    if (weak) signals.weakTitle += 1;
    earned += ((site ? POINTS[site] : 0) + (weak ? POINTS.weakTitle : 0)) * weightAt(i);
  });
  return { score: Math.round((earned / (MAX_PER_RESULT * MAX_WEIGHT)) * 100), signals };
}

export function tierOf(score: number): Tier {
  return score >= 60 ? "TIER_1" : score >= 30 ? "TIER_2" : "SKIP";
}

export function angleOf(keyword: string): Angle {
  const k = keyword.toLowerCase();
  if (/\b(cost|costs|price|prices|pricing|how much|cheap|estimate)\b/.test(k)) return "cost guide";
  if (/\b(best|vs|versus|compare|comparison|or)\b/.test(k)) return "comparison";
  if (/\b(how to|how do|diy|fix|guide|steps)\b/.test(k)) return "how-to";
  if (/\b(not working|broken|leak|leaking|won'?t|keeps|signs|why|noise|smell|problem|tripping)\b/.test(k)) return "problem-solution";
  return "local service";
}

export function signalsLabel(s: Signals): string {
  const parts = [
    s.forum && `forum:${s.forum}`,
    s.social && `social:${s.social}`,
    s.directory && `dir:${s.directory}`,
    s.weakTitle && `title:${s.weakTitle}`,
    s.nonAuth && `small:${s.nonAuth}`,
  ].filter(Boolean);
  return parts.length ? parts.join(" ") : "none";
}

const TIER_LABEL: Record<Tier, string> = { TIER_1: "Tier 1", TIER_2: "Tier 2", SKIP: "Skip" };

export function summarizeResearch(rows: ResearchRow[]): ResearchSummary {
  const n = rows.length;
  const count = (t: Tier) => rows.filter((r) => r.tier === t).length;
  const top3 = rows
    .filter((r) => r.tier === "TIER_1")
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((r) => r.keyword);
  const patterns: string[] = [];
  const forums = rows.filter((r) => r.signals.forum > 0).length;
  if (forums) patterns.push(`Forums in the top 10 for ${forums} of ${n} keywords`);
  const dirs = rows.filter((r) => r.signals.directory + r.signals.social >= 3).length;
  if (dirs) patterns.push(`Directories/social pages crowd the top 10 for ${dirs} of ${n} keywords`);
  const aio = rows.filter((r) => r.aiOverview?.detected).length;
  if (aio) patterns.push(`AI Overview on ${aio} of ${n} keywords`);
  const ranked = rows.filter((r) => r.currentRank !== null).length;
  if (ranked) patterns.push(`The site already gets impressions for ${ranked} of ${n} keywords`);
  const skipped = rows.filter((r) => r.skipped).length;
  if (skipped) patterns.push(`${skipped} keyword(s) returned no SERP results and were skipped`);
  return { tier1: count("TIER_1"), tier2: count("TIER_2"), skip: count("SKIP"), top3, patterns };
}

export function formatResearchTable(rows: ResearchRow[]): string {
  const kw = Math.max(36, ...rows.map((r) => r.keyword.length + 2));
  const line = (a: string, b: string, c: string, d: string, e: string) =>
    `${a.padEnd(kw)}${b.padEnd(7)}${c.padEnd(27)}${d.padEnd(18)}${e}`.trimEnd();
  return [
    line("KEYWORD", "SCORE", "SIGNALS", "ANGLE", "TIER"),
    ...rows.map((r) => line(r.keyword, String(r.score), signalsLabel(r.signals), r.angle ?? "—", TIER_LABEL[r.tier])),
  ].join("\n");
}
