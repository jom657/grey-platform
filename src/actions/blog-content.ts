"use server";

// Tools -> Content and the project Content tab (team): start runs and read the list.
import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { blogRunRefusal, readinessOf, retryContentRun, startBlogRun, type ClientReadiness, type StartRunResult } from "@/lib/blog/content-runs";
import { loadContentData } from "@/lib/blog/content-data";
import { chooserRows, type ChooserRow, type ContentData } from "@/lib/blog/content-row";
import type { ResearchRow } from "@/lib/blog/research/score";

const CONTENT_PATH = "/tools/content";
/** Same idea despite case, spacing or punctuation around it ("ac repair," = "AC Repair?"). */
const normalize = (s: string) =>
  s
    .replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, "")
    .replace(/\s+/g, " ")
    .toLowerCase();

/** "Write this post": one click, and this exact idea gets written in the background. */
export async function writeTopicNow(topicId: string): Promise<StartRunResult> {
  const { userId } = await requireAdminOrManager();
  const topic = await prisma.blogTopic.findUnique({ where: { id: topicId }, select: { clientAccountId: true } });
  if (!topic) return { ok: false, code: "GONE", message: "This idea has already been written or removed." };
  const r = await startBlogRun(topic.clientAccountId, { kind: "WRITE_TOPIC", topicId }, userId);
  revalidatePath(CONTENT_PATH);
  return r;
}

/** "New post": a typed topic that matches an unwritten idea uses that idea, never a duplicate. */
export async function startNewPost(
  clientAccountId: string,
  input: { topic?: string; keyword?: string; local?: { area?: string } }
): Promise<StartRunResult> {
  const { userId } = await requireAdminOrManager();
  if (input.local) return startBlogRun(clientAccountId, { kind: "WRITE_LOCAL", area: input.local.area }, userId);

  const typed = input.topic?.trim().replace(/\s+/g, " ") ?? "";
  if (!typed) return startBlogRun(clientAccountId, { kind: "WRITE_NEXT" }, userId);

  // Check first: a queued topic would get written by the next scheduled run, even
  // though this person was told no.
  const refusal = await blogRunRefusal(clientAccountId);
  if (refusal) return refusal;

  const unwritten = await prisma.blogTopic.findMany({
    where: { clientAccountId, status: { in: ["QUEUED", "PARKED"] } },
    select: { id: true, topic: true, keyword: true },
  });
  const wanted = normalize(typed);
  const existing = unwritten.find((t) => normalize(t.topic) === wanted || (t.keyword != null && normalize(t.keyword) === wanted))?.id;
  let topicId = existing;
  if (!topicId) {
    const agg = await prisma.blogTopic.aggregate({ where: { clientAccountId, status: "QUEUED" }, _min: { position: true } });
    const created = await prisma.blogTopic.create({
      data: {
        clientAccountId,
        topic: typed,
        keyword: input.keyword?.trim() || null,
        position: (agg._min.position ?? 1) - 1,
        createdById: userId,
      },
      select: { id: true },
    });
    topicId = created.id;
  }
  const r = await startBlogRun(clientAccountId, { kind: "WRITE_TOPIC", topicId }, userId);
  // Lost a race after the check above: don't leave the topic for the schedule to write.
  if (!r.ok && !existing) await prisma.blogTopic.deleteMany({ where: { id: topicId, status: "QUEUED" } });
  revalidatePath(CONTENT_PATH);
  return r;
}

export async function findNewIdeas(clientAccountId: string, focus?: string): Promise<StartRunResult> {
  const { userId } = await requireAdminOrManager();
  return startBlogRun(clientAccountId, { kind: "RESEARCH", focus }, userId);
}

export async function retryRun(runId: string): Promise<StartRunResult> {
  const { userId } = await requireAdminOrManager();
  return retryContentRun(runId, userId);
}

export async function dismissRun(runId: string): Promise<{ ok: boolean }> {
  await requireAdminOrManager();
  const r = await prisma.blogContentRun.updateMany({ where: { id: runId, status: "FAILED" }, data: { dismissedAt: new Date() } });
  return { ok: r.count === 1 };
}

export async function getContentData(clientAccountId?: string): Promise<ContentData> {
  await requireAdminOrManager();
  return loadContentData(clientAccountId);
}

/** Finish setup: what this client still needs before a post can be written. */
export async function getClientReadiness(clientAccountId: string): Promise<(ClientReadiness & { canOpenClients: boolean }) | null> {
  const { role } = await requireAdminOrManager();
  const c = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { aiContext: true, website: true, brain: true, status: true },
  });
  // Members write posts but /analytics/clients sends them away, so they get no link to it.
  return c ? { ...readinessOf(c), canOpenClients: role === "ADMIN" || role === "MANAGER" } : null;
}

/** Choose ideas: only a list that's still waiting. `research` holds the scores for Show details. */
export async function getChooser(researchId: string): Promise<{ id: string; clientName: string; rows: ChooserRow[]; research: ResearchRow[] } | null> {
  await requireAdminOrManager();
  const list = await prisma.blogKeywordResearch.findUnique({
    where: { id: researchId },
    select: { id: true, status: true, rows: true, clientAccount: { select: { businessName: true } } },
  });
  if (!list || list.status !== "PENDING_APPROVAL") return null;
  const research = list.rows as ResearchRow[];
  return { id: list.id, clientName: list.clientAccount.businessName, rows: chooserRows(research), research };
}
