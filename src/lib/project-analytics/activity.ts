import prisma from "@/lib/prisma";

/**
 * MagnetOS-side facts for the project Analytics summary: the work the team
 * finished in the period, and the client's Google reviews. Read-only.
 */

export type WorkDone = {
  /** Newest first, at most 10. */
  tasks: { id: string; title: string; board: string; at: string }[];
  /** Every task completed in the period (and still completed). */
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

export async function workDone(
  projectId: string,
  clientAccountId: string | null,
  start: Date,
  end: Date,
  // Portal reports: only sub-projects with the report switch on, and not the tasks the agency hid ("TASK:<id>").
  opts: { reportGroupsOnly?: boolean; hidden?: Set<string>; skipTasks?: boolean } = {},
): Promise<WorkDone> {
  const range = { gte: start, lt: end };
  const taskWhere = {
    projectId,
    completedAt: range,
    ...(opts.reportGroupsOnly ? { subproject: { showOnReport: true } } : {}),
    ...(opts.hidden?.size ? { id: { notIn: [...opts.hidden].filter((k) => k.startsWith("TASK:")).map((k) => k.slice(5)) } } : {}),
  };
  const [doneTasks, doneCount, blogPosts, photosPublished, seoFixesDone, reviewReplies] = await Promise.all([
    // completedAt is kept by the database: set on entering a done column,
    // cleared on leaving, so a task moved back is simply not counted.
    opts.skipTasks ? Promise.resolve([]) : prisma.task.findMany({
      where: taskWhere,
      select: { id: true, title: true, completedAt: true, subproject: { select: { name: true } } },
      orderBy: { completedAt: "desc" },
      take: 10,
    }),
    opts.skipTasks ? Promise.resolve(0) : prisma.task.count({ where: taskWhere }),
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

  return {
    tasks: doneTasks.map((t) => ({
      id: t.id,
      title: t.title,
      board: t.subproject.name,
      at: (t.completedAt ?? new Date()).toISOString(),
    })),
    taskCount: doneCount,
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
