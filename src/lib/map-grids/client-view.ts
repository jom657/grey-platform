import type { MapGridView } from "./types";

/**
 * What an end client (CLIENT user, client report) may see of a grid: the scans only. No errors,
 * cost, schedule, Run now, place ids or competitors.
 */
export function forClientView(v: MapGridView): MapGridView {
  return {
    ...v,
    placeId: null,
    cid: null,
    nextRunAt: null,
    running: false,
    lastError: null,
    canRunNow: false,
    runNowBlockedReason: null,
    costPerScanUsd: 0,
    competitors: null,
  };
}
