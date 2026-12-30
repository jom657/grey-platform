// What the Content Clients tab shows beyond the shared columns: posts published per week, and per client
// what gets written next, what waits for approval and the newest posts.
import { addTo, emptyBuckets, windowStart, type Bucket } from "./buckets";
import type { ClientReadiness } from "@/lib/blog/content-runs";

const WEEKS = 12;
const RECENT = 5;
const TOPICS = 5;

export type ContentKind = "blog" | "social";
export type ContentRecentPost = { id: string; title: string; status: string; tone: "good" | "warn" | "bad" | "none"; at: string; url: string | null };
export type ContentClientInsight = {
  missing: ClientReadiness["missing"];
  published: number;
  /** Drafts and idea lists waiting in To review. */
  waiting: number;
  /** Queued topics in the order they are written; `queued` counts all of them. */
  topics: { id: string; topic: string; keyword: string | null }[];
  queued: number;
  /** The newest idea list waiting to be chosen from. */
  ideasId: string | null;
  approveTopics: boolean;
  approvePosts: boolean;
  recent: ContentRecentPost[];
};
export type ContentInsights = { weeks: Bucket<ContentKind>[]; byClient: Record<string, ContentClientInsight> };

/* eslint-disable @typescript-eslint/no-explicit-any */
type Reader = Record<"blogAutomationConfig" | "blogTopic" | "blogPost" | "clientSocialPost" | "blogKeywordResearch", { findMany(args: any): Promise<any[]> }>;
/* eslint-enable @typescript-eslint/no-explicit-any */

const STATUS: Record<string, [string, ContentRecentPost["tone"]]> = {
  PENDING_APPROVAL: ["To review", "warn"],
  CHANGES_REQUESTED: ["Changes asked for", "warn"],
  CLIENT_REVIEW: ["With the client", "none"],
  APPROVED: ["Approved", "none"],
  PUBLISHING: ["Publishing", "none"],
  PUBLISHED: ["Published", "good"],
  PARTIAL: ["Partly published", "warn"],
  FAILED: ["Didn't publish", "bad"],
};

/** `db` is tenantDb(agencyId); `clients` are the agency's enrolled ACTIVE clients. */
export async function loadContentInsights(
  db: Reader,
  clients: { id: string; missing: ClientReadiness["missing"] }[],
  now: Date,
): Promise<ContentInsights> {
  const weeks = emptyBuckets(now, WEEKS, 7, ["blog", "social"] as const);
  if (clients.length === 0) return { weeks, byClient: {} };
  const inIds = { clientAccountId: { in: clients.map((c) => c.id) } };
  const since = windowStart(now, WEEKS, 7);
  const live = { in: ["PUBLISHED", "PARTIAL"] };
  const [configs, topics, lists, posts, socials] = await Promise.all([
    db.blogAutomationConfig.findMany({ where: inIds, select: { clientAccountId: true, autoPublish: true, approveTopicsFirst: true } }),
    // The writer's own order (blog/context.ts).
    db.blogTopic.findMany({
      where: { ...inIds, status: "QUEUED" },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      select: { id: true, clientAccountId: true, topic: true, keyword: true },
    }),
    db.blogKeywordResearch.findMany({ where: { ...inIds, status: "PENDING_APPROVAL" }, orderBy: { createdAt: "desc" }, select: { id: true, clientAccountId: true } }),
    // Everything still open, and what changed in the window.
    db.blogPost.findMany({
      where: { ...inIds, status: { in: Object.keys(STATUS) }, OR: [{ createdAt: { gte: since } }, { publishedAt: { gte: since } }, { status: { in: ["PENDING_APPROVAL", "CHANGES_REQUESTED"] } }] },
      orderBy: { createdAt: "desc" },
      select: { id: true, clientAccountId: true, title: true, status: true, wpUrl: true, createdAt: true, publishedAt: true },
    }),
    db.clientSocialPost.findMany({ where: { ...inIds, status: live, publishedAt: { gte: since } }, select: { clientAccountId: true, publishedAt: true } }),
  ]);
  const cfgOf = new Map(configs.map((c) => [c.clientAccountId as string, c]));
  const byClient: Record<string, ContentClientInsight> = {};
  for (const c of clients) {
    const mine = topics.filter((t) => t.clientAccountId === c.id);
    const ideas = lists.filter((l) => l.clientAccountId === c.id);
    byClient[c.id] = {
      missing: c.missing,
      published: 0,
      waiting: ideas.length,
      topics: mine.slice(0, TOPICS).map((t) => ({ id: t.id, topic: t.topic, keyword: t.keyword ?? null })),
      queued: mine.length,
      ideasId: ideas[0]?.id ?? null,
      approveTopics: cfgOf.get(c.id)?.approveTopicsFirst ?? false,
      approvePosts: !cfgOf.get(c.id)?.autoPublish,
      recent: [],
    };
  }
  for (const p of posts) {
    const c = byClient[p.clientAccountId];
    if (!c) continue;
    if ((p.status === "PUBLISHED" || p.status === "PARTIAL") && p.publishedAt && new Date(p.publishedAt) >= since) {
      c.published += 1;
      addTo(weeks, 7, p.publishedAt, "blog");
    }
    if (p.status === "PENDING_APPROVAL" || p.status === "CHANGES_REQUESTED") c.waiting += 1;
    if (c.recent.length < RECENT) {
      const [status, tone] = STATUS[p.status];
      c.recent.push({
        id: p.id, title: p.title, status, tone,
        at: new Date(p.publishedAt ?? p.createdAt).toISOString(),
        url: p.wpUrl && /^https?:\/\//.test(p.wpUrl) ? p.wpUrl : null,
      });
    }
  }
  for (const s of socials) {
    const c = byClient[s.clientAccountId];
    if (!c) continue;
    c.published += 1;
    addTo(weeks, 7, s.publishedAt, "social");
  }
  return { weeks, byClient };
}
