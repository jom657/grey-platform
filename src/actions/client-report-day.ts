"use server";

// A client's report day: the team's action (setTeamClientReportDay, never reads a portal
// session) and the agency portal's (setPortalClientReportDay: requirePortalWrite first, ownership
// through tenantDb).
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import { tenantDb } from "@/lib/tenant/db";
import { parseReportDay } from "@/lib/clients/report-day";
import { teamMayConnectReportingLogin } from "@/lib/agency-workspace/team-access";

/**
 * Set the day of the month a client's report goes out (1-31, empty clears it), from the
 * team's client page. Active team ADMIN or MANAGER only; the client must belong to the agency.
 */
export async function setTeamClientReportDay(
  agencyId: string,
  clientAccountId: string,
  day: string,
): Promise<{ ok: true; reportDay: number | null } | { ok: false; error: string }> {
  const session = await auth();
  const id = session?.user?.id;
  if (!id || !(await teamMayConnectReportingLogin(id))) return { ok: false, error: "Only admins and managers can change this" };
  let reportDay: number | null;
  try {
    reportDay = parseReportDay(day);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const r = await prisma.clientAccount.updateMany({ where: { id: clientAccountId, agencyId }, data: { reportDay } });
  if (r.count === 0) return { ok: false, error: "Client not found" };
  revalidatePath(`/admin/agencies/${agencyId}`);
  revalidatePath(`/admin/agencies/${agencyId}/clients/${clientAccountId}`);
  return { ok: true, reportDay };
}

/**
 * Set a client's report day from the agency portal (1-31, empty clears it). The client must
 * belong to the portal's agency; a team MEMBER is read-only.
 */
export async function setPortalClientReportDay(
  clientAccountId: string,
  day: string,
): Promise<{ ok: true; reportDay: number | null } | { ok: false; error: string }> {
  const w = await requirePortalWrite();
  if (!w.ok) return w;
  const db = tenantDb(w.me.agencyId);
  const own = await db.clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  if (!own) return { ok: false, error: "Forbidden" };
  let reportDay: number | null;
  try {
    reportDay = parseReportDay(day);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  await db.clientAccount.update({ where: { id: clientAccountId }, data: { reportDay } });
  revalidatePath("/portal"); // the board shows the next report date
  revalidatePath(`/portal/clients/${clientAccountId}`);
  return { ok: true, reportDay };
}
