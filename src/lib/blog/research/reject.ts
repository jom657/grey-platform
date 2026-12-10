import type { BlogDb, BlogResult } from "@/lib/blog/topic-actions";

/** Reject a keyword list that is still waiting for approval. */
export async function rejectResearchWith(db: BlogDb, researchId: string, note: string, userId: string): Promise<BlogResult> {
  const visible = await db.blogKeywordResearch.findFirst({ where: { id: researchId }, select: { id: true } });
  if (!visible) return { ok: false, error: "Not found" };
  const r = await db.blogKeywordResearch.updateMany({
    where: { id: researchId, status: "PENDING_APPROVAL" },
    data: { status: "REJECTED", rejectNote: note.trim() || null, decidedById: userId, decidedAt: new Date() },
  });
  if (r.count !== 1) return { ok: false, error: "This keyword list was already approved or rejected" };
  return { ok: true };
}
