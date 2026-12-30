// What the Business Profile Clients tab shows beyond the shared columns: new reviews per day, and per
// client what waits for approval, what happens to a new review, the post schedule and the newest reviews.
// Google gives only the newest reviews of a location, so nothing here is a total or an average rating.
import type { ReplyRule } from "@/lib/gbp/reply-rule";
import { addTo, emptyBuckets, windowStart, type Bucket } from "./buckets";

const DAYS = 30;
/** How far back the newest reviews of a client go (a small business can have months without one). */
const RECENT_DAYS = 180;
const RECENT = 5;
const DAY = 86_400_000;

export type GbpReviewKind = "good" | "low";
export type GbpRecentReview = {
  id: string;
  reviewer: string;
  stars: number;
  at: string;
  comment: string | null;
  state: "replied" | "drafted" | "none";
  /** The reply on Google, or the draft waiting for approval. */
  reply: string | null;
};
export type GbpClientInsight = {
  newReviews: number;
  /** Drafted replies and queued posts waiting in To review. */
  waiting: number;
  /** False when new reviews are only read on Run now. */
  monitored: boolean;
  rule: ReplyRule;
  posts: { on: boolean; cadence: string; approve: boolean };
  recent: GbpRecentReview[];
};
export type GbpInsights = { days: Bucket<GbpReviewKind>[]; byClient: Record<string, GbpClientInsight> };

/* eslint-disable @typescript-eslint/no-explicit-any */
type Reader = {
  gbpAutomationConfig: { findMany(args: any): Promise<any[]> };
  gbpPost: { groupBy(args: any): Promise<any> };
  gbpReviewRecord: { findMany(args: any): Promise<any[]>; groupBy(args: any): Promise<any> };
};
/* eslint-enable @typescript-eslint/no-explicit-any */

const CADENCE: Record<string, string> = {
  WEEKLY: "every week",
  TWICE_WEEKLY: "twice a week",
  BIWEEKLY: "every 2 weeks",
  MONTHLY: "every month",
};
const cut = (s: string | null | undefined, max: number): string | null => {
  const t = s?.trim();
  return !t ? null : t.length > max ? `${t.slice(0, max).trimEnd()}…` : t;
};

/** `db` is tenantDb(agencyId); `ids` are the agency's ACTIVE clients. */
export async function loadGbpInsights(db: Reader, ids: string[], now: Date): Promise<GbpInsights> {
  const days = emptyBuckets(now, DAYS, 1, ["good", "low"] as const);
  if (ids.length === 0) return { days, byClient: {} };
  const inIds = { clientAccountId: { in: ids } };
  const [configs, reviews, drafts, posts] = await Promise.all([
    db.gbpAutomationConfig.findMany({ where: inIds }),
    db.gbpReviewRecord.findMany({
      where: { ...inIds, reviewCreateTime: { gte: new Date(now.getTime() - RECENT_DAYS * DAY) } },
      orderBy: { reviewCreateTime: "desc" },
      select: {
        reviewId: true, clientAccountId: true, reviewer: true, starRating: true, comment: true,
        reviewCreateTime: true, replyState: true, draftText: true, ownerReplyComment: true,
      },
    }),
    db.gbpReviewRecord.groupBy({ by: ["clientAccountId"], where: { ...inIds, replyState: "DRAFTED" }, _count: { _all: true } }),
    db.gbpPost.groupBy({ by: ["clientAccountId"], where: { ...inIds, status: "QUEUED" }, _count: { _all: true } }),
  ]);
  const cfgOf = new Map(configs.map((c) => [c.clientAccountId as string, c]));
  const waiting = new Map<string, number>();
  for (const g of [...drafts, ...posts]) waiting.set(g.clientAccountId, (waiting.get(g.clientAccountId) ?? 0) + g._count._all);

  const byClient: Record<string, GbpClientInsight> = {};
  for (const id of ids) {
    const cfg = cfgOf.get(id);
    byClient[id] = {
      newReviews: 0,
      waiting: waiting.get(id) ?? 0,
      monitored: cfg?.monitorEnabled ?? false,
      rule: {
        replyMode: cfg?.replyMode ?? "MANUAL",
        autoPostMinStars: cfg?.autoPostMinStars ?? 4,
        negativeThreshold: cfg?.negativeThreshold ?? 3,
      },
      posts: {
        on: cfg?.postsEnabled ?? false,
        cadence: CADENCE[cfg?.postCadence ?? "WEEKLY"] ?? CADENCE.WEEKLY,
        approve: !cfg?.postAutoPublish,
      },
      recent: [],
    };
  }
  const since = windowStart(now, DAYS, 1);
  for (const r of reviews) {
    const c = byClient[r.clientAccountId];
    if (!c || !r.reviewCreateTime) continue;
    const at = new Date(r.reviewCreateTime);
    if (at >= since) {
      c.newReviews += 1;
      addTo(days, 1, at, r.starRating >= 4 ? "good" : "low");
    }
    if (c.recent.length < RECENT) {
      const replied = r.replyState === "POSTED" || !!r.ownerReplyComment;
      const state = replied ? "replied" : r.replyState === "DRAFTED" ? "drafted" : "none";
      c.recent.push({
        id: r.reviewId,
        reviewer: r.reviewer,
        stars: r.starRating,
        at: at.toISOString(),
        comment: cut(r.comment, 600),
        state,
        reply: cut(replied ? r.ownerReplyComment : state === "drafted" ? r.draftText : null, 600),
      });
    }
  }
  return { days, byClient };
}
