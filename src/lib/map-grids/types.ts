import type { MapCompetitor } from "@/lib/seo-utils/grid-summary";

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

export type GridSnapshot = { ranAt: string; ranks: (number | null)[]; avgRank: number; top3: number; solv: number };

/** What the heatmap and the reports read for one grid. */
export type MapGridView = {
  gridId: string;
  label: string;
  businessName: string;
  address: string | null;
  /** The set-up values, so the edit form can resend them. */
  placeId: string | null;
  cid: string | null;
  centerLat: number;
  centerLng: number;
  gridSize: number;
  radiusMiles: number;
  keywords: string[];
  active: boolean;
  nextRunAt: string | null;
  running: boolean;
  lastError: string | null;
  canRunNow: boolean;
  runNowBlockedReason: string | null;
  costPerScanUsd: number;
  points: [number, number][];
  keywordsView: { keyword: string; latest: GridSnapshot | null; before: GridSnapshot | null }[];
  competitors: MapCompetitor[] | null;
};
