"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { getBlogWpCreds } from "@/lib/blog/config";
import { publishBlogTargets } from "@/lib/blog/publish";
import { driveDeliveryOn } from "@/lib/blog/drive-delivery";
import { approveResearch } from "@/lib/blog/research/approve";
import { notifyTeamOfClientDecision } from "@/lib/blog/notify";
import { contentFeatureBlock } from "@/lib/blog/content-feature";

// Project → Content tab, CLIENT users: approve keyword lists and shared drafts, or
// post a shared draft now. Clients can never run the agent or change settings.

type Result = { ok: true; message?: string } | { ok: false; error: string };

/** The caller must be a CLIENT user linked to this project, whose client isn't cancelled. */
async function requireProjectClient(projectId: string) {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  const project = await prisma.project.findFirst({
    where: { id: projectId, clientUsers: { some: { id: session.user.id } } },
    select: { id: true, clientAccountId: true, clientAccount: { select: { businessName: true, status: true } } },
  });
  if (!project?.clientAccountId || !project.clientAccount) throw new Error("Forbidden");
  if (project.clientAccount.status === "ARCHIVED") throw new Error("Account paused");
  return {
    userId: session.user.id,
    projectId: project.id,
    clientAccountId: project.clientAccountId,
    clientName: project.clientAccount.businessName,
  };
}

const fail = (e: unknown): Result => ({ ok: false, error: e instanceof Error ? e.message : String(e) });
const tabPath = (projectId: string) => `/projects/${projectId}`;

/** Approve / Post now / Request changes on a draft the team shared. */
export async function clientDecideBlogPost(
  projectId: string,
  postId: string,
  decision: "APPROVE" | "POST_NOW" | "CHANGES",
  note?: string
): Promise<Result> {
  try {
    const c = await requireProjectClient(projectId);
    const post = await prisma.blogPost.findFirst({
      where: { id: postId, clientAccountId: c.clientAccountId },
      select: { id: true, title: true, status: true },
    });
    if (!post) return { ok: false, error: "Post not found" };
    const decided = { clientDecisionAt: new Date(), clientDecidedById: c.userId };

    if (decision === "CHANGES") {
      const text = (note ?? "").trim();
      if (!text) return { ok: false, error: "Tell us what to change" };
      const r = await prisma.blogPost.updateMany({
        where: { id: post.id, status: { in: ["CLIENT_REVIEW", "APPROVED"] } },
        data: { status: "CHANGES_REQUESTED", clientDecision: "CHANGES_REQUESTED", clientFeedback: text.slice(0, 4000), ...decided },
      });
      if (r.count !== 1) return { ok: false, error: "This post isn't waiting for your review anymore" };
      await notifyTeamOfClientDecision({ ...c, decision: "CHANGES_REQUESTED", subject: post.title, note: text });
      revalidatePath(tabPath(projectId));
      return { ok: true, message: "Thanks, we'll make the changes and share it again." };
    }

    if (decision === "APPROVE") {
      const r = await prisma.blogPost.updateMany({
        where: { id: post.id, status: "CLIENT_REVIEW" },
        data: { status: "APPROVED", clientDecision: "APPROVED", ...decided },
      });
      if (r.count !== 1) return { ok: false, error: "This post isn't waiting for your approval anymore" };
      await notifyTeamOfClientDecision({ ...c, decision: "APPROVED", subject: post.title });
      revalidatePath(tabPath(projectId));
      return { ok: true, message: "Approved. We'll publish it on your website." };
    }

    // POST_NOW: publish to the client's own WordPress right away.
    if (post.status !== "CLIENT_REVIEW" && post.status !== "APPROVED")
      return { ok: false, error: "This post isn't waiting for your approval anymore" };
    const block = await contentFeatureBlock(c.clientAccountId);
    if (block) return { ok: false, error: "Posting isn't available right now. Contact your agency." };
    const config = await prisma.blogAutomationConfig.findUnique({
      where: { clientAccountId: c.clientAccountId },
      select: { wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true, deliverToDrive: true },
    });
    if (!config || !getBlogWpCreds(config))
      return { ok: false, error: "Posting to your website isn't set up yet. Approve it instead and we'll publish it." };
    await prisma.blogPost.update({ where: { id: post.id }, data: { clientDecision: "POSTED", ...decided } });
    const res = await publishBlogTargets(post.id, { wordpress: true, channels: [], drive: driveDeliveryOn(config, true) }, { userId: c.userId });
    if (!res.ok) return { ok: false, error: res.error };
    const live = await prisma.blogPost.findUnique({ where: { id: post.id }, select: { wpUrl: true, error: true } });
    if (!live?.wpUrl) return { ok: false, error: `Couldn't post it: ${live?.error ?? "unknown error"}. Our team has been notified.` };
    await notifyTeamOfClientDecision({ ...c, decision: "POSTED", subject: post.title, note: live.wpUrl });
    revalidatePath(tabPath(projectId));
    return { ok: true, message: "Posted to your website." };
  } catch (e) {
    return fail(e);
  }
}

/** Approve the checked keywords of a list waiting for approval (Tier 1 → writing queue, Tier 2 → parked). */
export async function clientApproveKeywords(projectId: string, researchId: string, keywords: string[]): Promise<Result> {
  try {
    const c = await requireProjectClient(projectId);
    const research = await prisma.blogKeywordResearch.findFirst({
      where: { id: researchId, clientAccountId: c.clientAccountId },
      select: { id: true },
    });
    if (!research) return { ok: false, error: "Keyword list not found" };
    const r = await approveResearch(research.id, keywords, c.userId);
    await notifyTeamOfClientDecision({
      ...c,
      decision: "KEYWORDS_APPROVED",
      subject: `${r.queued + r.parked} keyword${r.queued + r.parked === 1 ? "" : "s"}`,
    });
    revalidatePath(tabPath(projectId));
    return { ok: true, message: "Thanks. These topics are now in your blog plan." };
  } catch (e) {
    return fail(e);
  }
}

export async function clientRejectKeywords(projectId: string, researchId: string, note: string): Promise<Result> {
  try {
    const c = await requireProjectClient(projectId);
    const r = await prisma.blogKeywordResearch.updateMany({
      where: { id: researchId, clientAccountId: c.clientAccountId, status: "PENDING_APPROVAL" },
      data: { status: "REJECTED", rejectNote: note.trim() || null, decidedById: c.userId, decidedAt: new Date() },
    });
    if (r.count !== 1) return { ok: false, error: "This keyword list was already approved or rejected" };
    await notifyTeamOfClientDecision({ ...c, decision: "KEYWORDS_REJECTED", subject: "the keyword list", note });
    revalidatePath(tabPath(projectId));
    return { ok: true, message: "Got it. We'll research new topics with your note in mind." };
  } catch (e) {
    return fail(e);
  }
}
