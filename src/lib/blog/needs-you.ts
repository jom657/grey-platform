// "Needs you" strip over the team Tracker: what's waiting on someone, by kind.
import type { TrackerRow } from "./tracker";

export type NeedsYouKey = "DRAFTS" | "KEYWORDS" | "CHANGES" | "CLIENT_APPROVED" | "VIDEOS" | "FAILED";

export const NEEDS_YOU_ORDER: NeedsYouKey[] = ["DRAFTS", "KEYWORDS", "CHANGES", "CLIENT_APPROVED", "VIDEOS", "FAILED"];

/** The strip filters a row matches. KEYWORDS never comes from a row (keyword lists aren't rows). */
export function needsYouKeys(row: TrackerRow): NeedsYouKey[] {
  const keys: NeedsYouKey[] = [];
  if (row.postStatus === "PENDING_APPROVAL") keys.push("DRAFTS");
  if (row.postStatus === "CHANGES_REQUESTED") keys.push("CHANGES");
  if (row.postStatus === "APPROVED") keys.push("CLIENT_APPROVED");
  const parts = row.placements.flatMap((p) => p.parts);
  if (parts.some((x) => (x.ref.type === "youtube" || x.ref.type === "reel") && x.state === "NEEDS_APPROVAL" && !x.waitingForWebsite))
    keys.push("VIDEOS");
  if (parts.some((x) => x.state === "FAILED")) keys.push("FAILED");
  return keys;
}

export function needsYouCounts(rows: TrackerRow[], pendingKeywordLists: number): Record<NeedsYouKey, number> {
  const counts: Record<NeedsYouKey, number> = { DRAFTS: 0, KEYWORDS: pendingKeywordLists, CHANGES: 0, CLIENT_APPROVED: 0, VIDEOS: 0, FAILED: 0 };
  for (const r of rows) for (const k of needsYouKeys(r)) counts[k]++;
  return counts;
}
