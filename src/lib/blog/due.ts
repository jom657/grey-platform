import prisma from "@/lib/prisma";
import { isDue, isManualRequest } from "@/lib/blog/config";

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
  const configs = await prisma.blogAutomationConfig.findMany({
    where: { clientAccountId: { in: clients.map((c) => c.id) } },
    select: { clientAccountId: true, nextDueAt: true, manualRequestedAt: true },
  });
  const byClient = new Map(configs.map((c) => [c.clientAccountId, c]));
  const due = clients.filter((c) => {
    const cfg = byClient.get(c.id);
    return !cfg || isDue(cfg.nextDueAt, now) || isManualRequest(cfg.manualRequestedAt, now);
  });
  return { due, notDue: clients.length - due.length };
}
