import { dfsCost, dfsPost } from "./client";
import { taskItems } from "./maps";
import { GRID_ZOOM } from "@/lib/map-grids/constants";

export type SerpItem = {
  position: number;
  type: string;
  title: string;
  domain: string | null;
  url: string | null;
  rating: number | null;
  reviewsCount: number | null;
};

/** Upper-bound estimate (USD) per 10 results (depth rounds up to the next 10), checked 2026-12-10: https://dataforseo.com/pricing/google-serp/google-organic-serp-api */
export const SERP_EST_USD_PER_10 = 0.002;
export const serpEstimate = (depth: number): number => SERP_EST_USD_PER_10 * Math.ceil(depth / 10);

const ORGANIC_PATH = "/v3/serp/google/organic/live/advanced";
const MAPS_PATH = "/v3/serp/google/maps/live/advanced";
const ORGANIC_TYPES = new Set(["organic", "local_pack", "featured_snippet"]);

type RawItem = {
  type?: string;
  rank_group?: number;
  title?: string | null;
  domain?: string | null;
  url?: string | null;
  rating?: { value?: number | null; votes_count?: number | null } | null;
};

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function toItem(i: RawItem): SerpItem | null {
  if (typeof i.rank_group !== "number") return null;
  return {
    position: i.rank_group,
    type: i.type ?? "",
    title: i.title ?? "",
    domain: i.domain ?? null,
    url: i.url ?? null,
    rating: num(i.rating?.value),
    reviewsCount: num(i.rating?.votes_count),
  };
}

type Task = { tasks?: { status_code?: number; status_message?: string; result?: { items?: RawItem[] | null }[] | null }[] };

/** Organic results with the local pack and featured snippet, at a named location. */
export async function organicSerp(a: {
  keyword: string;
  locationName: string;
  languageCode: string;
  device: "desktop" | "mobile";
  depth: number;
  signal?: AbortSignal;
}): Promise<{ items: SerpItem[]; costUsd: number | null }> {
  const res = await dfsPost<Task>(
    ORGANIC_PATH,
    [{ keyword: a.keyword, location_name: a.locationName, language_code: a.languageCode, device: a.device, depth: a.depth }],
    { signal: a.signal },
  );
  const items = taskItems<RawItem>(ORGANIC_PATH, res)
    .filter((i) => ORGANIC_TYPES.has(i.type ?? ""))
    .map(toItem)
    .filter((i): i is SerpItem => i !== null);
  return { items, costUsd: dfsCost(res) };
}

/** Maps results at a named location or a point. */
export async function mapsSerp(a: {
  keyword: string;
  locationName?: string;
  coordinate?: { lat: number; lng: number };
  languageCode: string;
  device: "desktop" | "mobile";
  depth: number;
  signal?: AbortSignal;
}): Promise<{ items: SerpItem[]; costUsd: number | null }> {
  const where = a.coordinate
    ? { location_coordinate: `${a.coordinate.lat},${a.coordinate.lng},${GRID_ZOOM}z` }
    : { location_name: a.locationName ?? "United States" };
  const res = await dfsPost<Task>(
    MAPS_PATH,
    [{ keyword: a.keyword, ...where, language_code: a.languageCode, device: a.device, depth: a.depth }],
    { signal: a.signal },
  );
  const items = taskItems<RawItem>(MAPS_PATH, res)
    .filter((i) => (i.type ?? "maps_search") === "maps_search")
    .map(toItem)
    .filter((i): i is SerpItem => i !== null);
  return { items, costUsd: dfsCost(res) };
}

function hostOf(raw: string | null): string | null {
  if (!raw) return null;
  const t = raw.trim().toLowerCase();
  if (!t) return null;
  try {
    const host = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(t) ? t : `https://${t}`).hostname;
    return host.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

const normTitle = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** The client's own result: by website domain (or a subdomain of it), else a maps item with the business name. */
export function matchClient(
  items: SerpItem[],
  client: { website: string | null; businessName: string },
): SerpItem | null {
  const site = hostOf(client.website);
  if (site) {
    const byDomain = items.find((i) => {
      const d = hostOf(i.domain);
      return d !== null && (d === site || d.endsWith(`.${site}`));
    });
    if (byDomain) return byDomain;
  }
  const name = normTitle(client.businessName);
  if (!name) return null;
  return items.find((i) => i.type === "maps_search" && normTitle(i.title) === name) ?? null;
}
