// The blog tracker: MagnetOS's version of the SEO sheet "Blogs" tab
// (kw-weakness-finder Step 8 columns). One row per keyword topic, joined to the
// post written from it, plus posts that predate keyword research.
import type { BlogPostStatus, BlogTopicSource, BlogTopicStatus } from "@prisma/client";

export type TrackerStatus = "DRAFT" | "FAILED" | "QUEUED" | "IDEA_TIER_1" | "IDEA_TIER_2" | "PUBLISHED" | "REJECTED";

export type TrackerTopic = {
  id: string;
  clientAccountId: string;
  clientName: string;
  topic: string;
  keyword: string | null;
  angle: string | null;
  serpScore: number | null;
  currentRank: number | null;
  notes: string | null;
  status: BlogTopicStatus;
  source: BlogTopicSource;
  position: number;
  createdAt: Date;
};

export type TrackerPost = {
  id: string;
  clientAccountId: string;
  clientName: string;
  topicId: string | null;
  title: string;
  keyword: string;
  status: BlogPostStatus;
  wpUrl: string | null;
  publishedAt: Date | null;
  createdAt: Date;
  wordCount: number;
};

export type TrackerRow = {
  key: string;
  clientAccountId: string;
  clientName: string;
  title: string;
  keyword: string | null;
  angle: string | null;
  serpScore: number | null;
  currentRank: number | null;
  status: TrackerStatus;
  liveUrl: string | null;
  publishedAt: Date | null;
  wordCount: number | null;
  notes: string | null;
  blogPostId: string | null;
};

export type ClientTrackerRow = {
  key: string;
  title: string;
  status: "Planned" | "In review" | "Published";
  liveUrl: string | null;
  publishedAt: Date | null;
};

export const TRACKER_STATUS_LABEL: Record<TrackerStatus, string> = {
  DRAFT: "Draft, awaiting approval",
  FAILED: "Publish failed",
  QUEUED: "Queued",
  IDEA_TIER_1: "Idea (Tier 1)",
  IDEA_TIER_2: "Idea (Tier 2, entity stack)",
  PUBLISHED: "Published",
  REJECTED: "Rejected",
};

const ORDER: Record<TrackerStatus, number> = {
  DRAFT: 0,
  FAILED: 1,
  QUEUED: 2,
  IDEA_TIER_1: 2,
  IDEA_TIER_2: 3,
  PUBLISHED: 4,
  REJECTED: 5,
};

function postStatus(s: BlogPostStatus): TrackerStatus {
  if (s === "PUBLISHED" || s === "PARTIAL") return "PUBLISHED";
  if (s === "FAILED") return "FAILED";
  if (s === "REJECTED") return "REJECTED";
  return "DRAFT"; // PENDING_APPROVAL, PUBLISHING
}

function topicStatus(t: TrackerTopic): TrackerStatus {
  if (t.status === "PARKED") return "IDEA_TIER_2";
  return t.source === "RESEARCH" ? "IDEA_TIER_1" : "QUEUED";
}

export function buildTrackerRows(topics: TrackerTopic[], posts: TrackerPost[]): TrackerRow[] {
  const latest = new Map<string, TrackerPost>();
  for (const p of posts) {
    if (!p.topicId) continue;
    const cur = latest.get(p.topicId);
    if (!cur || p.createdAt > cur.createdAt) latest.set(p.topicId, p);
  }
  const topicIds = new Set(topics.map((t) => t.id));
  const position = new Map<string, number>();

  const rows: TrackerRow[] = topics.map((t) => {
    position.set(t.id, t.position);
    let p = latest.get(t.id) ?? null;
    // Rejecting a draft puts its topic back in the queue: show the idea again.
    if (p && p.status === "REJECTED" && t.status === "QUEUED") p = null;
    return {
      key: t.id,
      clientAccountId: t.clientAccountId,
      clientName: t.clientName,
      title: p?.title ?? t.topic,
      keyword: t.keyword ?? p?.keyword ?? null,
      angle: t.angle,
      serpScore: t.serpScore,
      currentRank: t.currentRank,
      status: p ? postStatus(p.status) : topicStatus(t),
      liveUrl: p?.wpUrl ?? null,
      publishedAt: p?.publishedAt ?? null,
      wordCount: p ? p.wordCount : null,
      notes: t.notes,
      blogPostId: p?.id ?? null,
    };
  });

  for (const p of posts) {
    if (p.topicId && topicIds.has(p.topicId)) continue;
    rows.push({
      key: `post:${p.id}`,
      clientAccountId: p.clientAccountId,
      clientName: p.clientName,
      title: p.title,
      keyword: p.keyword,
      angle: null,
      serpScore: null,
      currentRank: null,
      status: postStatus(p.status),
      liveUrl: p.wpUrl,
      publishedAt: p.publishedAt,
      wordCount: p.wordCount,
      notes: null,
      blogPostId: p.id,
    });
  }

  const time = (d: Date | null) => (d ? new Date(d).getTime() : 0);
  return rows.sort(
    (a, b) =>
      ORDER[a.status] - ORDER[b.status] ||
      (a.status === "PUBLISHED" ? time(b.publishedAt) - time(a.publishedAt) : 0) ||
      (position.get(a.key) ?? 0) - (position.get(b.key) ?? 0)
  );
}

/** What a CLIENT user sees: their planned, in-review and published posts. No scores, signals, notes or drafts. */
export function clientTrackerRows(rows: TrackerRow[]): ClientTrackerRow[] {
  return rows
    .filter((r) => r.status !== "IDEA_TIER_2" && r.status !== "REJECTED")
    .map((r) => ({
      key: r.key,
      title: r.title,
      status:
        r.status === "PUBLISHED"
          ? ("Published" as const)
          : r.status === "DRAFT" || r.status === "FAILED"
            ? ("In review" as const)
            : ("Planned" as const),
      liveUrl: r.status === "PUBLISHED" ? r.liveUrl : null,
      publishedAt: r.status === "PUBLISHED" ? r.publishedAt : null,
    }));
}
