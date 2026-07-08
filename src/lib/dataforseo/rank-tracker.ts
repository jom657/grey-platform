import { dfsPost } from "./client";

// Live SERP rank tracking via DataForSEO. Single-client, on-demand, cached 24h.
// Country-level US desktop SERP (no client location field for geo precision).

export type RankKeywordRow = {
  keyword: string;
  position: number | null; // client's organic rank_group; null = not in depth
  url: string | null;
  features: string[]; // friendly SERP-feature labels present
  inLocalPack: boolean;
  topCompetitors: string[]; // top 3 organic domains excluding the client
};
export type RankTrackerData = {
  domain: string;
  location: string;
  rows: RankKeywordRow[];
  avgPosition: number | null;
  topRankingCount: number;
};

export type RankTrackerResult =
  | { configured: false; reason: "no-key" | "no-website" | "no-keywords" | "magnet-missing" }
  | ({ configured: true; fetchedAt: string } & RankTrackerData);

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const SERP_DEPTH = 20;
const US_LOCATION_CODE = 2840;

const globalForRank = globalThis as unknown as {
  rankCache: Map<number, { at: number; data: RankTrackerData }> | undefined;
};
const cache = (globalForRank.rankCache ??= new Map());

const FEATURE_LABELS: Record<string, string> = {
  local_pack: "Local pack",
  featured_snippet: "Featured snippet",
  ai_overview: "AI Overview",
  people_also_ask: "People also ask",
  knowledge_graph: "Knowledge panel",
  top_stories: "Top stories",
  images: "Image pack",
  video: "Video",
};

function normDomain(d: string | null | undefined): string {
  return (d ?? "").toLowerCase().replace(/^www\./, "").trim();
}

/** Extract the registrable-ish domain from a website URL/host. */
function domainFromWebsite(website: string): string {
  const t = website.trim().toLowerCase();
  try {
    return normDomain(new URL(/^https?:\/\//.test(t) ? t : `https://${t}`).host);
  } catch {
    return normDomain(t.split("/")[0]);
  }
}

type SerpItem = {
  type?: string;
  rank_group?: number;
  domain?: string;
  url?: string;
};

async function fetchSerp(keyword: string): Promise<SerpItem[]> {
  const json = await dfsPost<{
    tasks?: { result?: { items?: SerpItem[] }[] }[];
  }>("/v3/serp/google/organic/live/advanced", [
    {
      keyword,
      location_code: US_LOCATION_CODE,
      language_code: "en",
      device: "desktop",
      depth: SERP_DEPTH,
    },
  ]);
  return json.tasks?.[0]?.result?.[0]?.items ?? [];
}

function parseRow(keyword: string, items: SerpItem[], clientDomain: string): RankKeywordRow {
  const organic = items.filter((i) => i.type === "organic");

  const mine = organic.find((i) => normDomain(i.domain) === clientDomain);
  const position = mine?.rank_group ?? null;
  const url = mine?.url ?? null;

  const features = [...new Set(items.map((i) => i.type).filter(Boolean))]
    .filter((t) => t !== "organic" && FEATURE_LABELS[t as string])
    .map((t) => FEATURE_LABELS[t as string]);

  const inLocalPack = items.some(
    (i) => i.type === "local_pack" && normDomain(i.domain) === clientDomain
  );

  const topCompetitors = organic
    .filter((i) => normDomain(i.domain) && normDomain(i.domain) !== clientDomain)
    .slice(0, 3)
    .map((i) => normDomain(i.domain));

  return { keyword, position, url, features, inLocalPack, topCompetitors };
}

/** Build the rank-tracker matrix for a single client. Throws only on a hard
 *  DataForSEO error (auth/quota) surfaced by the first call; per-keyword errors
 *  degrade to a null-position row. */
export async function buildRankTracker(
  website: string,
  keywords: string[],
  opts: { bypassCache?: boolean; cacheKey: number }
): Promise<RankTrackerData> {
  if (!opts.bypassCache) {
    const hit = cache.get(opts.cacheKey);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;
  }

  const clientDomain = domainFromWebsite(website);
  const rows: RankKeywordRow[] = [];
  for (const keyword of keywords) {
    try {
      const items = await fetchSerp(keyword);
      rows.push(parseRow(keyword, items, clientDomain));
    } catch (err) {
      // First keyword failing on auth/quota should abort so the action can
      // surface a real error rather than an all-empty table.
      if (rows.length === 0) throw err;
      rows.push({
        keyword,
        position: null,
        url: null,
        features: [],
        inLocalPack: false,
        topCompetitors: [],
      });
    }
  }

  const found = rows.map((r) => r.position).filter((p): p is number => p != null);
  const data: RankTrackerData = {
    domain: clientDomain,
    location: "United States",
    rows,
    avgPosition: found.length > 0 ? found.reduce((s, p) => s + p, 0) / found.length : null,
    topRankingCount: rows.filter((r) => r.position != null && r.position <= 3).length,
  };

  cache.set(opts.cacheKey, { at: Date.now(), data });
  return data;
}
