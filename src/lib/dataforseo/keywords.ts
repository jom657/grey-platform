import { dfsCost, dfsPost } from "./client";

export type KeywordRow = {
  keyword: string;
  searchVolume: number | null;
  cpc: number | null;
  competition: number | null;
  competitionLevel: string | null;
  monthly: { month: string; volume: number | null }[];
};

/**
 * Upper-bound cost estimates (USD) reserved before a call, checked 2026-12-10.
 * Search volume: $0.09 per task (up to 1,000 keywords), https://dataforseo.com/pricing/keywords-data/google-ads
 * Related keywords: $0.012 per task + $0.00012 per item, https://dataforseo.com/pricing/dataforseo-labs/dataforseo-google-api
 */
export const KEYWORD_VOLUME_EST_USD = 0.09;
export const RELATED_TASK_USD = 0.012;
export const RELATED_ITEM_USD = 0.00012;
export const relatedKeywordsEstimate = (items: number): number =>
  Math.round((RELATED_TASK_USD + RELATED_ITEM_USD * items) * 1e6) / 1e6;

const VOLUME_PATH = "/v3/keywords_data/google_ads/search_volume/live";
const RELATED_PATH = "/v3/dataforseo_labs/google/related_keywords/live";

type RawInfo = {
  search_volume?: number | null;
  cpc?: number | null;
  competition?: number | string | null;
  competition_level?: string | null;
  monthly_searches?: { year?: number; month?: number; search_volume?: number | null }[] | null;
};

type Task<R> = {
  status_code?: number;
  status_message?: string;
  result?: R[] | null;
};

function firstTask<R>(path: string, res: { tasks?: Task<R>[] }): Task<R> {
  const task = res.tasks?.[0];
  if (!task) throw new Error(`DataForSEO ${path} → no task in response`);
  if (typeof task.status_code === "number" && task.status_code >= 40000) {
    throw new Error(`DataForSEO ${path} → ${task.status_code}: ${task.status_message ?? "error"}`);
  }
  return task;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function toRow(keyword: string, info: RawInfo | null | undefined): KeywordRow {
  const level =
    typeof info?.competition_level === "string"
      ? info.competition_level
      : typeof info?.competition === "string"
        ? info.competition
        : null;
  return {
    keyword,
    searchVolume: num(info?.search_volume),
    cpc: num(info?.cpc),
    competition: num(info?.competition),
    competitionLevel: level,
    monthly: (info?.monthly_searches ?? [])
      .filter((m) => typeof m.year === "number" && typeof m.month === "number")
      .map((m) => ({
        month: `${m.year}-${String(m.month).padStart(2, "0")}`,
        volume: num(m.search_volume),
      })),
  };
}

/** Search volume, CPC, competition and the monthly trend for up to 1,000 keywords at a location. */
export async function searchVolume(a: {
  keywords: string[];
  locationName: string;
  languageCode: string;
  signal?: AbortSignal;
}): Promise<{ rows: KeywordRow[]; costUsd: number | null }> {
  const res = await dfsPost<{ tasks?: Task<RawInfo & { keyword?: string }>[] }>(
    VOLUME_PATH,
    [{ keywords: a.keywords, location_name: a.locationName, language_code: a.languageCode }],
    { signal: a.signal },
  );
  const task = firstTask(VOLUME_PATH, res);
  const rows = (task.result ?? []).filter((r) => typeof r.keyword === "string").map((r) => toRow(r.keyword as string, r));
  return { rows, costUsd: dfsCost(res) };
}

/** Related keyword ideas for one seed (one level deep). */
export async function relatedKeywords(a: {
  seed: string;
  locationName: string;
  languageCode: string;
  limit: number;
  signal?: AbortSignal;
}): Promise<{ rows: KeywordRow[]; costUsd: number | null }> {
  const res = await dfsPost<{
    tasks?: Task<{ items?: { keyword_data?: { keyword?: string; keyword_info?: RawInfo } }[] | null }>[];
  }>(
    RELATED_PATH,
    [{ keyword: a.seed, location_name: a.locationName, language_code: a.languageCode, depth: 1, limit: a.limit }],
    { signal: a.signal },
  );
  const task = firstTask(RELATED_PATH, res);
  const items = task.result?.[0]?.items ?? [];
  const rows = items
    .map((i) => i.keyword_data)
    .filter((d): d is { keyword: string; keyword_info?: RawInfo } => typeof d?.keyword === "string")
    .map((d) => toRow(d.keyword, d.keyword_info));
  return { rows, costUsd: dfsCost(res) };
}
