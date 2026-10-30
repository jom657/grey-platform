import prisma from "@/lib/prisma";
import { magnetQuery } from "@/lib/magnet/db";
import { requestHighlightDraft, runHighlightDraft } from "./draft";
import { previousMonth } from "./month";

/**
 * Monthly cron (4th of the month): draft last month's highlights for every
 * active magnet client linked to a project, one client at a time. Months
 * already drafting, ready or approved are left alone.
 */
export async function draftPreviousMonthForAll(
  now: Date = new Date()
): Promise<{ drafted: number; skipped: number; failed: number }> {
  const thisMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const month = previousMonth(thisMonth);

  const projects = await prisma.project.findMany({
    where: { magnetClientId: { not: null } },
    select: { magnetClientId: true },
  });
  const linked = [...new Set(projects.map((p) => p.magnetClientId!))];
  if (linked.length === 0) return { drafted: 0, skipped: 0, failed: 0 };

  const active = await magnetQuery<{ id: number }>(
    `SELECT id FROM clients WHERE id = ANY($1::int[]) AND client_status IS DISTINCT FROM false ORDER BY id`,
    [linked]
  );
  const done = await prisma.monthlyHighlight.findMany({
    where: { month, magnetClientId: { in: active.map((c) => c.id) }, status: { in: ["READY", "APPROVED", "DRAFTING"] } },
    select: { magnetClientId: true },
  });
  const skip = new Set(done.map((d) => d.magnetClientId));

  let drafted = 0;
  let failed = 0;
  for (const { id } of active) {
    if (skip.has(id)) continue;
    try {
      const r = await requestHighlightDraft(id, month, { inline: true });
      if (r.started) {
        await runHighlightDraft(r.id);
        drafted++;
      }
    } catch (e) {
      failed++;
      console.error(`[highlights] client ${id} ${month}:`, e instanceof Error ? e.message : e);
    }
  }
  return { drafted, skipped: skip.size, failed };
}
