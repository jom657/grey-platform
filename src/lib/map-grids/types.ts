/** The parts of a DataForSEO Maps SERP item the engine reads. */
export type MapsItem = {
  type?: string;
  rank_group?: number;
  place_id?: string;
  cid?: string;
  title?: string;
  rating?: { value?: number; votes_count?: number };
};

export type GridTarget = { placeId: string | null; cid: string | null; businessName: string };

export type KeywordSummary = {
  keyword: string;
  avgRank: number;
  top3: number;
  top10: number;
  found: number;
  ranks: (number | null)[];
};

/** Same shape SEO Utils stores in MapGridRun.competitors (plus placeId). */
export type StoredCompetitor = {
  placeId: string | null;
  title: string;
  rating: number | null;
  reviews: number | null;
  avgRank: number;
  beatsInTop3: number;
};
