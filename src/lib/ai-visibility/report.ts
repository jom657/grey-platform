// AI visibility on the client's report (Overview → Found on Google). Read through tenantDb(agencyId)
// like the rest of the report; frozen into ReportContentV1.aiVisibility by the monthly snapshot.
// Only what a client may see: counts, engine names and the questions it was found for.
import { tenantDb } from "@/lib/tenant/db";
import { agencyHasAiVisibility } from "./feature";
import { REPORT_STALE_DAYS } from "./constants";
import { monthKey } from "./run-state";
import { toReportAiVisibility, type ReportAiVisibility } from "./report-shape";

export { keepShown, reportAiVisibilitySchema, toReportAiVisibility, type ReportAiVisibility } from "./report-shape";

const DAY_MS = 86_400_000;

/**
 * The newest DONE check up to `until` (a period's end; the live report passes none), left out when it is
 * more than 45 days before `until`. Null when the agency has AI visibility off or there's no check.
 */
export async function readReportAiVisibility(agencyId: string, clientAccountId: string, until?: Date, now: Date = new Date()): Promise<ReportAiVisibility | null> {
  if (!(await agencyHasAiVisibility(agencyId))) return null;
  const end = until ?? now;
  const runs = await tenantDb(agencyId).aiVisibilityRun.findMany({
    where: { clientAccountId, status: "DONE", startedAt: { lte: end } },
    orderBy: { startedAt: "desc" },
    take: 40,
    select: { startedAt: true, found: true, answers: true, score: true, results: true },
  });
  const latest = runs[0];
  if (!latest || end.getTime() - latest.startedAt.getTime() > REPORT_STALE_DAYS * DAY_MS) return null;
  const prev = runs.find((r) => monthKey(r.startedAt) < monthKey(latest.startedAt));
  return toReportAiVisibility(latest, prev?.score ?? null);
}
