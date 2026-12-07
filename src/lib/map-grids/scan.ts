import { fetchMapsPoint } from "@/lib/dataforseo/maps";
import { gridPoints } from "./geometry";
import { findRank, summariseKeyword, topCompetitors } from "./summary";
import type { GridTarget, KeywordSummary, MapsItem, StoredCompetitor } from "./types";

const CONCURRENCY = 8;

export type ScanGrid = {
  centerLat: number;
  centerLng: number;
  gridSize: number;
  radiusMiles: number;
  keywords: string[];
  placeId: string | null;
  cid: string | null;
  businessName: string;
};

export type ScanResult = {
  points: [number, number][];
  keywords: KeywordSummary[];
  competitors: StoredCompetitor[];
  /** Every attempt made, retries included (billing). */
  calls: number;
};

export class ScanError extends Error {
  calls: number;
  constructor(message: string, calls: number) {
    super(message);
    this.name = "ScanError";
    this.calls = calls;
  }
}

type FetchPoint = (keyword: string, lat: number, lng: number) => Promise<MapsItem[]>;

/** Scan every keyword at every grid point (8 at a time, each failed call retried once). */
export async function scanGrid(grid: ScanGrid, fetchPoint: FetchPoint = fetchMapsPoint): Promise<ScanResult> {
  const points = gridPoints(grid.centerLat, grid.centerLng, grid.gridSize, grid.radiusMiles);
  const target: GridTarget = { placeId: grid.placeId, cid: grid.cid, businessName: grid.businessName };
  const jobs = grid.keywords.flatMap((_, k) => points.map((_, p) => ({ k, p })));
  const results: MapsItem[][][] = grid.keywords.map(() => points.map(() => []));

  let calls = 0;
  let next = 0;
  let failure: Error | null = null;

  async function attempt(keyword: string, lat: number, lng: number): Promise<MapsItem[]> {
    calls++;
    try {
      return await fetchPoint(keyword, lat, lng);
    } catch {
      calls++;
      return await fetchPoint(keyword, lat, lng);
    }
  }

  async function worker() {
    while (!failure && next < jobs.length) {
      const { k, p } = jobs[next++];
      try {
        results[k][p] = await attempt(grid.keywords[k], points[p][0], points[p][1]);
      } catch (e) {
        failure ??= e instanceof Error ? e : new Error(String(e));
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker));
  if (failure) throw new ScanError((failure as Error).message, calls);

  const keywords = grid.keywords.map((kw, k) =>
    summariseKeyword(kw, results[k].map((items) => findRank(items, target))),
  );
  const competitors = topCompetitors(
    results.flatMap((perPoint) => perPoint.map((items) => ({ items, clientRank: findRank(items, target) }))),
    target,
  );
  return { points, keywords, competitors, calls };
}
