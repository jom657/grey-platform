export const GRID_SIZES = [3, 5, 7] as const;
export const DEFAULT_GRID_SIZE = 7;
export const RADIUS_MIN_MILES = 0.5;
export const RADIUS_MAX_MILES = 10;
export const DEFAULT_RADIUS_MILES = 3;
export const MAX_KEYWORDS = 5;
export const MAX_GRIDS_PER_CLIENT = 3;
/** DataForSEO price of one Maps live call. */
export const MAPS_LIVE_COST_USD = 0.002;
export const GRID_ZOOM = 15;
export const SERP_DEPTH = 20;
/** A business not found in the top 20 counts as this rank in averages. */
export const MISSING_RANK = 21;
export const RUN_NOW_COOLDOWN_MS = 86_400_000;
export const STALE_RUN_MS = 1_800_000;
export const MONTHLY_INTERVAL_DAYS = 30;
export const FAILURE_RETRY_DAYS = 3;

/** size² points × keywords calls, at the per-call price. */
export function estimateScanCostUsd(size: number, keywordCount: number): number {
  return Math.round(size * size * keywordCount * MAPS_LIVE_COST_USD * 1e6) / 1e6;
}
