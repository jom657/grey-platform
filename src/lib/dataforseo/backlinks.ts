import { dfsPost } from "./client";

// Backlink profile / domain authority via DataForSEO Backlinks API. Single-client,
// on-demand, cached 24h. Two calls: domain summary + top referring domains.

export type ReferringDomainRow = {
  domain: string;
  rank: number;
  backlinks: number;
  spamScore: number;
};
export type BacklinksData = {
  target: string;
  rank: number; // 0–1000 authority (DataForSEO domain rank)
  backlinks: number;
  referringDomains: number;
  referringMainDomains: number;
  dofollowDomains: number;
  nofollowDomains: number;
  brokenBacklinks: number;
  spamScore: number; // 0–100
  topReferring: ReferringDomainRow[];
};
export type BacklinksResult =
  | { configured: false; reason: "no-key" | "no-website" | "magnet-missing" }
  | ({ configured: true; fetchedAt: string } & BacklinksData);

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const TOP_REFERRING = 10;

const globalForBl = globalThis as unknown as {
  backlinksCache: Map<number, { at: number; data: BacklinksData }> | undefined;
};
const cache = (globalForBl.backlinksCache ??= new Map());

const num = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;

/** Bare domain (no scheme, no www, no path) — what the Backlinks API expects. */
export function domainFromWebsite(website: string): string {
  const t = website.trim().toLowerCase();
  try {
    return new URL(/^https?:\/\//.test(t) ? t : `https://${t}`).host.replace(/^www\./, "");
  } catch {
    return t.split("/")[0].replace(/^www\./, "");
  }
}

export async function buildBacklinks(
  website: string,
  opts: { bypassCache?: boolean; cacheKey: number }
): Promise<BacklinksData> {
  if (!opts.bypassCache) {
    const hit = cache.get(opts.cacheKey);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;
  }

  const target = domainFromWebsite(website);

  const summary = await dfsPost<{
    tasks?: { result?: Record<string, unknown>[] }[];
  }>("/v3/backlinks/summary/live", [
    { target, internal_list_limit: 10, backlinks_status_type: "live" },
  ]);
  const s = summary.tasks?.[0]?.result?.[0] ?? {};

  const referringDomains = num(s.referring_domains);
  const nofollowDomains = num(s.referring_domains_nofollow);

  let topReferring: ReferringDomainRow[] = [];
  try {
    const rd = await dfsPost<{
      tasks?: { result?: { items?: Record<string, unknown>[] }[] }[];
    }>("/v3/backlinks/referring_domains/live", [
      { target, limit: TOP_REFERRING, order_by: ["backlinks,desc"] },
    ]);
    const items = rd.tasks?.[0]?.result?.[0]?.items ?? [];
    topReferring = items.map((i) => ({
      domain: String(i.domain ?? ""),
      rank: num(i.rank),
      backlinks: num(i.backlinks),
      spamScore: num(i.backlinks_spam_score),
    }));
  } catch {
    // Top-referring is best-effort; keep the summary even if this call fails.
  }

  const data: BacklinksData = {
    target,
    rank: num(s.rank),
    backlinks: num(s.backlinks),
    referringDomains,
    referringMainDomains: num(s.referring_main_domains),
    dofollowDomains: Math.max(0, referringDomains - nofollowDomains),
    nofollowDomains,
    brokenBacklinks: num(s.broken_backlinks),
    spamScore: num(s.backlinks_spam_score),
    topReferring,
  };

  cache.set(opts.cacheKey, { at: Date.now(), data });
  return data;
}
