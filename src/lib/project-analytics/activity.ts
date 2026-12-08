import prisma from "@/lib/prisma";

/**
 * MagnetOS-side facts for the project Analytics summary: the work the team
 * finished in the period, and the client's Google reviews. Read-only.
 */

// `prisma` and the agency's `tenantDb` have delegate types that don't unify, so the db handle is
// typed by hand: only the query shapes used here, with fixed selects (as in projects/structure.ts).
type DateRange = { gte: Date; lt: Date };
type TaskWhere = {
  projectId?: string;
  project?: { clientAccountId: string };
  completedAt: DateRange;
  subproject?: { showOnReport: boolean };
  id?: { notIn: string[] };
};
const TASK_SELECT = { id: true, title: true, completedAt: true, subproject: { select: { name: true } } } as const;
const POST_SELECT = { title: true, wpUrl: true, publishedAt: true } as const;
export const REVIEW_SELECT = { reviewer: true, starRating: true, comment: true, reviewCreateTime: true, ownerReplyComment: true } as const;
export type ReviewRow = { reviewer: string; starRating: number; comment: string | null; reviewCreateTime: Date | null; ownerReplyComment: string | null };

export type ActivityDb = {
  task: {
    findMany(args: { where: TaskWhere; select: typeof TASK_SELECT; orderBy: { completedAt: "desc" }; take: number }): Promise<
      { id: string; title: string; completedAt: Date | null; subproject: { name: string } }[]
    >;
    count(args: { where: TaskWhere }): Promise<number>;
  };
  blogPost: {
    findMany(args: {
      where: { clientAccountId: string; publishedAt: DateRange; wpUrl: { not: null } };
      select: typeof POST_SELECT;
      orderBy: { publishedAt: "desc" };
      take: number;
    }): Promise<{ title: string; wpUrl: string | null; publishedAt: Date | null }[]>;
  };
  photoCandidate: {
    count(args: { where: { clientAccountId: string; publishedAt: DateRange; status: { in: ("PUBLISHED" | "PARTIAL")[] } } }): Promise<number>;
  };
  seoFix: { count(args: { where: { clientAccountId: string; status: "DONE"; doneAt: DateRange } }): Promise<number> };
  gbpReviewRecord: {
    count(args: { where: { clientAccountId: string; postedAt: DateRange } }): Promise<number>;
    findMany(args: { where: { clientAccountId: string; reviewCreateTime?: { lt: Date } }; select: typeof REVIEW_SELECT; orderBy: { reviewCreateTime: "desc" }; take: number }): Promise<ReviewRow[]>;
  };
};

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
  const taskWhere: TaskWhere = {
    projectId,
    completedAt: { gte: start, lt: end },
    ...(opts.reportGroupsOnly ? { subproject: { showOnReport: true } } : {}),
    ...(opts.hidden?.size ? { id: { notIn: [...opts.hidden].filter((k) => k.startsWith("TASK:")).map((k) => k.slice(5)) } } : {}),
  };
  return collectWorkDone(prisma, taskWhere, clientAccountId, start, end, opts.skipTasks === true);
}

/**
 * Work done for a client across all its projects (the /analytics Overview). `db` is `prisma` for
 * the team or the agency's `tenantDb`, so an agency only ever counts its own client's work.
 */
export function clientWorkDone(db: ActivityDb, clientAccountId: string, start: Date, end: Date): Promise<WorkDone> {
  return collectWorkDone(db, { project: { clientAccountId }, completedAt: { gte: start, lt: end } }, clientAccountId, start, end, false);
}

async function collectWorkDone(
  db: ActivityDb,
  taskWhere: TaskWhere,
  clientAccountId: string | null,
  start: Date,
  end: Date,
  skipTasks: boolean,
): Promise<WorkDone> {
  const range = { gte: start, lt: end };
  const [doneTasks, doneCount, blogPosts, photosPublished, seoFixesDone, reviewReplies] = await Promise.all([
    // completedAt is kept by the database: set on entering a done column,
    // cleared on leaving, so a task moved back is simply not counted.
    skipTasks ? Promise.resolve([]) : db.task.findMany({
      where: taskWhere,
      select: TASK_SELECT,
      orderBy: { completedAt: "desc" },
      take: 10,
    }),
    skipTasks ? Promise.resolve(0) : db.task.count({ where: taskWhere }),
    clientAccountId
      ? db.blogPost.findMany({
          where: { clientAccountId, publishedAt: range, wpUrl: { not: null } },
          select: POST_SELECT,
          orderBy: { publishedAt: "desc" },
          take: 10,
        })
      : Promise.resolve([]),
    clientAccountId
      ? db.photoCandidate.count({
          where: { clientAccountId, publishedAt: range, status: { in: ["PUBLISHED", "PARTIAL"] } },
        })
      : Promise.resolve(0),
    clientAccountId
      ? db.seoFix.count({ where: { clientAccountId, status: "DONE", doneAt: range } })
      : Promise.resolve(0),
    clientAccountId
      ? db.gbpReviewRecord.count({ where: { clientAccountId, postedAt: range } })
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

/** The client's Google rating and the reviews still waiting for a reply (the /analytics Overview). */
export type ClientReviews = {
  /** Every stored review (at most the newest 1,000). */
  total: number;
  /** Average stars over those reviews. */
  average: number;
  /** Reviews written in the period, and their average (null with none). */
  inPeriod: number;
  periodAverage: number | null;
  /** Reviews with no owner reply; the newest 5 listed. */
  awaiting: number;
  awaitingRecent: { reviewer: string; stars: number; comment: string | null; at: string }[];
};

const REVIEW_CAP = 1000;

/**
 * Null when no review has been stored for this client. `db`: `prisma` or the agency's `tenantDb`.
 * `until`: only reviews written before it (a past month's report shows the rating as it was then).
 */
export async function clientReviews(db: ActivityDb, clientAccountId: string, period: { start: Date; end: Date }, until?: Date): Promise<ClientReviews | null> {
  const all = await db.gbpReviewRecord.findMany({
    where: until ? { clientAccountId, reviewCreateTime: { lt: until } } : { clientAccountId },
    select: REVIEW_SELECT,
    orderBy: { reviewCreateTime: "desc" },
    take: REVIEW_CAP,
  });
  return summariseReviews(all, period);
}

export function summariseReviews(all: ReviewRow[], period: { start: Date; end: Date }): ClientReviews | null {
  if (all.length === 0) return null;
  const avg = (xs: ReviewRow[]) => xs.reduce((s, r) => s + r.starRating, 0) / xs.length;
  const inPeriod = all.filter((r) => r.reviewCreateTime && r.reviewCreateTime >= period.start && r.reviewCreateTime < period.end);
  const awaiting = all.filter((r) => !r.ownerReplyComment);
  return {
    total: all.length,
    average: avg(all),
    inPeriod: inPeriod.length,
    periodAverage: inPeriod.length ? avg(inPeriod) : null,
    awaiting: awaiting.length,
    awaitingRecent: awaiting.slice(0, 5).map((r) => ({
      reviewer: r.reviewer,
      stars: r.starRating,
      comment: r.comment,
      at: (r.reviewCreateTime ?? new Date()).toISOString(),
    })),
  };
}
