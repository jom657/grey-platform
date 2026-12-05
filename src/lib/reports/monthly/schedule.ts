import { prisma } from "@/lib/prisma";
import { createLimiter } from "@/lib/platform/limit";
import { lastMonths } from "@/lib/reports/months";
import { draftMonthlyReport } from "@/lib/reports/monthly/draft";

/** UTC. A report day past the month's end counts on the month's last day. */
export function isReportDay(reportDay: number | null, today: Date): boolean {
  if (reportDay == null) return false;
  const last = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)).getUTCDate();
  return Math.min(reportDay, last) === today.getUTCDate();
}

/**
 * System job (no session): drafts last month's report for every active client whose report day is today
 * and who has none yet. Reads prisma directly like the other cross-agency jobs; writes go through the store.
 * Failures are logged and counted, never thrown.
 */
export async function draftDueReports(now: Date = new Date()): Promise<{ drafted: number; failed: number }> {
  const month = lastMonths(now)[0];
  const clients = await prisma.clientAccount.findMany({
    where: { status: "ACTIVE", reportDay: { not: null } },
    select: { id: true, agencyId: true, reportDay: true },
  });
  const due = clients.filter((c) => isReportDay(c.reportDay, now));
  if (due.length === 0) return { drafted: 0, failed: 0 };

  const existing = await prisma.clientMonthlyReport.findMany({
    where: { month, clientAccountId: { in: due.map((c) => c.id) } },
    select: { clientAccountId: true },
  });
  const have = new Set(existing.map((r) => r.clientAccountId));

  const limit = createLimiter(2);
  let drafted = 0;
  let failed = 0;
  await Promise.all(
    due
      .filter((c) => !have.has(c.id))
      .map((c) =>
        limit(async () => {
          try {
            await draftMonthlyReport(c.agencyId, c.id, month, { userId: null, now });
            drafted++;
          } catch (err) {
            failed++;
            console.error(`[reports] monthly draft failed for client ${c.id}:`, err);
          }
        }),
      ),
  );
  return { drafted, failed };
}
