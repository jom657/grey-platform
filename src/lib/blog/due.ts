import prisma from "@/lib/prisma";
import { isDue, isManualRequest } from "@/lib/blog/config";
import { expireStaleContentRuns } from "@/lib/blog/content-runs";

/**
 * The scheduled Blog & Social fan-out starts a sidecar run only for clients that
 * are due (same rule as blog_run_context): no config yet, nextDueAt passed, or a
 * live manual request. Twice weekly runs the cron Mon + Thu, so without this
 * every weekly / monthly client would burn a run just to answer NOT_DUE.
 */
export async function filterDueBlogClients<T extends { id: string }>(
  clients: T[],
  now: Date
): Promise<{ due: T[]; notDue: number }> {
  if (clients.length === 0) return { due: [], notDue: 0 };
  // A server restart can leave a run marked RUNNING; it must not skip this client forever.
  await expireStaleContentRuns(now);
  const [configs, running] = await Promise.all([
    prisma.blogAutomationConfig.findMany({
      where: { clientAccountId: { in: clients.map((c) => c.id) } },
      select: { clientAccountId: true, nextDueAt: true, manualRequestedAt: true },
    }),
    // A run started from the Content page is already writing for this client.
    prisma.blogContentRun.findMany({
      where: { clientAccountId: { in: clients.map((c) => c.id) }, status: "RUNNING" },
      select: { clientAccountId: true },
    }),
  ]);
  const busy = new Set(running.map((r) => r.clientAccountId));
  const byClient = new Map(configs.map((c) => [c.clientAccountId, c]));
  const due = clients.filter((c) => {
    if (busy.has(c.id)) return false;
    const cfg = byClient.get(c.id);
    return !cfg || isDue(cfg.nextDueAt, now) || isManualRequest(cfg.manualRequestedAt, now);
  });
  return { due, notDue: clients.length - due.length };
}
