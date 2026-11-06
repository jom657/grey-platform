// Everything the Content list needs for one client or all of them. Team only: the
// callers check the role.
import prisma from "@/lib/prisma";
import { getAgencyScope, scopedClientIds, viaClientScope } from "@/lib/agencies/scope";
import { busyBlogClientIds, expireStaleContentRuns, readinessOf, type ClientReadiness } from "@/lib/blog/content-runs";
import { loadTrackerRows } from "@/lib/blog/tracker-load";
import type { ContentData } from "@/lib/blog/content-row";
import type { ResearchRow } from "@/lib/blog/research/score";

export async function loadContentData(clientAccountId?: string): Promise<ContentData> {
  await expireStaleContentRuns();
  const agencyScope = clientAccountId ? null : await getAgencyScope();
  const scope = clientAccountId ? { clientAccountId } : viaClientScope(agencyScope);
  const inAgency = await scopedClientIds(agencyScope);
  const [allRows, runs, lists, rejected, busy] = await Promise.all([
    loadTrackerRows(clientAccountId),
    prisma.blogContentRun.findMany({
      where: { ...scope, OR: [{ status: "RUNNING" }, { status: "FAILED", dismissedAt: null }] },
      orderBy: { startedAt: "desc" },
      select: {
        id: true,
        clientAccountId: true,
        kind: true,
        topicId: true,
        label: true,
        status: true,
        message: true,
        clientAccount: { select: { businessName: true } },
      },
    }),
    prisma.blogKeywordResearch.findMany({
      where: { ...scope, status: "PENDING_APPROVAL" },
      orderBy: { createdAt: "desc" },
      select: { id: true, clientAccountId: true, rows: true, clientAccount: { select: { businessName: true } } },
    }),
    prisma.blogPost.findMany({
      where: { status: "REJECTED", ...scope },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { id: true, clientAccountId: true, title: true, note: true, createdAt: true, clientAccount: { select: { businessName: true } } },
    }),
    busyBlogClientIds(),
  ]);

  const rows = inAgency ? allRows.filter((r) => inAgency.has(r.clientAccountId)) : allRows;
  const ids = [...new Set(rows.map((r) => r.clientAccountId))];
  const clients = ids.length
    ? await prisma.clientAccount.findMany({
        where: { id: { in: ids } },
        select: { id: true, aiContext: true, website: true, brain: true, status: true },
      })
    : [];
  const readiness: Record<string, ClientReadiness> = {};
  for (const c of clients) readiness[c.id] = readinessOf(c);

  return {
    rows,
    runs: runs.map(({ clientAccount, status, ...r }) => ({ ...r, status: status as "RUNNING" | "FAILED", clientName: clientAccount.businessName })),
    keywordLists: lists.map((l) => ({
      id: l.id,
      clientAccountId: l.clientAccountId,
      clientName: l.clientAccount.businessName,
      ideas: (l.rows as ResearchRow[]).filter((r) => r.tier !== "SKIP" || r.skipped).length,
    })),
    rejected: rejected.map(({ clientAccount, ...p }) => ({ ...p, clientName: clientAccount.businessName })),
    readiness,
    busyClientIds: busy,
  };
}
