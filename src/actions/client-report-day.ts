"use server";

// Team-only: a client's report day from the team's client page. Not a portal action
// (agencies set it on their own client form), so it never reads a portal session.
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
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
