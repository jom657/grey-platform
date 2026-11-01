import prisma from "@/lib/prisma";
import { ActivityTypes } from "@/lib/activity";

/**
 * MagnetOS-side facts for the project Analytics summary: the work the team
 * finished in the period, and the client's Google reviews. Read-only.
 */

const DONE_NAMES = ["done", "complete", "completed", "finished"];
/** Same rule as the MCP progress tools: a column whose name says it's done. */
export function isDoneColumnName(name: string): boolean {
  const n = name.toLowerCase();
  return DONE_NAMES.some((d) => n.includes(d));
}

export type WorkDone = {
  /** Newest first, at most 10. */
  tasks: { id: string; title: string; board: string; at: string }[];
  /** Every task moved to a done column in the period (and still there). */
  taskCount: number;
  blogPosts: { title: string; url: string | null; at: string }[];
  photosPublished: number;
  seoFixesDone: number;
  reviewReplies: number;
};

export type ReviewSummary = {
  count: number;
  priorCount: number;
  /** Average stars of the period's reviews; null when there are none. */
  average: number | null;
  priorAverage: number | null;
  /** Period's reviews that have an owner reply. */
  replied: number;
  /** Newest first, at most 3. */
  recent: { reviewer: string; stars: number; comment: string | null; at: string; replied: boolean }[];
};

/** Distinct task ids moved into a done column, newest move first. */
export function doneMoves(
  logs: { taskId: string | null; metadata: string | null; createdAt: Date }[]
): { taskId: string; at: Date }[] {
  const seen = new Set<string>();
  const out: { taskId: string; at: Date }[] = [];
  for (const l of logs) {
    if (!l.taskId || seen.has(l.taskId) || !l.metadata) continue;
    let to = "";
    try {
      to = String((JSON.parse(l.metadata) as { toColumn?: unknown }).toColumn ?? "");
    } catch {
      continue;
    }
    if (!to || !isDoneColumnName(to)) continue;
    seen.add(l.taskId);
    out.push({ taskId: l.taskId, at: l.createdAt });
  }
  return out;
}

export async function workDone(
  projectId: string,
  clientAccountId: string | null,
  start: Date,
  end: Date
): Promise<WorkDone> {
  const range = { gte: start, lt: end };
  const [logs, blogPosts, photosPublished, seoFixesDone, reviewReplies] = await Promise.all([
    prisma.activityLog.findMany({
      where: { projectId, type: ActivityTypes.TASK_MOVED, createdAt: range },
      select: { taskId: true, metadata: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 500,
    }),
    clientAccountId
      ? prisma.blogPost.findMany({
          where: { clientAccountId, publishedAt: range, wpUrl: { not: null } },
          select: { title: true, wpUrl: true, publishedAt: true },
          orderBy: { publishedAt: "desc" },
          take: 10,
        })
      : Promise.resolve([]),
    clientAccountId
      ? prisma.photoCandidate.count({
          where: { clientAccountId, publishedAt: range, status: { in: ["PUBLISHED", "PARTIAL"] } },
        })
      : Promise.resolve(0),
    clientAccountId
      ? prisma.seoFix.count({ where: { clientAccountId, status: "DONE", doneAt: range } })
      : Promise.resolve(0),
    clientAccountId
      ? prisma.gbpReviewRecord.count({ where: { clientAccountId, postedAt: range } })
      : Promise.resolve(0),
  ]);

  // Keep tasks that are still in a done column (moved back = not done).
  const moves = doneMoves(logs);
  const tasks = moves.length
    ? await prisma.task.findMany({
        where: { id: { in: moves.map((m) => m.taskId) }, projectId },
        select: { id: true, title: true, column: { select: { name: true } }, subproject: { select: { name: true } } },
      })
    : [];
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const done = moves
    .map((m) => ({ m, t: byId.get(m.taskId) }))
    .filter((x) => x.t && isDoneColumnName(x.t.column.name))
    .map(({ m, t }) => ({ id: t!.id, title: t!.title, board: t!.subproject.name, at: m.at.toISOString() }));

  return {
    tasks: done.slice(0, 10),
    taskCount: done.length,
    blogPosts: blogPosts.map((p) => ({
      title: p.title,
      url: p.wpUrl,
      at: (p.publishedAt ?? new Date()).toISOString(),
    })),
    photosPublished,
    seoFixesDone,
    reviewReplies,
  };
}

/** Null when MagnetOS has never stored a review for this client. */
export async function reviewSummary(
  clientAccountId: string,
  current: { start: Date; end: Date },
  prior: { start: Date; end: Date }
): Promise<ReviewSummary | null> {
  const any = await prisma.gbpReviewRecord.findFirst({
    where: { clientAccountId },
    select: { id: true },
  });
  if (!any) return null;

  const [cur, pri] = await Promise.all([
    prisma.gbpReviewRecord.findMany({
      where: { clientAccountId, reviewCreateTime: { gte: current.start, lt: current.end } },
      select: { reviewer: true, starRating: true, comment: true, reviewCreateTime: true, ownerReplyComment: true },
      orderBy: { reviewCreateTime: "desc" },
    }),
    prisma.gbpReviewRecord.findMany({
      where: { clientAccountId, reviewCreateTime: { gte: prior.start, lt: prior.end } },
      select: { starRating: true },
    }),
  ]);
  const avg = (xs: { starRating: number }[]) =>
    xs.length ? xs.reduce((s, r) => s + r.starRating, 0) / xs.length : null;

  return {
    count: cur.length,
    priorCount: pri.length,
    average: avg(cur),
    priorAverage: avg(pri),
    replied: cur.filter((r) => !!r.ownerReplyComment).length,
    recent: cur.slice(0, 3).map((r) => ({
      reviewer: r.reviewer,
      stars: r.starRating,
      comment: r.comment,
      at: (r.reviewCreateTime ?? new Date()).toISOString(),
      replied: !!r.ownerReplyComment,
    })),
  };
}
