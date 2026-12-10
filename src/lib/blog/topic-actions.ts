import { contentFeatureBlock } from "@/lib/blog/content-feature";

/**
 * The Content write side shared by the team and portal actions. `db` is `prisma` or
 * `tenantDb(agencyId)`; both are typed by the few delegate calls used here. Every helper proves
 * the record is visible through `db` first, so another agency's record is "Not found".
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export type BlogDb = {
  clientAccount: { findFirst(args: any): Promise<any> };
  blogTopic: {
    findFirst(args: any): Promise<any>;
    aggregate(args: any): Promise<any>;
    create(args: any): Promise<any>;
    update(args: any): Promise<any>;
    updateMany(args: any): Promise<any>;
    deleteMany(args: any): Promise<any>;
  };
  blogPost: {
    findFirst(args: any): Promise<any>;
    update(args: any): Promise<any>;
    updateMany(args: any): Promise<any>;
  };
  socialPost: { update(args: any): Promise<any> };
  blogKeywordResearch: {
    findFirst(args: any): Promise<any>;
    updateMany(args: any): Promise<any>;
  };
  blogAutomationConfig: {
    findFirst(args: any): Promise<any>;
    create(args: any): Promise<any>;
    update(args: any): Promise<any>;
    updateMany(args: any): Promise<any>;
  };
  $transaction(ops: any[]): Promise<any>;
};
/* eslint-enable @typescript-eslint/no-explicit-any */

export type BlogResult = { ok: true } | { ok: false; error: string };

const NOT_FOUND: BlogResult = { ok: false, error: "Not found" };

// House copy rule: no em/en dashes in anything we publish.
export const cleanCopy = (s: string) => s.replace(/\s*[–—]\s*/g, ", ").trim();

/** Add a queued topic at the end of the client's queue. */
export async function addBlogTopicWith(
  db: BlogDb,
  clientAccountId: string,
  input: { topic: string; keyword?: string; notes?: string },
  userId: string,
): Promise<BlogResult> {
  const visible = await db.clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  if (!visible) return NOT_FOUND;
  const blocked = await contentFeatureBlock(clientAccountId);
  if (blocked) return { ok: false, error: blocked };
  const topic = cleanCopy(input.topic);
  if (!topic) return { ok: false, error: "Enter a topic" };
  const agg = await db.blogTopic.aggregate({ where: { clientAccountId, status: "QUEUED" }, _max: { position: true } });
  await db.blogTopic.create({
    data: {
      clientAccountId,
      topic,
      keyword: input.keyword?.trim() || null,
      notes: input.notes?.trim() || null,
      position: (agg._max.position ?? 0) + 1,
      createdById: userId,
    },
  });
  return { ok: true };
}

/** Swap a queued topic with its neighbour in the queue. */
export async function moveBlogTopicWith(db: BlogDb, topicId: string, direction: "up" | "down"): Promise<BlogResult> {
  const t = await db.blogTopic.findFirst({ where: { id: topicId } });
  if (!t) return NOT_FOUND;
  const neighbor = await db.blogTopic.findFirst({
    where: {
      clientAccountId: t.clientAccountId,
      status: "QUEUED",
      position: direction === "up" ? { lt: t.position } : { gt: t.position },
    },
    orderBy: { position: direction === "up" ? "desc" : "asc" },
  });
  if (!neighbor) return { ok: true };
  await db.$transaction([
    db.blogTopic.update({ where: { id: t.id }, data: { position: neighbor.position } }),
    db.blogTopic.update({ where: { id: neighbor.id }, data: { position: t.position } }),
  ]);
  return { ok: true };
}

/** Remove a topic that hasn't been written yet (queued or parked). Used topics stay. */
export async function deleteBlogTopicWith(db: BlogDb, topicId: string): Promise<BlogResult> {
  const t = await db.blogTopic.findFirst({ where: { id: topicId }, select: { id: true } });
  if (!t) return NOT_FOUND;
  const { count } = await db.blogTopic.deleteMany({ where: { id: topicId, status: { in: ["QUEUED", "PARKED"] } } });
  if (count === 0) return { ok: false, error: "This topic is already being written, so it can't be removed" };
  return { ok: true };
}

/** Park a queued topic, or put a parked one back in the queue. A used topic can't change. */
export async function setBlogTopicParkedWith(db: BlogDb, topicId: string, parked: boolean): Promise<BlogResult> {
  const t = await db.blogTopic.findFirst({ where: { id: topicId }, select: { id: true, status: true } });
  if (!t) return NOT_FOUND;
  if (t.status === "USED") return { ok: false, error: "This topic is already being written, so it can't be moved" };
  const from = parked ? "QUEUED" : "PARKED";
  const r = await db.blogTopic.updateMany({
    where: { id: topicId, status: from },
    data: { status: parked ? "PARKED" : "QUEUED" },
  });
  if (r.count !== 1) return { ok: false, error: "Already handled" };
  return { ok: true };
}
