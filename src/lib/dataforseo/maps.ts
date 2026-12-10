import { dfsPost } from "./client";
import { GRID_ZOOM, SERP_DEPTH } from "@/lib/map-grids/constants";
import type { MapsItem } from "@/lib/map-grids/types";

type TaskResponse<I> = {
  tasks?: { status_code?: number; status_message?: string; result?: { items?: I[] | null }[] | null }[];
};

/** First task's items; throws on a task-level error (dfsPost only checks the top level). */
export function taskItems<I>(path: string, res: TaskResponse<I>): I[] {
  const task = res.tasks?.[0];
  if (!task) throw new Error(`DataForSEO ${path} → no task in response`);
  if (typeof task.status_code === "number" && task.status_code >= 40000) {
    throw new Error(`DataForSEO ${path} → ${task.status_code}: ${task.status_message ?? "error"}`);
  }
  return task.result?.[0]?.items ?? [];
}

const MAPS_PATH = "/v3/serp/google/maps/live/advanced";
const INFO_PATH = "/v3/business_data/google/my_business_info/live";

/** One Maps SERP live call at a coordinate. */
export async function fetchMapsPoint(keyword: string, lat: number, lng: number): Promise<MapsItem[]> {
  const res = await dfsPost<TaskResponse<MapsItem>>(MAPS_PATH, [
    {
      keyword,
      location_coordinate: `${lat},${lng},${GRID_ZOOM}z`,
      language_code: "en",
      device: "mobile",
      depth: SERP_DEPTH,
    },
  ]);
  return taskItems(MAPS_PATH, res);
}

export type LocatedBusiness = {
  title: string;
  address: string | null;
  lat: number;
  lng: number;
  placeId: string | null;
  cid: string | null;
};

type BusinessItem = {
  type?: string;
  title?: string;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  place_id?: string | null;
  cid?: string | null;
};

function toLocated(item: BusinessItem | undefined): LocatedBusiness | null {
  if (!item || typeof item.latitude !== "number" || typeof item.longitude !== "number") return null;
  return {
    title: item.title ?? "",
    address: item.address ?? null,
    lat: item.latitude,
    lng: item.longitude,
    placeId: item.place_id ?? null,
    cid: item.cid ?? null,
  };
}

/**
 * Find a business's coordinates and ids from a place id or a search query.
 * my_business_info first; any error or empty result (for example the endpoint
 * isn't available on the plan) falls back to one Maps SERP call for the query,
 * taking the first maps_search item. The fallback uses `location_code` 2840,
 * not a coordinate, since we don't know where the business is yet.
 */
export async function locateBusiness(input: {
  placeId?: string | null;
  query?: string | null;
}): Promise<LocatedBusiness | null> {
  const placeId = input.placeId?.trim() || null;
  const query = input.query?.trim() || null;
  const keyword = placeId ? `place_id:${placeId}` : query;
  if (!keyword) return null;

  try {
    const res = await dfsPost<TaskResponse<BusinessItem>>(INFO_PATH, [
      { keyword, location_code: 2840, language_code: "en" },
    ]);
    const found = toLocated(taskItems(INFO_PATH, res)[0]);
    if (found) return found;
  } catch {
    // fall through to the Maps SERP
  }
  if (!query) return null;

  const res = await dfsPost<TaskResponse<BusinessItem>>(MAPS_PATH, [
    { keyword: query, location_code: 2840, language_code: "en", device: "mobile", depth: SERP_DEPTH },
  ]);
  return toLocated(taskItems(MAPS_PATH, res).find((i) => i.type === "maps_search"));
}
