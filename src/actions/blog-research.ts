"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { getOrCreateBlogConfig } from "@/lib/blog/config";
import { runBlogSkillFor, sidecarMessage } from "@/lib/blog/run";
import { approveResearch } from "@/lib/blog/research/approve";

const CONTENT_PATH = "/tools/content";
const fail = (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) });

/** Tools → Content → Keywords: research runs, newest first. */
export async function listKeywordResearch(clientAccountId?: string) {
  await requireAdminOrManager();
  return prisma.blogKeywordResearch.findMany({
    where: clientAccountId ? { clientAccountId } : {},
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      clientAccountId: true,
      status: true,
      seedTopic: true,
      location: true,
      rows: true,
      summary: true,
      notes: true,
      rejectNote: true,
      steps: true,
      decidedAt: true,
      createdAt: true,
      clientAccount: { select: { businessName: true } },
    },
  });
}

/** Tools → Content "Research keywords": one research run for one client now (2-5 min). */
export async function runKeywordResearchNow(
  clientAccountId: string,
  seedTopic?: string
): Promise<{ ok: boolean; message: string; researchId?: string }> {
  await requireAdminOrManager();
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { businessName: true, aiContext: true, status: true, website: true },
  });
  if (!client) return { ok: false, message: "Client not found" };
  if (client.status !== "ACTIVE") return { ok: false, message: "This client is cancelled" };
  if (!client.aiContext?.trim()) return { ok: false, message: "This client has no AI Context to research from" };
  if (!client.website?.trim()) return { ok: false, message: "Add the client's website on the Clients page first" };
  const pending = await prisma.blogKeywordResearch.findFirst({
    where: { clientAccountId, status: "PENDING_APPROVAL" },
    select: { id: true },
  });
  if (pending) return { ok: false, message: "A keyword list is already waiting for approval for this client" };

  const config = await getOrCreateBlogConfig(clientAccountId);
  await prisma.blogAutomationConfig.update({
    where: { id: config.id },
    data: { manualRequestedAt: new Date(), manualMode: "RESEARCH", manualSeedTopic: seedTopic?.trim() || null },
  });
  try {
    const r = await runBlogSkillFor(clientAccountId, client.businessName);
    revalidatePath(CONTENT_PATH);
    const created = await prisma.blogKeywordResearch.findFirst({
      where: { clientAccountId, createdAt: { gte: r.startedAt } },
      select: { id: true },
    });
    if (created) return { ok: true, message: "Keyword list ready for approval", researchId: created.id };
    return { ok: false, message: sidecarMessage(r.summary, "No keyword list was saved.") };
  } finally {
    await prisma.blogAutomationConfig.update({
      where: { id: config.id },
      data: { manualRequestedAt: null, manualMode: null, manualSeedTopic: null },
    });
  }
}

export async function approveKeywordResearch(
  id: string,
  keywords: string[]
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const { userId } = await requireAdminOrManager();
  try {
    const r = await approveResearch(id, keywords, userId);
    revalidatePath(CONTENT_PATH);
    return {
      ok: true,
      message: `${r.queued} queued for writing, ${r.parked} parked (Tier 2). Task: ${r.steps.task}.`,
    };
  } catch (e) {
    return fail(e);
  }
}

export async function rejectKeywordResearch(id: string, note: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { userId } = await requireAdminOrManager();
  const r = await prisma.blogKeywordResearch.updateMany({
    where: { id, status: "PENDING_APPROVAL" },
    data: { status: "REJECTED", rejectNote: note.trim() || null, decidedById: userId, decidedAt: new Date() },
  });
  if (r.count !== 1) return { ok: false, error: "This keyword list was already approved or rejected" };
  revalidatePath(CONTENT_PATH);
  return { ok: true };
}
