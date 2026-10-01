import { dfsPost } from "@/lib/dataforseo/client";
import type { SerpRow } from "@/lib/blog/research/score";

const US = 2840;
const STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};
const BY_NAME = new Map(Object.values(STATES).map((s) => [s.toLowerCase(), s]));

/** "Tampa, FL" / "Tampa, Florida" → "Tampa,Florida,United States" (DataForSEO location_name). */
export function locationNameFor(area: string | null | undefined): string | null {
  const parts = (area ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const [city, st] = parts;
  const state = STATES[st.toUpperCase()] ?? BY_NAME.get(st.toLowerCase()) ?? null;
  return state ? `${city},${state},United States` : null;
}

type Item = { type?: string; rank_group?: number; domain?: string; title?: string; url?: string };

export function parseOrganicItems(items: unknown[]): SerpRow[] {
  return (items as Item[])
    .filter((i) => i?.type === "organic" && i.url)
    .sort((a, b) => (a.rank_group ?? 99) - (b.rank_group ?? 99))
    .slice(0, 10)
    .map((i) => ({
      position: i.rank_group ?? 0,
      domain: (i.domain ?? "").replace(/^www\./, "").toLowerCase(),
      title: i.title ?? "",
      url: i.url!,
    }));
}

type SerpResponse = { tasks?: { status_code?: number; status_message?: string; result?: { items?: unknown[] }[] }[] };

async function call(keyword: string, loc: { location_name: string } | { location_code: number }) {
  const json = await dfsPost<SerpResponse>("/v3/serp/google/organic/live/advanced", [
    { keyword, ...loc, language_code: "en", device: "desktop", depth: 10 },
  ]);
  const task = json.tasks?.[0];
  if (task?.status_code && task.status_code >= 40000) throw new Error(task.status_message ?? `DataForSEO ${task.status_code}`);
  return parseOrganicItems(task?.result?.[0]?.items ?? []);
}

/** kw-weakness-finder Step 3: top-10 organic results at the client's location (US fallback). */
export async function fetchOrganicTop10(keyword: string, location: string | null): Promise<{ rows: SerpRow[]; location: string }> {
  if (location) {
    try {
      return { rows: await call(keyword, { location_name: location }), location };
    } catch (e) {
      if (!/location/i.test(e instanceof Error ? e.message : String(e))) throw e;
    }
  }
  return { rows: await call(keyword, { location_code: US }), location: "United States" };
}
