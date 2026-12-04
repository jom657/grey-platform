// The blog tracker: MagnetOS's version of the SEO sheet "Blogs" tab
// (kw-weakness-finder Step 8 columns). One row per keyword topic, joined to the
// post written from it, plus posts that predate keyword research.
import type { BlogPostStatus, BlogTopicSource, BlogTopicStatus, SocialChannel } from "@prisma/client";
import { buildPlacements, clientPlacements, type ClientPlacement, type Placement, type PlacementInput } from "./placements";

export type TrackerStatus =
  | "DRAFT"
  | "WITH_CLIENT"
  | "CHANGES_REQUESTED"
  | "APPROVED"
  | "FAILED"
  | "QUEUED"
  | "IDEA_TIER_1"
  | "IDEA_TIER_2"
  | "PUBLISHED"
  | "REJECTED";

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

/** How far a post's video got, including the stages placements don't show (being made, version to choose). */
export type VideoSummary = {
  /** BlogVideo status: RENDERING | READY | FAILED; null = no BlogVideo row. */
  status: string | null;
  /** A FINAL run the post is waiting for is still going. */
  pendingFinal: boolean;
  /** Linked video editor project: IDLE | RUNNING | FAILED; null = no project. */
  projectStatus: string | null;
  versions: number;
  onWordPress: boolean;
  /** Channels ticked in the Post video dialog that still wait (final render or live post). */
  waiting?: string[];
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
  kind?: "AUTHORITY" | "LOCAL";
  localArea?: string | null;
  /** Where the post goes and how far it got (src/lib/blog/placements.ts). */
  placementInput?: PlacementInput;
  wpEditUrl?: string | null;
  /** driveDeliveryOn for this post's client: a manual publish includes Drive. */
  driveDelivery?: boolean;
  videoProjectId?: string | null;
  videoSummary?: VideoSummary | null;
  /** Text of MANUAL channels, for Copy text. */
  manualTexts?: Partial<Record<SocialChannel, string>>;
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
  /** Set on topics with no post yet (queued / ideas): the team can remove them. */
  removableTopicId: string | null;
  /** Where the topic came from; null for a post with no topic row. */
  topicSource: BlogTopicSource | null;
  /** LOCAL = a neighborhood / town post (src/lib/blog/local.ts). */
  kind: "AUTHORITY" | "LOCAL";
  localArea: string | null;
  placements: Placement[];
  postStatus: BlogPostStatus | null;
  wpEditUrl: string | null;
  driveDelivery: boolean;
  videoProjectId: string | null;
  video: VideoSummary | null;
  manualTexts: Partial<Record<SocialChannel, string>>;
};

export type ClientStatus = "Planned" | "In progress" | "Needs your approval" | "Changes requested" | "Approved" | "Published";

export type ClientTrackerRow = {
  key: string;
  title: string;
  status: ClientStatus;
  liveUrl: string | null;
  publishedAt: Date | null;
  placements: ClientPlacement[];
  blogPostId: string | null;
  /** The draft is shared with the client right now (they can approve it). */
  inClientReview: boolean;
  kind: "AUTHORITY" | "LOCAL";
  localArea: string | null;
};

export const TRACKER_STATUS_LABEL: Record<TrackerStatus, string> = {
  DRAFT: "Draft, team review",
  WITH_CLIENT: "With client",
  CHANGES_REQUESTED: "Changes requested",
  APPROVED: "Client approved",
  FAILED: "Publish failed",
  QUEUED: "Queued",
  IDEA_TIER_1: "Idea (Tier 1)",
  IDEA_TIER_2: "Idea (Tier 2, entity stack)",
  PUBLISHED: "Published",
  REJECTED: "Rejected",
};

const ORDER: Record<TrackerStatus, number> = {
  CHANGES_REQUESTED: 0,
  DRAFT: 0,
  WITH_CLIENT: 0,
  APPROVED: 0,
  FAILED: 1,
  QUEUED: 2,
  IDEA_TIER_1: 2,
  IDEA_TIER_2: 3,
  PUBLISHED: 4,
  REJECTED: 5,
};

/**
 * Where a topic goes when its draft is rejected. A harder or unscored research
 * keyword goes back to PARKED so a scheduled run can't rewrite what the team just
 * turned down.
 */
export function topicStatusAfterReject(topic: { source: BlogTopicSource; serpScore: number | null }): "QUEUED" | "PARKED" {
  return topic.source === "RESEARCH" && (topic.serpScore == null || topic.serpScore < 60) ? "PARKED" : "QUEUED";
}

function postStatus(s: BlogPostStatus): TrackerStatus {
  if (s === "PUBLISHED" || s === "PARTIAL") return "PUBLISHED";
  if (s === "FAILED") return "FAILED";
  if (s === "REJECTED") return "REJECTED";
  if (s === "CLIENT_REVIEW") return "WITH_CLIENT";
  if (s === "CHANGES_REQUESTED") return "CHANGES_REQUESTED";
  if (s === "APPROVED") return "APPROVED";
  return "DRAFT"; // PENDING_APPROVAL, PUBLISHING
}

function topicStatus(t: TrackerTopic): TrackerStatus {
  if (t.status === "PARKED") return "IDEA_TIER_2";
  return t.source === "RESEARCH" ? "IDEA_TIER_1" : "QUEUED";
}

function postFields(p: TrackerPost | null) {
  return {
    placements: p?.placementInput ? buildPlacements(p.placementInput) : [],
    postStatus: p?.status ?? null,
    wpEditUrl: p?.wpEditUrl ?? null,
    driveDelivery: p?.driveDelivery ?? false,
    videoProjectId: p?.videoProjectId ?? null,
    video: p?.videoSummary ?? null,
    manualTexts: p?.manualTexts ?? {},
  };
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
    // Rejecting a draft puts its topic back with the ideas: show the idea again.
    if (p && p.status === "REJECTED" && t.status !== "USED") p = null;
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
      removableTopicId: !p && t.status !== "USED" ? t.id : null,
      topicSource: t.source,
      kind: p?.kind ?? "AUTHORITY",
      localArea: p?.localArea ?? null,
      ...postFields(p),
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
      removableTopicId: null,
      topicSource: null,
      kind: p.kind ?? "AUTHORITY",
      localArea: p.localArea ?? null,
      ...postFields(p),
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

const CLIENT_STATUS: Record<TrackerStatus, ClientStatus | null> = {
  QUEUED: "Planned",
  IDEA_TIER_1: "Planned",
  IDEA_TIER_2: null,
  DRAFT: "In progress", // team review: the draft isn't shared yet
  FAILED: "In progress",
  WITH_CLIENT: "Needs your approval",
  CHANGES_REQUESTED: "Changes requested",
  APPROVED: "Approved",
  PUBLISHED: "Published",
  REJECTED: null,
};

/** What a CLIENT user sees: no scores, signals, notes, Tier 2 ideas or rejected drafts. */
export function clientTrackerRows(rows: TrackerRow[]): ClientTrackerRow[] {
  return rows.flatMap((r) => {
    const status = CLIENT_STATUS[r.status];
    if (!status) return [];
    return [
      {
        key: r.key,
        title: r.title,
        status,
        liveUrl: r.status === "PUBLISHED" ? r.liveUrl : null,
        publishedAt: r.status === "PUBLISHED" ? r.publishedAt : null,
        placements: clientPlacements(r.placements, { inClientReview: r.postStatus === "CLIENT_REVIEW" }),
        blogPostId: r.blogPostId,
        inClientReview: r.postStatus === "CLIENT_REVIEW",
        kind: r.kind,
        localArea: r.localArea,
      },
    ];
  });
}
