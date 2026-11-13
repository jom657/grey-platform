// Shapes returned by the seo-utils-bridge (claude-sidecar repo, seo-utils-bridge/).
// Keep in sync with its src/server.ts and src/summary.ts.

export type BridgeGridReport = {
  id: number;
  name: string;
  placeId: string | null;
  centerLat: number;
  centerLng: number;
  gridSize: number;
  spacing: number;
  unit: string;
  schedule: string;
  keywords: string[];
  latestSnapshotAt: string | null;
};

export type BridgeKeywordSummary = {
  keyword: string;
  /** One entry per point in `points`; null = not in the top 20 there. */
  ranks: (number | null)[];
  /** Missing points count as 21. */
  avgRank: number;
  top3: number;
  top10: number;
  found: number;
};

export type BridgeCompetitor = {
  placeId: string;
  title: string;
  rating: number | null;
  reviews: number | null;
  avgRank: number;
  beatsInTop3: number;
};

export type BridgeGridSnapshot = {
  id: number;
  reportId: number;
  /** SQLite text timestamp from SEO Utils, UTC ("YYYY-MM-DD HH:MM:SS"). */
  createdAt: string;
  totalGridPoints: number;
  summary: { points: [number, number][]; keywords: BridgeKeywordSummary[]; competitors: BridgeCompetitor[] };
};
