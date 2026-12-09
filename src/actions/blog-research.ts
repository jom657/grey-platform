"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { approveResearch } from "@/lib/blog/research/approve";
import { rejectResearchWith } from "@/lib/blog/research/reject";

const CONTENT_PATH = "/tools/content";
const fail = (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) });

/** Keyword history (and the project tab): research runs, newest first. */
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
      message: `${r.queued + r.parked} ${r.queued + r.parked === 1 ? "idea" : "ideas"} saved`,
    };
  } catch (e) {
    return fail(e);
  }
}

export async function rejectKeywordResearch(id: string, note: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { userId } = await requireAdminOrManager();
  const r = await rejectResearchWith(prisma, id, note, userId);
  if (r.ok) revalidatePath(CONTENT_PATH);
  return r;
}
