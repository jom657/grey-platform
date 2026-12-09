// Runs started from Tools -> Content (write an idea, new post, find ideas). The
// click returns at once and the run carries on in the background; BlogContentRun
// is what the list shows meanwhile. Same manual-flag path as the old Create post,
// so these runs only ever produce drafts. Spec:
// docs/superpowers/specs/2026-11-05-content-simple-workflow-design.md
import { clientHasFeature } from "@/lib/agencies/features";
import type { BlogContentRunKind, BlogTopicStatus } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getOrCreateBlogConfig } from "@/lib/blog/config";
import { runBlogSkillFor } from "@/lib/blog/run";
import { BLOG_AUTOMATION_KEY } from "@/lib/blog/constants";
import { activeRunsByClient } from "@/lib/automations/run-client";
import { readServiceList } from "@/lib/clients/service-list";
import { toolPageHref } from "@/lib/tool-pages/types";

/** Protects the Max subscription: runs at once across all clients. */
export const MAX_ACTIVE_CONTENT_RUNS = 3;
export const CONTENT_RUN_STALE_MS = 20 * 60 * 1000;

export type StartRunInput =
  | { kind: "WRITE_TOPIC"; topicId: string }
  | { kind: "WRITE_NEXT" }
  | { kind: "WRITE_LOCAL"; area?: string }
  | { kind: "RESEARCH"; focus?: string };

export type StartRunResult =
  | { ok: true; runId: string }
  | {
      ok: false;
      code: "SETUP" | "BUSY" | "LIMIT" | "NEEDS_IDEAS" | "LIST_WAITING" | "GONE" | "FAILED";
      message: string;
      /** LIST_WAITING: the list to choose from. */
      researchId?: string;
    };

export type ClientReadiness = { missing: ("AI_CONTEXT" | "WEBSITE" | "SERVICES")[]; cancelled: boolean };

export function readinessOf(c: { aiContext: string | null; website: string | null; brain: unknown; status: string }): ClientReadiness {
  const missing: ClientReadiness["missing"] = [];
  if (!c.aiContext?.trim()) missing.push("AI_CONTEXT");
  if (!c.website?.trim()) missing.push("WEBSITE");
  if (readServiceList(c).length === 0) missing.push("SERVICES");
  return { missing, cancelled: c.status !== "ACTIVE" };
}

const BUSY_MESSAGE = "A post is already being written for this client.";
const refuse = (code: Extract<StartRunResult, { ok: false }>["code"], message: string): Extract<StartRunResult, { ok: false }> => ({ ok: false, code, message });
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const CLEARED_FLAGS = { manualRequestedAt: null, manualMode: null, manualSeedTopic: null, manualTopicId: null };
const clearFlags = (clientAccountId: string) =>
  prisma.blogAutomationConfig.updateMany({ where: { clientAccountId }, data: CLEARED_FLAGS });

/** What a run's failure says on its row. The agent's own text goes to the logs. */
export function plainRunFailure(kind: BlogContentRunKind, raw: string): string {
  if (/no longer waiting to be written/i.test(raw)) return "The idea you chose is no longer waiting to be written";
  if (/fetch failed|ECONNREFUSED|sidecar/i.test(raw)) return "The writing service isn't responding. Try again in a few minutes";
  if (/No local area/i.test(raw)) return "No area has local facts yet. Pick one in New post";
  if (/No services/i.test(raw)) return "Add this client's services first";
  return kind === "RESEARCH" ? "No ideas were saved. Try again" : "No draft was saved. Try again";
}

/** A failed run puts a harder idea back where it was, unless it has moved on since. */
const restoreTopic = async (run: { topicId: string | null; previousTopicStatus: BlogTopicStatus | null }) => {
  if (run.topicId && run.previousTopicStatus === "PARKED")
    await prisma.blogTopic.updateMany({ where: { id: run.topicId, status: "QUEUED" }, data: { status: "PARKED" } });
};

/**
 * An agency starter's link opens their own portal Content page; a team starter's link opens the
 * client's agency's portal through `toolPageHref` (which sets the team's switcher first).
 */
async function notifyLink(userId: string, agencyId: string | null): Promise<string> {
  const starter = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  return starter?.role === "AGENCY" ? "/portal/tools/content" : toolPageHref(agencyId, "content");
}

async function notifyStarter(run: { startedById: string; kind: BlogContentRunKind; label: string }, ok: boolean, agencyId: string | null) {
  const title = !ok ? "A blog run didn't finish" : run.kind === "RESEARCH" ? "New blog ideas are ready" : "Your blog draft is ready";
  const message = !ok
    ? `"${run.label}" didn't finish. You can try again from the Content page.`
    : run.kind === "RESEARCH"
      ? "Choose which ideas to keep on the Content page."
      : `"${run.label}" is ready for you to read.`;
  try {
    await prisma.notification.create({
      data: { userId: run.startedById, type: "PROJECT_UPDATED", title, message, linkUrl: await notifyLink(run.startedById, agencyId) },
    });
  } catch (e) {
    console.error("[blog] content run notification failed:", e);
  }
}

type StartedRun = {
  id: string;
  clientAccountId: string;
  kind: BlogContentRunKind;
  topicId: string | null;
  previousTopicStatus: BlogTopicStatus | null;
  label: string;
  startedById: string;
};

/** Runs the skill, then records what came of it. Never throws: nothing awaits it. */
async function finish(run: StartedRun, clientName: string, agencyId: string | null): Promise<void> {
  let outcome: { ok: true; blogPostId?: string; researchId?: string; label?: string } | { ok: false; message: string };
  try {
    const r = await runBlogSkillFor(run.clientAccountId, clientName);
    if (run.kind === "RESEARCH") {
      const list = await prisma.blogKeywordResearch.findFirst({
        where: { clientAccountId: run.clientAccountId, createdAt: { gte: r.startedAt } },
        select: { id: true },
      });
      if (!list) console.error("[blog] content run stored no list:", run.id, r.summary);
      outcome = list ? { ok: true, researchId: list.id } : { ok: false, message: plainRunFailure(run.kind, r.summary) };
    } else {
      // Success = a draft was actually stored: a run can "complete" while the agent
      // explains it couldn't do the job.
      const post = await prisma.blogPost.findFirst({
        where: { clientAccountId: run.clientAccountId, manual: true, createdAt: { gte: r.startedAt } },
        orderBy: { createdAt: "desc" },
        select: { id: true, title: true },
      });
      if (!post) console.error("[blog] content run stored no draft:", run.id, r.summary);
      outcome = post
        ? { ok: true, blogPostId: post.id, label: post.title }
        : { ok: false, message: plainRunFailure(run.kind, r.summary) };
    }
  } catch (e) {
    console.error("[blog] content run threw:", run.id, e);
    outcome = { ok: false, message: plainRunFailure(run.kind, errorText(e)) };
  }
  try {
    const claimed = await prisma.blogContentRun.updateMany({
      where: { id: run.id, status: "RUNNING" },
      data: outcome.ok
        ? { status: "DONE", finishedAt: new Date(), blogPostId: outcome.blogPostId ?? null, researchId: outcome.researchId ?? null }
        : { status: "FAILED", finishedAt: new Date(), message: outcome.message },
    });
    // Already expired as stale: the flags may belong to a newer run by now.
    if (claimed.count !== 1) return;
    await clearFlags(run.clientAccountId);
    if (!outcome.ok) await restoreTopic(run);
    await notifyStarter({ ...run, label: (outcome.ok && outcome.label) || run.label }, outcome.ok, agencyId);
  } catch (e) {
    console.error("[blog] content run finish failed:", run.id, e);
  }
}

/**
 * Runs past the limit failed: a server restart must not lock a client forever. The
 * manual flags stay (they expire on their own within the hour, and the next start
 * replaces them): the old agent may still be working, and clearing them would turn
 * its submit into a scheduled one that could auto-publish.
 */
export async function expireStaleContentRuns(now: Date = new Date()): Promise<void> {
  const stale = await prisma.blogContentRun.findMany({
    where: { status: "RUNNING", startedAt: { lt: new Date(now.getTime() - CONTENT_RUN_STALE_MS) } },
    select: { id: true, clientAccountId: true, topicId: true, previousTopicStatus: true },
  });
  for (const run of stale) {
    const claimed = await prisma.blogContentRun.updateMany({
      where: { id: run.id, status: "RUNNING" },
      data: { status: "FAILED", finishedAt: now, message: "This took too long. Try again" },
    });
    if (claimed.count !== 1) continue;
    await restoreTopic(run);
  }
}

/** Clients the Blog automation is writing for right now (scheduled or from this page). */
export async function busyBlogClientIds(): Promise<string[]> {
  const automation = await prisma.automation.findUnique({ where: { key: BLOG_AUTOMATION_KEY }, select: { id: true } });
  return automation ? [...(await activeRunsByClient(automation.id)).keys()] : [];
}

const setupMessage = (r: ClientReadiness) =>
  r.cancelled
    ? "This client is cancelled."
    : `Finish this client's setup first: ${r.missing
        .map((m) => (m === "AI_CONTEXT" ? "AI Context" : m === "WEBSITE" ? "website" : "services"))
        .join(", ")}.`;

/** Why a run can't start for this client right now, or null when it can. */
export async function blogRunRefusal(clientAccountId: string): Promise<Extract<StartRunResult, { ok: false }> | null> {
  await expireStaleContentRuns();
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { aiContext: true, website: true, brain: true, status: true },
  });
  if (!client) return refuse("GONE", "Client not found");
  if (!(await clientHasFeature(clientAccountId, "tool:content"))) {
    return refuse("SETUP", "Content isn't turned on for this client's agency.");
  }
  const readiness = readinessOf(client);
  if (readiness.cancelled || readiness.missing.length) return refuse("SETUP", setupMessage(readiness));
  if ((await busyBlogClientIds()).includes(clientAccountId)) return refuse("BUSY", BUSY_MESSAGE);
  if ((await prisma.blogContentRun.count({ where: { status: "RUNNING" } })) >= MAX_ACTIVE_CONTENT_RUNS)
    return refuse("LIMIT", `${MAX_ACTIVE_CONTENT_RUNS} posts are being written. Try again when one finishes.`);
  return null;
}

const waitingListFor = (clientAccountId: string) =>
  prisma.blogKeywordResearch.findFirst({
    where: { clientAccountId, status: "PENDING_APPROVAL" },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });

/**
 * Why "write the next post" can't start: the client approves ideas first and none is queued. Run now
 * calls it before taking the agency's run for the day, so this refusal doesn't use it up.
 */
export async function writeNextRefusal(
  clientAccountId: string,
  config?: { approveTopicsFirst: boolean },
): Promise<Extract<StartRunResult, { ok: false }> | null> {
  const c = config ?? (await getOrCreateBlogConfig(clientAccountId));
  if (!c.approveTopicsFirst) return null;
  if ((await prisma.blogTopic.count({ where: { clientAccountId, status: "QUEUED" } })) > 0) return null;
  const list = await waitingListFor(clientAccountId);
  return list
    ? { ...refuse("LIST_WAITING", "New ideas are waiting. Choose which ones to keep, then write one."), researchId: list.id }
    : refuse("NEEDS_IDEAS", "This client chooses ideas before writing, and none are saved yet. Find new ideas first, or type what the post should be about.");
}

export async function startBlogRun(clientAccountId: string, input: StartRunInput, userId: string): Promise<StartRunResult> {
  const refusal = await blogRunRefusal(clientAccountId);
  if (refusal) return refusal;
  const client = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { businessName: true, agencyId: true } });
  if (!client) return refuse("GONE", "Client not found");

  let label: string;
  let topicId: string | null = null;
  let previousTopicStatus: BlogTopicStatus | null = null;
  let seed: string | null = null;
  const config = await getOrCreateBlogConfig(clientAccountId);
  const waitingList = () => waitingListFor(clientAccountId);

  if (input.kind === "WRITE_TOPIC") {
    const topic = await prisma.blogTopic.findFirst({
      where: { id: input.topicId, clientAccountId },
      select: { id: true, topic: true, status: true },
    });
    if (!topic || topic.status === "USED") return refuse("GONE", "This idea has already been written or removed.");
    topicId = topic.id;
    previousTopicStatus = topic.status;
    label = topic.topic;
  } else if (input.kind === "WRITE_NEXT") {
    const waiting = await writeNextRefusal(clientAccountId, config);
    if (waiting) return waiting;
    label = "New post";
  } else if (input.kind === "WRITE_LOCAL") {
    seed = input.area?.trim() || null;
    label = seed ? `Local post: ${seed}` : "Local post";
  } else {
    const list = await waitingList();
    if (list) return { ...refuse("LIST_WAITING", "New ideas are already waiting for this client. Choose from those first."), researchId: list.id };
    seed = input.focus?.trim() || null;
    label = "New ideas";
  }

  let run: StartedRun;
  try {
    run = await prisma.blogContentRun.create({
      data: { clientAccountId, kind: input.kind, topicId, previousTopicStatus, seed, label, startedById: userId },
    });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return refuse("BUSY", BUSY_MESSAGE);
    throw e;
  }

  try {
    if (previousTopicStatus === "PARKED") await prisma.blogTopic.update({ where: { id: topicId! }, data: { status: "QUEUED" } });
    const manualRequestedAt = new Date();
    await prisma.blogAutomationConfig.updateMany({
      where: { clientAccountId },
      data:
        input.kind === "WRITE_TOPIC"
          ? { manualRequestedAt, manualMode: "WRITE", manualTopicId: topicId, manualSeedTopic: null }
          : input.kind === "WRITE_NEXT"
            ? { manualRequestedAt, manualMode: "WRITE", manualTopicId: null, manualSeedTopic: null }
            : input.kind === "WRITE_LOCAL"
              ? { manualRequestedAt, manualMode: "LOCAL", manualTopicId: null, manualSeedTopic: seed }
              : { manualRequestedAt, manualMode: "RESEARCH", manualTopicId: null, manualSeedTopic: seed },
    });
  } catch (e) {
    const message = errorText(e);
    await prisma.blogContentRun.updateMany({ where: { id: run.id, status: "RUNNING" }, data: { status: "FAILED", finishedAt: new Date(), message } });
    await restoreTopic(run);
    return refuse("FAILED", message);
  }

  void finish(run, client.businessName, client.agencyId ?? null);
  return { ok: true, runId: run.id };
}

/** Try again: the same kind, topic and seed. The failed row stays until this one starts. */
export async function retryContentRun(runId: string, userId: string): Promise<StartRunResult> {
  const old = await prisma.blogContentRun.findUnique({ where: { id: runId } });
  if (!old || old.status !== "FAILED") return refuse("GONE", "This run can't be tried again.");
  const input: StartRunInput =
    old.kind === "WRITE_TOPIC"
      ? { kind: "WRITE_TOPIC", topicId: old.topicId ?? "" }
      : old.kind === "WRITE_LOCAL"
        ? { kind: "WRITE_LOCAL", area: old.seed ?? undefined }
        : old.kind === "RESEARCH"
          ? { kind: "RESEARCH", focus: old.seed ?? undefined }
          : { kind: "WRITE_NEXT" };
  const r = await startBlogRun(old.clientAccountId, input, userId);
  if (r.ok) await prisma.blogContentRun.update({ where: { id: runId }, data: { dismissedAt: new Date() } });
  return r;
}
