// What the Map grids Clients tab shows beyond the shared columns: each client's latest map as a small
// picture, how much of it is in the top 3 and how that moved since the first scan ("Before" in the opened grid). It counts the same
// scans and keywords as the opened grids (map-grids/read.ts): the grid's current shape and keywords.
import { rankBand, type RankBand } from "@/components/map-grids/bands";

const MISSING_RANK = 21;

export type BandCounts = Record<RankBand, number>;
export type MapClientInsight = {
  /** The first keyword of the client's first scanned grid, point by point, row by row from the north west. */
  map: { keyword: string; size: number; bands: RankBand[] };
  bands: BandCounts;
  /** Share of all points in the top 3, 0 to 100. */
  top3: number;
  /** The same share in the first scan (or the one picked as the baseline); null when any grid or keyword has nothing to compare with. */
  before: number | null;
  /** 21 means not in the top 20. */
  avgRank: number;
};
export type MapInsights = { bands: BandCounts; byClient: Record<string, MapClientInsight> };

/* eslint-disable @typescript-eslint/no-explicit-any */
type Reader = { mapGridRun: { findMany(args: any): Promise<any[]> } };
/* eslint-enable @typescript-eslint/no-explicit-any */

export type InsightGrid = { id: string; clientAccountId: string; geometryVersion: number; keywords: string[] };
type Run = { id: string; gridId: string; geometryVersion: number | null; baseline: boolean };
type Scan = { gridSize: number; keywords: { keyword: string; ranks: (number | null)[] }[] };

const noBands = (): BandCounts => ({ top3: 0, top10: 0, top20: 0, none: 0 });
const total = (b: BandCounts) => b.top3 + b.top10 + b.top20 + b.none;
const share = (hit: number, all: number) => (all > 0 ? (hit / all) * 100 : 0);
const inTop3 = (ranks: (number | null)[]) => ranks.filter((r) => rankBand(r) === "top3").length;

/** `db` is tenantDb(agencyId); `grids` are the agency's own, oldest first. */
export async function loadMapInsights(db: Reader, grids: InsightGrid[]): Promise<MapInsights> {
  const out: MapInsights = { bands: noBands(), byClient: {} };
  if (grids.length === 0) return out;
  const runs: Run[] = await db.mapGridRun.findMany({
    where: { gridId: { in: grids.map((g) => g.id) }, source: "PLATFORM", status: "DONE" },
    orderBy: { ranAt: "desc" },
    select: { id: true, gridId: true, geometryVersion: true, baseline: true },
  });
  // Per grid the newest scan of its current shape, and the one to compare with (none when it's the only one).
  const pair = new Map<string, string[]>();
  for (const g of grids) {
    const mine = runs.filter((r) => r.gridId === g.id && r.geometryVersion === g.geometryVersion);
    if (mine.length === 0) continue;
    const before = mine.find((r) => r.baseline) ?? mine[mine.length - 1];
    pair.set(g.id, before.id === mine[0].id ? [before.id] : [mine[0].id, before.id]);
  }
  const wanted = [...pair.values()].flat();
  if (wanted.length === 0) return out;
  const full = await db.mapGridRun.findMany({
    where: { id: { in: wanted } },
    select: { id: true, gridSize: true, keywords: { select: { keyword: true, ranks: true } } },
  });
  const scanOf = new Map<string, Scan>(full.map((r) => [r.id as string, r as Scan]));

  const sums = new Map<string, { bands: BandCounts; map: MapClientInsight["map"] | null; rank: number; was: [number, number]; comparable: boolean }>();
  for (const g of grids) {
    const [latest, before] = (pair.get(g.id) ?? []).map((id) => scanOf.get(id));
    if (!latest) continue;
    const s = sums.get(g.clientAccountId) ?? { bands: noBands(), map: null, rank: 0, was: [0, 0], comparable: true };
    for (const keyword of g.keywords) {
      const kw = latest.keywords?.find((k) => k.keyword === keyword);
      if (!kw || kw.ranks.length === 0) continue;
      const bands = kw.ranks.map((r) => rankBand(r));
      for (const b of bands) { s.bands[b] += 1; out.bands[b] += 1; }
      s.rank += kw.ranks.reduce<number>((n, r) => n + (r ?? MISSING_RANK), 0);
      s.map ??= { keyword, size: latest.gridSize, bands };
      const old = before?.keywords?.find((k) => k.keyword === keyword);
      if (old) s.was = [s.was[0] + inTop3(old.ranks), s.was[1] + old.ranks.length];
      else s.comparable = false;
    }
    sums.set(g.clientAccountId, s);
  }
  for (const [id, s] of sums) {
    if (!s.map) continue;
    out.byClient[id] = {
      map: s.map,
      bands: s.bands,
      top3: Math.round(share(s.bands.top3, total(s.bands))),
      before: s.comparable ? Math.round(share(...s.was)) : null,
      avgRank: Math.round((s.rank / total(s.bands)) * 10) / 10,
    };
  }
  return out;
}
